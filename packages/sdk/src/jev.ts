import { z } from 'zod';
import type { Capability } from './registry.js';

const probability = z.number().min(0).max(1);
const description = z.string().trim().min(1).max(2000);
const question = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('noul'), instructions: description }),
  z.strictObject({
    type: z.literal('choice'),
    instructions: description,
    criteria: z
      .record(z.string().min(1).max(100), description)
      .refine((c) => Object.keys(c).length >= 2 && Object.keys(c).length <= 255),
  }),
  z.strictObject({
    type: z.literal('score'),
    instructions: description,
    criteria: z.array(description).min(2).max(10),
  }),
]);
export const jevArgs = z.strictObject({
  question,
  state: z.string().trim().min(1).max(16000).optional(),
  threshold: probability.optional(),
});
const input = jevArgs.catchall(z.json());
const distribution = { confidence: probability, probabilities: z.record(z.string(), probability) };
const answer = z.discriminatedUnion('type', [
  z.object({ type: z.literal('noul'), noul: probability }),
  z.object({ type: z.literal('choice'), choice: z.string(), ...distribution }),
  z.object({
    type: z.literal('score'),
    score: z.number(),
    legend: z.record(z.string(), z.string()),
    ...distribution,
  }),
]);
const response = z.object({ model: z.string().min(1), answers: z.object({ decision: answer }) });
const output = z.object({
  model: z.string(),
  value: z.union([z.boolean(), z.string(), z.number()]),
  answer,
  threshold: probability.optional(),
});

/** Server-only TypeSafe decision node. Only its explicit inputs are sent to Jev. */
export function jevDecision(config: {
  apiKey: string;
  model?: string;
  fetch?: typeof fetch;
}): Capability<z.infer<typeof input>, z.infer<typeof output>> {
  if (!config.apiKey.trim()) throw Error('Missing TypeSafe credentials');
  return {
    id: 'jev',
    name: 'Jev 决策',
    kind: 'llm',
    contract: 'decision',
    description: '对上游证据做是非判断、分类或评分',
    input,
    output,
    async execute({ question, state, threshold, ...inputs }, { signal }) {
      const items = Object.entries(inputs);
      if (!state && !items.length) throw Error('Jev 缺少决策依据');
      if (items.some(([key]) => !/^input[1-8]$/.test(key))) throw Error('Jev 输入名称无效');
      if (threshold !== undefined && question.type !== 'noul')
        throw Error('概率阈值仅适用于是非判断');
      if (
        items.some(
          ([, v]) =>
            v == null ||
            v === '' ||
            (Array.isArray(v) && !v.length) ||
            (typeof v === 'object' && 'rows' in v && Array.isArray(v.rows) && !v.rows.length),
        )
      )
        throw Error('Jev 上游没有记录，无法判断');
      const body = JSON.stringify({
        model: config.model ?? 'jev-latest',
        state: items.length ? { ...(state ? { context: state } : {}), ...inputs } : state,
        questions: { decision: question },
      });
      if (Buffer.byteLength(body) > 100000) throw Error('Jev 输入过大，请先筛选或汇总数据');
      const r = await (config.fetch ?? fetch)('https://api.typesafe.ai/v1/systemone', {
        method: 'POST',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + config.apiKey },
        body,
        signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
      });
      if (!r.ok) {
        await r.body?.cancel();
        throw Error('Jev HTTP ' + r.status + '，无法判断');
      }
      const parsed = response.safeParse(await r.json().catch(() => null));
      if (!parsed.success) throw Error('Jev 响应不完整，无法判断');
      const {
        model,
        answers: { decision: a },
      } = parsed.data;
      if (a.type === 'noul' && question.type === 'noul') {
        const cutoff = threshold ?? 0.5;
        return { model, answer: a, threshold: cutoff, value: a.noul >= cutoff };
      }
      if (
        a.type === 'choice' &&
        question.type === 'choice' &&
        Object.hasOwn(question.criteria, a.choice)
      )
        return { model, answer: a, value: a.choice };
      if (a.type === 'score' && question.type === 'score')
        return { model, answer: a, value: a.score };
      throw Error('Jev 回答与问题不匹配，无法判断');
    },
  };
}

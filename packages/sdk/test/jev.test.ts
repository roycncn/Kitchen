import test from 'node:test';
import assert from 'node:assert/strict';
import { jevDecision } from '../src/node.js';
import type { Context } from '../src/index.js';
const context: Context = {
  runId: 'test',
  mode: 'live',
  signal: new AbortController().signal,
  asOf: new Date().toISOString(),
  idempotencyKey: 'once',
};
const yes = { type: 'noul', instructions: 'Review?' } as const;
test('Jev passes only the selected evidence and returns a branchable threshold result', async () => {
  const cap = jevDecision({
    apiKey: 'dummy',
    fetch: async (url, init) => {
      assert.equal(url, 'https://api.typesafe.ai/v1/systemone');
      assert.equal(init?.redirect, 'error');
      assert.deepEqual(JSON.parse(String(init?.body)), {
        model: 'jev-latest',
        state: { input1: { rows: [{ status: 'slow' }] } },
        questions: { decision: yes },
      });
      return Response.json({
        model: 'jev-test',
        answers: { decision: { type: 'noul', noul: 0.7 } },
      });
    },
  });
  for (const threshold of [0.7, 0.8]) {
    const output = await cap.execute(
      cap.input.parse({ question: yes, threshold, input1: { rows: [{ status: 'slow' }] } }),
      context,
    );
    assert.equal(output.value, threshold === 0.7);
    assert.equal(output.model, 'jev-test');
  }
});
test('Jev rejects missing evidence, mismatched decisions and HTTP errors', async () => {
  const args = { question: yes, state: 'test' };
  const cap = jevDecision({
    apiKey: 'dummy',
    fetch: async () =>
      Response.json({
        model: 'x',
        answers: {
          decision: { type: 'choice', choice: 'A', probabilities: { A: 1 }, confidence: 1 },
        },
      }),
  });
  await assert.rejects(
    async () => cap.execute({ question: yes, input1: { rows: [] } }, context),
    /没有记录/,
  );
  await assert.rejects(async () => cap.execute(args, context), /不匹配/);
  const bad = jevDecision({
    apiKey: 'dummy',
    fetch: async () => new Response('sensitive', { status: 401 }),
  });
  await assert.rejects(async () => bad.execute(args, context), /^Error: Jev HTTP 401，无法判断$/);
});
test('Jev preserves choice probabilities and score legends', async () => {
  const distribution = { confidence: 0.8, probabilities: { '0': 0.2, '1': 0.8 } };
  for (const [question, answer, value] of [
    [
      { type: 'choice', instructions: 'Choose', criteria: { low: 'low', high: 'high' } },
      { ...distribution, type: 'choice', choice: 'high', probabilities: { low: 0.2, high: 0.8 } },
      'high',
    ],
    [
      { type: 'score', instructions: 'Rate', criteria: ['low', 'high'] },
      { ...distribution, type: 'score', score: 0.8, legend: { '0': 'low', '1': 'high' } },
      0.8,
    ],
  ] as const) {
    const cap = jevDecision({
      apiKey: 'dummy',
      fetch: async () => Response.json({ model: 'test', answers: { decision: answer } }),
    });
    const out = await cap.execute(
      cap.input.parse({ question, state: 'service incident' }),
      context,
    );
    assert.equal(out.value, value);
    assert.deepEqual(out.answer, answer);
  }
});

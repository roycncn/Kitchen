import {
  literal,
  output,
  parameter,
  type StructuredModel,
  type ModelRequest,
  type Recipe,
  type Bindings,
} from '@flow-kitchen/sdk';
import { recipe } from './model.js';
/** A disclosed fixture for exercising the UI without credentials. It is NOT an LLM. */
export class NvidiaFixtureModel implements StructuredModel {
  readonly name = 'NVIDIA example fixture (not LLM)';
  readonly mode = 'fixture' as const;
  async generate(request: ModelRequest): Promise<unknown> {
    if (request.task === 'design') {
      const context = request.context as { intent: { intent: string } };
      if (!/NVIDIA|英伟达|10-Q/i.test(context.intent.intent))
        throw new Error('离线示例只支持 NVIDIA 10-Q；任意自然语言意图请配置服务端 LLM。');
      return structuredClone(recipe);
    }
    if (request.task === 'generalize')
      return {
        ...structuredClone(recipe),
        id: 'extracted-deadline-monitor',
        version: 1,
        title: '从具体披露监测提炼的通用方法',
      };
    const context = request.context as { recipe: Recipe; bindings: Bindings };
    if (context.recipe.method !== recipe.method)
      throw new Error('离线示例不会理解修改后的方法。请配置真实 LLM 后编译。');
    return {
      title: `${context.bindings.values.company} · 10-Q 披露监测`,
      explanation:
        '读取绑定 Source → 依据明确期限检查本期证据 → 将判断交给绑定 Sink。Recipe 和 Source 的时态独立；这是公开标注的固定示例计划。',
      nodes: [
        {
          id: 'read',
          title: '读取本期申报与延期通知',
          kind: 'source',
          capability: 'filings',
          dependsOn: [],
          inputs: { cik: parameter('cik'), period: parameter('period') },
          retry: 1,
          timeoutMs: 25000,
        },
        {
          id: 'assess',
          title: '检查期限、完整性与证据',
          kind: 'transform',
          capability: 'assess-deadline',
          dependsOn: ['read'],
          inputs: {
            feed: output('read'),
            company: parameter('company'),
            cik: parameter('cik'),
            period: parameter('period'),
            originalDeadline: parameter('originalDeadline'),
            deadline: parameter('deadline'),
            deadlineBasis: parameter('deadlineBasis'),
          },
          retry: 0,
          timeoutMs: 2000,
        },
        {
          id: 'deliver',
          title: '交付判断并保留证据',
          kind: 'sink',
          capability: 'delivery',
          dependsOn: ['assess'],
          inputs: { record: output('assess') },
          retry: 0,
          timeoutMs: 3000,
        },
      ],
    };
  }
}

import { test, expect } from '@playwright/test';
import express from 'express';
import { once } from 'node:events';
import { dialog } from '../apps/demo/server/dialog.js';
import { workflowSource } from '../apps/demo/shared/workflow.js';

test('同一 flow 的追问与修订带上最近一次编译的代码、图及历史对话', async ({ request }) => {
  const contexts: any[] = [];
  const app = express();
  app.use(express.json());
  app.use(
    dialog(
      () => ({
        name: 'test',
        mode: 'llm',
        async generate(req) {
          contexts.push(req.context);
          const i = contexts.length;
          return {
            answer: '回复' + i,
            plan:
              i === 1 || i === 3
                ? {
                    title: '条件测试',
                    description: '条件分支',
                    steps: [
                      {
                        op: 'code',
                        id: 'draw',
                        title: '输入',
                        from: [],
                        args: { body: 'return ' + i + ';' },
                      },
                      {
                        op: 'code',
                        id: 'act',
                        title: '触发',
                        from: ['draw'],
                        when: { node: 'draw', path: [], equals: 1 },
                        args: { body: 'return inputs.draw;' },
                      },
                    ],
                  }
                : null,
          };
        },
      }),
      null,
      ':memory:',
    ),
  );
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw Error('no port');
    const url = 'http://127.0.0.1:' + addr.port;
    async function send(text: string, workflowId?: string) {
      const r = await request.post(url + '/chat', {
        data: { workflowId, previous: null, version: 0, messages: [{ role: 'user', text }] },
      });
      expect(r.ok()).toBeTruthy();
      return r.json();
    }
    const first = await send('生成');
    expect(contexts[0].workflow).toBeUndefined();
    await send('解释', first.workflowId);
    const changed = await send('只改输入', first.workflowId);
    await send('再解释', first.workflowId);
    expect(contexts[1].workflow['workflow.ts']).toEqual(workflowSource(first.dish));
    expect(contexts[1].workflow.graph.edges).toEqual([{ from: 'draw', to: 'act' }]);
    expect(contexts[1].workflow.graph.nodes[1].when).toEqual(first.dish.nodes[1].when);
    expect(contexts[2].workflow).toEqual(contexts[1].workflow);
    expect(contexts[2].messages.map((m: any) => m.text)).toEqual([
      '生成',
      '回复1',
      '解释',
      '回复2',
      '只改输入',
    ]);
    expect(contexts[3].workflow.version).toBe(2);
    expect(contexts[3].workflow['workflow.ts']).toEqual(workflowSource(changed.dish));
    await send('新对话');
    expect(contexts[4].workflow).toBeUndefined();
  } finally {
    server.close();
  }
});

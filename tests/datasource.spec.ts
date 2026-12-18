import { test, expect } from '@playwright/test';
import { symbolResolver, SymbolError } from '../apps/demo/server/symbols.js';
import { newsParams, barParams } from '../apps/demo/server/local.js';
import { dialog } from '../apps/demo/server/dialog.js';
import { once } from 'node:events';
import express from 'express';
function resolver() {
  return symbolResolver(async (lookup, args) => {
    const key = args.key!;
    if (lookup === 'ric') {
      if (key === '9988.HK') return [{ symbol: '9988_HK' }];
      if (key === 'BABA.N') return [{ symbol: 'BABA_NYSE' }];
    }
    if ((lookup === 'ticker' || lookup === 'canonical') && ['BABA', 'BABA_NYSE'].includes(key))
      return [{ symbol: 'BABA_NYSE' }];
    if (lookup === 'alias') {
      if (key === 'ALIBABA' || key === '阿里巴巴') return [{ symbol: 'BABA_NYSE' }];
      if (key === 'TESTCO') return [{ symbol: 'X_NYSE' }, { symbol: 'Y_NASDAQ' }];
    }
    return [];
  });
}
test('同一证券的代码、RIC、公司名与市场约束', async () => {
  const resolve = resolver();
  for (const key of ['baba.n', 'BABA', 'Alibaba', '阿里巴巴', 'BABA.US'])
    expect(await resolve(key, true)).toBe('BABA_NYSE');
  for (const key of ['09988.hk', 'HK.09988', '9988_HK'])
    expect(await resolve(key, true)).toBe('9988_HK');
  await expect(resolve('9988.HK', false)).rejects.toThrow('仅支持美股');
  await expect(resolve('TESTCO', true)).rejects.toThrow('X_NYSE、Y_NASDAQ');
  await expect(resolve('fake_NASDAQ', true)).rejects.toBeInstanceOf(SymbolError);
  expect(newsParams.safeParse({ symbol: 'BABA', limit: 101 }).success).toBe(false);
  expect(barParams.safeParse({ interval: '1d' }).success).toBe(false);
  expect(barParams.safeParse({ symbol: 'BABA', lang: 'en' }).success).toBe(false);
});
test('编译前修正无效证券，保存已解析的代码，不读取新闻或执行动作', async ({ request }) => {
  const app = express();
  app.use(express.json());
  const read = Object.assign(
    async () => {
      throw Error('不应读取新闻');
    },
    { resolve: resolver() },
  );
  let calls = 0;
  app.use(
    dialog(
      () => ({
        name: 'test',
        mode: 'llm',
        async generate(req) {
          calls++;
          if (calls === 2)
            expect((req.context as { correction: string }).correction).toContain('WRONG_TICKER');
          return {
            answer: '已生成',
            plan: {
              title: '新闻',
              description: '新闻',
              steps: [
                {
                  id: 'usNews',
                  title: '美股',
                  op: 'news',
                  args: { symbol: calls === 1 ? 'WRONG_TICKER' : 'BABA.N', lang: 'en', limit: 100 },
                },
                { id: 'hkNews', title: '港股', op: 'news', args: { symbol: '9988.HK' } },
              ],
            },
          };
        },
      }),
      read,
      ':memory:',
    ),
  );
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw Error('no port');
    const response = await request.post('http://127.0.0.1:' + addr.port + '/chat', {
      data: { messages: [{ role: 'user', text: '阿里巴巴新闻' }], previous: null, version: 0 },
    });
    const body = await response.json();
    expect(body.dish.nodes.map((s: any) => s.inputs.symbol.value)).toEqual([
      'BABA_NYSE',
      '9988_HK',
    ]);
    expect(body.debug.attempts).toBe(2);
  } finally {
    server.close();
  }
});

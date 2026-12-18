import { test, expect } from '@playwright/test';
import { dialog } from '../apps/demo/server/dialog.js';
import express from 'express';
import { once } from 'node:events';
import type { SourceClient } from '@flow-kitchen/sources';

test('對話的能力清單、錯誤修復、流程分支和本地 Sink 共用同一份契約', async ({ request }) => {
  const original = process.env.FMP_API_KEY;
  process.env.FMP_API_KEY = 'demo';
  let requests = 0,
    reads = 0;
  const client = {
    request: async () => {
      reads++;
      return {
        data: [
          { date: '2026-12-09 10:01:00', open: 100, high: 101, low: 99, close: 100, volume: 1 },
        ],
      };
    },
  } as unknown as SourceClient;
  const app = express();
  app.use(express.json());
  app.use(
    dialog(
      () => ({
        mode: 'llm',
        name: 'fixture',
        async generate({ context }) {
          const ctx = context as { correction: string; connectors: { id: string }[] };
          expect(ctx.connectors.some((c) => c.id === 'recordEvent')).toBeTruthy();
          expect(ctx.connectors.some((c) => c.id === 'fmpBars')).toBeTruthy();
          if (requests++) expect(ctx.correction).toContain('missing');
          return {
            answer: 'OK',
            plan: {
              title: '價格記錄',
              description: '讀取並記錄',
              steps: [
                {
                  id: 'bars',
                  op: 'connect',
                  connector: 'fmpBars',
                  title: 'FMP',
                  args: { symbol: 'NVDA', limit: 1 },
                },
                {
                  id: 'write',
                  op: 'connect',
                  connector: 'recordEvent',
                  title: '存證',
                  args: { action: 'review' },
                  links: {
                    payload: {
                      node: 'bars',
                      path: ['rows', '0', requests === 1 ? 'missing' : 'close'],
                    },
                  },
                  when: { node: 'bars', path: ['symbol'], equals: 'NVDA' },
                },
              ],
            },
          };
        },
      }),
      null,
      ':memory:',
      undefined,
      client,
    ),
  );
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw Error('no port');
    const url = 'http://127.0.0.1:' + address.port;
    const catalog = await (await request.get(url + '/connectors')).json();
    expect(catalog.find((c: any) => c.id === 'recordEvent').io.effect).toBe('local');
    const result = await (
      await request.post(url + '/chat', {
        data: {
          messages: [{ role: 'user', text: '用 FMP 讀取並登記 NVDA 價格' }],
          previous: null,
          version: 0,
        },
      })
    ).json();
    expect(result.error).toBeUndefined();
    expect(requests).toBe(2);
    expect(reads).toBe(0);
    expect(result.dish.bindings.connections).toEqual({ bars: 'fmpBars', write: 'recordEvent' });
    expect(result.dish.nodes[1].kind).toBe('sink');
    const run = await (await request.post(url + '/run', { data: { dish: result.dish } })).json();
    expect(run.status).toBe('succeeded');
    expect(reads).toBe(1);
    expect(run.events).toEqual([
      { action: 'review', payload: 100, receipt: run.outputs.write.receipt },
    ]);
    result.dish.nodes[1].when.equals = 'MSFT';
    const skip = await (await request.post(url + '/run', { data: { dish: result.dish } })).json();
    expect(skip.steps[1].status).toBe('skipped');
    expect(skip.events).toEqual([]);
  } finally {
    server.close();
    if (original === undefined) delete process.env.FMP_API_KEY;
    else process.env.FMP_API_KEY = original;
  }
});

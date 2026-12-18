import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket, { WebSocketServer } from 'ws';
import {
  SourceClient,
  SourceError,
  endpoints,
  endpoint,
  validateParameters,
  buildRequest,
} from '../src/index.js';
const credentials = { fmp: 'test-fmp-secret', 'sec-api': 'test-sec-secret' };
const json = (v: unknown) =>
  new Response(JSON.stringify(v), { headers: { 'content-type': 'application/json' } });
test('Every catalog sample validates and resolves its registered URL', () => {
  assert.equal(endpoints.length, 300);
  assert.equal(new Set(endpoints.map((e) => e.id)).size, 300);
  for (const e of endpoints) {
    const p = validateParameters(e, e.sample);
    const r = buildRequest(e, p);
    assert.ok(!r.url.includes('{'), e.id);
    assert.ok(!JSON.stringify(e).includes('test-fmp-secret'));
  }
});
test('FMP uses header authentication and serializes batch symbols; SEC uses raw Authorization and body', async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const client = new SourceClient({
    credentials,
    fetch: async (url, init) => {
      calls.push({ url: String(url), init: init! });
      return json([]);
    },
  });
  await client.request('fmp-batch-quote', { symbols: ['NVDA', 'MSFT'] });
  assert.equal(new URL(calls[0]!.url).searchParams.get('symbols'), 'NVDA,MSFT');
  assert.equal((calls[0]!.init.headers as any).apikey, credentials.fmp);
  assert.equal(calls[0]!.init.redirect, 'error');
  await client.request('sec-query-api', { query: 'ticker:NVDA', from: '0', size: '2' });
  assert.equal((calls[1]!.init.headers as any).Authorization, credentials['sec-api']);
  assert.deepEqual(JSON.parse(String(calls[1]!.init.body)), {
    query: 'ticker:NVDA',
    from: '0',
    size: '2',
  });
  assert.ok(!calls.some((c) => c.url.includes('secret')));
});
test('Parameters reject credentials, invalid dates, path traversal and ambiguous XBRL selectors', () => {
  assert.throws(
    () => validateParameters(endpoint('fmp-quote'), { symbol: 'NVDA', apiKey: 'secret' }),
    /Credentials/,
  );
  assert.throws(
    () => validateParameters(endpoint('sec-query-api'), { query: '*', size: '51' }),
    /exceeds/,
  );
  assert.throws(
    () => validateParameters(endpoint('sec-xbrl-to-json'), { 'htm-url': 'x', 'accession-no': 'y' }),
    /exactly one/,
  );
  assert.throws(
    () =>
      buildRequest(endpoint('sec-dataset-container'), {
        dataset: 'audit-fees',
        container: '../secret',
      }),
    /Invalid path/,
  );
  assert.match(
    buildRequest(endpoint('sec-dataset-container'), {
      dataset: 'audit-fees',
      container: '2026/test file.gz',
    }).url,
    /2026\/test%20file.gz/,
  );
});
test('Provider errors and size limits are explicit and redact credentials', async () => {
  for (const status of [403, 429]) {
    const c = new SourceClient({
      credentials,
      fetch: async () =>
        new Response(credentials.fmp, { status, headers: { 'retry-after': '10' } }),
    });
    await assert.rejects(
      c.request('fmp-quote', { symbol: 'NVDA' }),
      (e: SourceError) => e.status === status && !e.message.includes(credentials.fmp),
    );
  }
  const c = new SourceClient({ credentials, fetch: async () => json([{ text: credentials.fmp }]) });
  assert.ok(
    !JSON.stringify(await c.request('fmp-quote', { symbol: 'NVDA' })).includes(credentials.fmp),
  );
  await assert.rejects(
    c.request('fmp-quote', { symbol: 'NVDA' }, { maxBytes: 2 }),
    (e: SourceError) => e.code === 'response_limit',
  );
  await assert.rejects(
    new SourceClient({
      credentials,
      fetch: async () => json({ 'Error Message': 'denied' }),
    }).request('fmp-quote', { symbol: 'NVDA' }),
    /application-level/,
  );
});
test('Pagination retains numeric FMP and string SEC cursors, stops repeated pages and exposes cap', async () => {
  let n = 0;
  const c = new SourceClient({ credentials, fetch: async () => json(n++ < 1 ? [{ id: 1 }] : []) });
  const pages = [];
  for await (const p of c.pages('fmp-cik-list', { limit: 1 }, { maxPages: 3 })) pages.push(p);
  assert.equal(pages.length, 2);
  assert.equal(pages[0]!.pagination!.next!.page, 1);
  const fulltext = new SourceClient({
    credentials,
    fetch: async () => json({ filings: Array.from({ length: 100 }, (_, id) => ({ id })) }),
  });
  const first = await fulltext.request('sec-full-text-search', { query: 'NVIDIA' });
  assert.equal(first.pagination!.next!.page, '2');
  const last = await fulltext.request('sec-full-text-search', { query: 'NVIDIA', page: '100' });
  assert.equal(last.pagination!.capped, true);
  const sec = new SourceClient({ credentials, fetch: async () => json({ filings: [{ id: 1 }] }) });
  const result = await sec.request('sec-query-api', { query: '*', from: '9999', size: '1' });
  assert.equal(result.pagination!.capped, true);
  assert.equal(result.pagination!.next, null);
  await assert.rejects(async () => {
    for await (const _p of sec.pages('sec-query-api', { query: '*', size: '1' })) {
    }
  }, /repeated/);
});
test('Batch preserves input order and independent failures; bound Sources freeze parameters', async () => {
  let reads: string[] = [];
  let saved = '';
  const c = new SourceClient({
    credentials,
    fetch: async (url) => {
      reads.push(String(url));
      return json([{ symbol: new URL(String(url)).searchParams.get('symbol') }]);
    },
    onResult: (id) => (saved = id!),
  });
  const result = await c.batch([
    { endpoint: 'fmp-quote', parameters: { symbol: 'NVDA' } },
    { endpoint: 'fmp-quote', parameters: {} },
  ]);
  assert.equal(result[0]!.ok, true);
  assert.equal(result[1]!.ok, false);
  const instance = {
    id: 'test-source',
    name: 'NVDA quote',
    endpoint: 'fmp-quote',
    parameters: { symbol: 'NVDA' },
    createdAt: new Date().toISOString(),
  };
  const cap = c.bind(instance);
  instance.parameters.symbol = 'MSFT';
  await cap.execute({}, { signal: new AbortController().signal } as any);
  assert.match(reads.at(-1)!, /symbol=NVDA/);
  assert.equal(saved, 'test-source');
});
async function socketServer() {
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise<void>((r) => server.once('listening', r));
  const address = server.address() as { port: number };
  return {
    server,
    factory: () => new WebSocket(`ws://127.0.0.1:${address.port}`),
    close: () => {
      for (const s of server.clients) s.terminate();
      return new Promise<void>((r) => server.close(() => r()));
    },
  };
}
test('FMP native stream authenticates, subscribes and ends at message bound', async () => {
  const local = await socketServer();
  const sent: any[] = [];
  local.server.on('connection', (s) =>
    s.on('message', (raw) => {
      const m = JSON.parse(String(raw));
      sent.push(m);
      if (m.event === 'login') s.send(JSON.stringify({ event: 'login', status: 'success' }));
      else s.send(JSON.stringify({ s: 'nvda', p: 100 }));
    }),
  );
  try {
    const c = new SourceClient({ credentials, socketFactory: local.factory });
    const r = await c.collect(
      'fmp-stream-us-stocks',
      { symbols: ['NVDA'] },
      { maxMessages: 1, durationMs: 1000 },
    );
    assert.deepEqual(r.data, [{ s: 'nvda', p: 100 }]);
    assert.equal(sent[0].data.apiKey, credentials.fmp);
    assert.deepEqual(sent[1].data.ticker, ['nvda']);
    assert.equal(r.window.reason, 'messages');
  } finally {
    await local.close();
  }
});
test('SEC stream filters locally, quiet window is empty and cancellation terminates', async () => {
  const local = await socketServer();
  local.server.on('connection', (s) =>
    s.send(
      JSON.stringify([
        { ticker: 'MSFT', formType: '10-Q', accessionNo: '1' },
        { ticker: 'NVDA', formType: '10-Q', accessionNo: '2' },
      ]),
    ),
  );
  try {
    const c = new SourceClient({ credentials, socketFactory: local.factory });
    const r = await c.collect(
      'sec-stream-filings',
      { ticker: 'NVDA', formTypes: ['10-Q'] },
      { durationMs: 80 },
    );
    assert.equal((r.data as any[]).length, 1);
    const quiet = await c.collect('sec-stream-filings', { ticker: 'NONE' }, { durationMs: 80 });
    assert.deepEqual(quiet.data, []);
    const ctrl = new AbortController();
    ctrl.abort();
    await assert.rejects(c.collect('sec-stream-filings', {}, { signal: ctrl.signal }), /cancelled/);
  } finally {
    await local.close();
  }
});

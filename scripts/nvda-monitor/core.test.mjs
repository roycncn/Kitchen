import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHmac } from 'node:crypto';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import {
  windowFor,
  localTime,
  parseNews,
  normalizeBars,
  anomalyEvents,
  filingEvents,
  deliver,
} from './core.mjs';
test('Local day boundaries distinguish headquarters from exchange time', () => {
  assert.equal(
    new Date(windowFor('2026-12-09', 'America/New_York').start).toISOString(),
    '2026-12-09T05:00:00.000Z',
  );
  assert.equal(
    new Date(windowFor('2026-12-09', 'America/Los_Angeles').start).toISOString(),
    '2026-12-09T08:00:00.000Z',
  );
  assert.equal(
    new Date(localTime('2026-07-01 09:30:00')).toISOString(),
    '2026-07-01T13:30:00.000Z',
  );
  assert.throws(() => windowFor('2026-02-30', 'America/New_York'));
});
test('RSS preserves source URL and date; HTML failures are not empty results', () => {
  const rows = parseNews(
    '<rss><channel><item><title><![CDATA[NVIDIA &amp; update]]></title><link>https://nvidianews.nvidia.com/a</link><pubDate>Wed, 09 Dec 2026 15:00:00 GMT</pubDate><description>Quarterly report</description></item></channel></rss>',
  );
  assert.equal(rows[0].title, 'NVIDIA & update');
  assert.equal(rows[0].publishedAt, '2026-12-09T15:00:00.000Z');
  assert.throws(() => parseNews('<html>403</html>'));
});
test('Minute bars ignore unfinished candles and never bridge gaps or session volume baselines', () => {
  const start = Date.parse('2026-12-09T15:00:00Z');
  const bars = Array.from({ length: 22 }, (_, i) => ({
    at: start + i * 60000,
    open: 100,
    high: 104,
    low: 99,
    close: i === 21 ? 102 : 100,
    volume: i === 21 ? 400000 : 100000,
  }));
  const events = anomalyEvents(bars, { start, end: start + 86400000 });
  assert.deepEqual(events[0].triggers, ['one_minute_price', 'five_minute_price', 'volume_spike']);
  assert.equal(anomalyEvents([bars[0], bars[21]], { start, end: start + 86400000 }).length, 0);
  const raw = [
    { date: '2026-12-09 10:00:00', open: 100, high: 100, low: 100, close: 100, volume: 10 },
  ];
  assert.equal(normalizeBars(raw, start + 30000).length, 0);
  assert.equal(normalizeBars(raw, start + 60000).length, 1);
  const open = Date.parse('2026-12-09T14:30:00Z');
  const crossed = bars.map((b, i) => ({ ...b, at: open + (i - 21) * 60000 }));
  assert.ok(
    !anomalyEvents(crossed, { start: open - 3600000, end: open + 3600000 })[0].triggers.includes(
      'volume_spike',
    ),
  );
});
test('10-Q with unknown period is not labelled confirmed delayed-quarter filing', () => {
  const bounds = windowFor('2026-12-09', 'America/New_York');
  const f = { filedAt: '2026-12-09T15:00:00Z', formType: '10-Q', accessionNo: 'test' };
  const e = filingEvents([f], { ...bounds, now: bounds.end, targetPeriod: '2026-10-25' })[0];
  assert.equal(e.periodVerified, false);
  assert.equal(e.classification, 'quarterly_filing_period_unverified');
  assert.equal(
    filingEvents([{ ...f, filedAt: '2026-12-10T05:00:00Z' }], {
      ...bounds,
      now: bounds.end,
      targetPeriod: '2026-10-25',
    }).length,
    0,
  );
});
test('Webhook signs exact body, preserves idempotency and fails on non-2xx', async () => {
  let received;
  const payload = { deliveryId: 'stable', events: [] };
  await deliver('https://example.invalid/hook', payload, {
    secret: 'test',
    fetchImpl: async (url, init) => {
      received = init;
      return new Response(null, { status: 204 });
    },
  });
  assert.equal(received.headers['Idempotency-Key'], 'stable');
  const timestamp = received.headers['X-Kitchen-Timestamp'];
  assert.equal(
    received.headers['X-Kitchen-Signature'],
    'sha256=' +
      createHmac('sha256', 'test')
        .update(timestamp + '.' + received.body)
        .digest('hex'),
  );
  assert.equal(received.redirect, 'error');
  await assert.rejects(
    deliver('https://example.invalid/hook', payload, {
      fetchImpl: async () => new Response('secret', { status: 500 }),
    }),
    /HTTP 500/,
  );
});
test('CLI persists failed webhook, retries with same delivery ID and deduplicates successful polls', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'nvda-monitor-test-'));
  const ids = [];
  let status = 500;
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    ids.push(JSON.parse(body).deliveryId);
    res.writeHead(status).end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const preload = join(directory, 'mock.mjs');
    writeFileSync(
      preload,
      `const original=globalThis.fetch;globalThis.fetch=async(url,init)=>{const u=String(url);if(u.includes('nvidianews.nvidia.com'))return new Response('<rss><channel></channel></rss>');if(u.includes('api.sec-api.io'))return Response.json({filings:[]});if(u.includes('financialmodelingprep.com'))return Response.json([{date:'2026-12-09 10:00:00',open:100,high:100,low:100,close:100,volume:100000}]);return original(url,init);};`,
    );
    const stateFile = join(directory, 'state.json');
    const env = {
      ...process.env,
      FMP_API_KEY: 'test',
      SEC_API_KEY: 'test',
      MONITOR_DATE: '2026-12-09',
      MONITOR_TIMEZONE: 'America/New_York',
      MONITOR_STATE_FILE: stateFile,
      WEBHOOK_URL: `http://127.0.0.1:${server.address().port}/hook`,
      WEBHOOK_HEADERS_JSON: '{}',
      MONITOR_ENV_FILE: '',
    };
    const run = () =>
      new Promise((resolve, reject) => {
        const child = spawn(
          process.execPath,
          ['--import', preload, 'scripts/nvda-monitor/run.mjs', '--once'],
          { env, stdio: ['ignore', 'pipe', 'pipe'] },
        );
        let output = '';
        child.stdout.on('data', (c) => (output += c));
        child.stderr.on('data', (c) => (output += c));
        child.on('error', reject);
        child.on('exit', (code) => resolve({ code, output }));
      });
    const first = await run();
    assert.equal(first.code, 2, first.output);
    const state = JSON.parse(readFileSync(stateFile));
    assert.equal(state.pending.length, 1);
    state.pending[0].nextAttempt = 0;
    writeFileSync(stateFile, JSON.stringify(state));
    status = 204;
    const second = await run();
    assert.equal(second.code, 0, second.output);
    assert.equal(ids[0], ids[1]);
    assert.equal(JSON.parse(readFileSync(stateFile)).pending.length, 0);
    await run();
    assert.equal(ids.length, 2);
  } finally {
    await new Promise((r) => server.close(r));
    rmSync(directory, { recursive: true, force: true });
  }
});

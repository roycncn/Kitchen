#!/usr/bin/env node
import {
  readFileSync,
  writeFileSync,
  renameSync,
  existsSync,
  mkdirSync,
  openSync,
  closeSync,
  unlinkSync,
} from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { observe } from './observe.mjs';
import { SourceClient } from '../../packages/sources/dist/index.js';
import { hash, windowFor, deliver } from './core.mjs';
const root = fileURLToPath(new URL('../../', import.meta.url));
if (existsSync(resolve(root, '.env'))) process.loadEnvFile(resolve(root, '.env'));
if (process.env.MONITOR_ENV_FILE) process.loadEnvFile(resolve(process.env.MONITOR_ENV_FILE));
const args = new Set(process.argv.slice(2));
if (args.has('--help')) {
  console.log(
    'node scripts/nvda-monitor/run.mjs [--once] [--dry-run]\nSet WEBHOOK_URL for delivery. MONITOR_DATE defaults to 2026-12-09; MONITOR_TIMEZONE defaults to America/New_York. See scripts/nvda-monitor/README.md.',
  );
  process.exit(0);
}
for (const a of args)
  if (!['--once', '--dry-run'].includes(a)) throw new Error('Unknown argument ' + a);
const dry = args.has('--dry-run'),
  once = args.has('--once'),
  date = process.env.MONITOR_DATE ?? '2026-12-09',
  zone = process.env.MONITOR_TIMEZONE ?? 'America/New_York';
if (!['America/New_York', 'America/Los_Angeles'].includes(zone))
  throw new Error('Use America/New_York or America/Los_Angeles');
const bounds = windowFor(date, zone),
  targetPeriod = process.env.TARGET_PERIOD ?? '2026-10-25';
function numeric(key, fallback, min, max) {
  const v = Number(process.env[key] ?? fallback);
  if (!Number.isFinite(v) || v < min || v > max) throw new Error('Invalid ' + key);
  return v;
}
const interval = numeric('MONITOR_INTERVAL_SECONDS', 60, 30, 3600) * 1000,
  thresholds = {
    onePct: numeric('PRICE_1M_PCT', 1, 0.01, 100),
    fivePct: numeric('PRICE_5M_PCT', 2, 0.01, 100),
    volumeRatio: numeric('VOLUME_RATIO', 3, 1, 100),
    volumeFloor: numeric('VOLUME_FLOOR', 100000, 0, 1e10),
  };
const webhook = process.env.WEBHOOK_URL;
if (!dry && !webhook)
  throw new Error(
    'Set WEBHOOK_URL to send alerts, or use --dry-run --once to preview without sending.',
  );
if (webhook && !dry) {
  const u = new URL(webhook);
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password)
    throw new Error('Invalid webhook URL');
}
let headers = {};
try {
  headers = JSON.parse(process.env.WEBHOOK_HEADERS_JSON ?? '{}');
} catch {
  throw new Error('WEBHOOK_HEADERS_JSON must be a JSON object');
}
if (
  !headers ||
  Array.isArray(headers) ||
  typeof headers !== 'object' ||
  Object.values(headers).some((v) => typeof v !== 'string')
)
  throw new Error('Webhook header values must be strings');
const statePath = resolve(
  root,
  process.env.MONITOR_STATE_FILE ?? `data/nvda-monitor-${date}-${zone.split('/')[1]}.json`,
);
mkdirSync(dirname(statePath), { recursive: true });
let lock;
if (!dry) {
  const path = statePath + '.lock';
  if (existsSync(path)) {
    const pid = Number(readFileSync(path, 'utf8'));
    if (!Number.isInteger(pid) || pid <= 0)
      throw new Error('Invalid monitor lock; inspect ' + path);
    let stale = false;
    try {
      process.kill(pid, 0);
    } catch (e) {
      if (e.code === 'ESRCH') stale = true;
      else throw new Error('Cannot inspect monitor lock');
    }
    if (stale) unlinkSync(path);
    else throw new Error('Another monitor owns this state file');
  }
  lock = openSync(path, 'wx', 0o600);
  writeFileSync(lock, String(process.pid));
  process.on('exit', () => {
    closeSync(lock);
    try {
      unlinkSync(path);
    } catch {}
  });
}
const identity = { date, zone, targetPeriod, thresholds };
let state =
  !dry && existsSync(statePath)
    ? JSON.parse(readFileSync(statePath, 'utf8'))
    : { identity, seen: [], pending: [], delivered: 0 };
if (hash(state.identity) !== hash(identity))
  throw new Error('Configuration changed: use a different MONITOR_STATE_FILE');
const persist = () => {
  if (dry) return;
  writeFileSync(statePath + '.tmp', JSON.stringify(state, null, 2), { mode: 0o600 });
  renameSync(statePath + '.tmp', statePath);
};
const client = new SourceClient({
  credentials: { fmp: process.env.FMP_API_KEY, 'sec-api': process.env.SEC_API_KEY },
  timeoutMs: 20000,
  maxResponseBytes: 5 * 1024 * 1024,
});
const stop = new AbortController();
process.on('SIGINT', () => stop.abort());
process.on('SIGTERM', () => stop.abort());
async function poll() {
  const { report } = await observe({ client, stop, bounds, date, zone, targetPeriod, thresholds });
  const { events, observedAt, phase, sources: statuses, market } = report;
  const now = Date.parse(observedAt);
  const fresh = events.filter((e) => !state.seen.includes(e.id));
  report.events = fresh;
  if (dry) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  const heartbeatId =
    phase === 'day_complete' ? 'day-complete' : `heartbeat-${Math.floor(now / 3600000)}`;
  if (!state.seen.includes(heartbeatId)) {
    fresh.unshift({
      id: heartbeatId,
      type: phase === 'day_complete' ? 'day_summary' : 'monitor_status',
      eventAt: observedAt,
      message: 'Observed records only; source errors and delays are reported separately.',
      observedEventCount: events.filter((e) => e.type !== 'source_error').length,
    });
  }
  for (let offset = 0; offset < fresh.length; offset += 50) {
    const batch = fresh.slice(offset, offset + 50);
    state.pending.push({
      payload: {
        ...report,
        events: batch,
        deliveryId: hash({ identity, eventIds: batch.map((e) => e.id) }),
      },
      attempts: 0,
      nextAttempt: 0,
    });
    state.seen.push(...batch.map((e) => e.id));
  }
  state.lastPoll = observedAt;
  persist();
  console.log(
    JSON.stringify({
      observedAt,
      phase,
      newEvents: fresh.length,
      pending: state.pending.length,
      sources: statuses,
      marketLagSeconds: market?.lagSeconds,
    }),
  );
}
async function flush() {
  for (const entry of [...state.pending]) {
    if (entry.nextAttempt > Date.now()) continue;
    try {
      await deliver(webhook, entry.payload, { headers, secret: process.env.WEBHOOK_SECRET });
      state.pending = state.pending.filter((p) => p !== entry);
      state.delivered++;
      persist();
      console.log(JSON.stringify({ deliveryId: entry.payload.deliveryId, delivery: 'accepted' }));
    } catch (e) {
      entry.attempts++;
      entry.nextAttempt =
        Date.now() + Math.min(1800000, interval * 2 ** Math.min(entry.attempts - 1, 5));
      persist();
      console.error(
        JSON.stringify({
          deliveryId: entry.payload.deliveryId,
          delivery: 'pending',
          attempts: entry.attempts,
          error: e.message,
        }),
      );
    }
  }
}
try {
  do {
    if (Date.now() < bounds.start && !once) {
      console.log('Waiting for the configured local day');
      await delay(Math.min(interval, bounds.start - Date.now()), undefined, {
        signal: stop.signal,
      });
      continue;
    }
    await poll();
    if (!dry) await flush();
    if (once || Date.now() >= bounds.end) break;
    await delay(interval, undefined, { signal: stop.signal });
  } while (!stop.signal.aborted);
  // Stop source polling at day-end, but give queued notifications a bounded retry grace.
  const drainUntil = Date.now() + 30 * 60 * 1000;
  while (
    !dry &&
    !once &&
    !stop.signal.aborted &&
    Date.now() >= bounds.end &&
    state.pending.length &&
    Date.now() < drainUntil
  ) {
    const next = Math.min(...state.pending.map((p) => p.nextAttempt));
    await delay(
      Math.max(1, Math.min(interval, next - Date.now(), drainUntil - Date.now())),
      undefined,
      { signal: stop.signal },
    );
    await flush();
  }
} catch (e) {
  if (!stop.signal.aborted) throw e;
}
if (!dry && state.pending.length) {
  console.error(
    'Unsent webhooks remain in the persisted outbox. Restart with the same state to retry.',
  );
  process.exitCode = 2;
}

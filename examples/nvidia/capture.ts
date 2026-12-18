import { writeFileSync } from 'node:fs';
import { secSource } from './connectors.js';
const input = { cik: '0001045810', period: '2026-10-25' };
const source = secSource({
  userAgent: process.env.SEC_USER_AGENT ?? 'FlowKitchen/0.2 open-source local verification',
});
const output = await source.execute(input, {
  runId: 'manual-verification',
  asOf: new Date().toISOString(),
  mode: 'live',
  signal: AbortSignal.timeout(25000),
  idempotencyKey: 'none',
});
if (!output.available) throw new Error(output.error);
writeFileSync(
  new URL('./observed-snapshot.json', import.meta.url),
  JSON.stringify({ at: output.observedAt, input, output }, null, 2) + '\n',
);
console.log(
  JSON.stringify({
    observedAt: output.observedAt,
    complete: output.complete,
    records: output.records.length,
    synthetic: output.synthetic,
  }),
);

import { z } from 'zod';
import type { Capability } from './registry.js';
import { canonical } from './store.js';
export type Snapshot<I, O> = { at: string; input: I; output: O };
/** Selects only snapshots observable at the requested time. It never backdates a live response. */
export function snapshotSource<I, O>(options: {
  id: string;
  name: string;
  contract: string;
  input: z.ZodType<I>;
  output: z.ZodType<O>;
  snapshots: Snapshot<I, O>[];
}): Capability<I, O> {
  const snapshots = structuredClone(options.snapshots).sort(
    (a, b) => Date.parse(b.at) - Date.parse(a.at),
  );
  for (const s of snapshots)
    if (!Number.isFinite(Date.parse(s.at))) throw new Error('Invalid snapshot observation time');
  return {
    ...options,
    kind: 'source',
    description: 'Point-in-time historical snapshots; no future observations.',
    sourceMode: 'historical',
    execute(input, ctx) {
      const match = snapshots.find(
        (s) => Date.parse(s.at) <= Date.parse(ctx.asOf) && canonical(s.input) === canonical(input),
      );
      if (!match) throw new Error('No historical snapshot was available at this time');
      return structuredClone(match.output);
    },
  };
}

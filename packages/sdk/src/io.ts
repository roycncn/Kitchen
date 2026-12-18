import { z } from 'zod';
import type { Capability } from './registry.js';

const common = { version: z.number().int().positive(), example: z.record(z.string(), z.json()) };
const sourceSpec = z.strictObject({
  ...common,
  kind: z.literal('source'),
  transport: z.enum(['batch', 'stream']),
  timeBasis: z.string().trim().min(1),
  empty: z.enum(['valid', 'unknown']),
});
const sinkSpec = z.strictObject({
  ...common,
  kind: z.literal('sink'),
  effect: z.enum(['local', 'external']),
  dedupe: z.enum(['run', 'business']),
  replay: z.literal('simulate'),
});
export type InterfaceSpec = z.infer<typeof sourceSpec> | z.infer<typeof sinkSpec>;
type Definition<I, O> = Omit<Capability<I, O>, 'kind' | 'sourceMode' | 'io' | 'idempotencyKey'>;
type Source<I, O> = Definition<I, O> & {
  sourceMode: 'live' | 'historical' | 'either';
  io: Omit<z.infer<typeof sourceSpec>, 'kind'>;
};
type Sink<I, O> = Definition<I, O> & {
  io: Omit<z.infer<typeof sinkSpec>, 'kind' | 'replay'>;
  key: (input: I) => string;
};
function check<I, O>(cap: Definition<I, O>, spec: InterfaceSpec) {
  if (!cap.description.trim() || !cap.name.trim() || !cap.contract.trim())
    throw Error('Connector must declare name, description and contract');
  const suffix = /\/v(\d+)$/.exec(cap.contract);
  if (suffix && Number(suffix[1]) !== spec.version)
    throw Error('Contract version mismatch: ' + cap.id);
  if (!(cap.input instanceof z.ZodObject) || !(cap.input.def.catchall instanceof z.ZodNever))
    throw Error('Use z.strictObject for connector input: ' + cap.id);
  cap.input.parse(spec.example);
  z.toJSONSchema(cap.input, { io: 'input' });
  z.toJSONSchema(cap.output);
}
export function defineSource<I, O>(definition: Source<I, O>): Capability<I, O> {
  const io = sourceSpec.parse({ ...definition.io, kind: 'source' });
  z.enum(['live', 'historical', 'either']).parse(definition.sourceMode);
  check(definition, io);
  return {
    ...definition,
    kind: 'source',
    io,
    async execute(input, context) {
      const result = await definition.execute(input, context);
      const records =
        result && typeof result === 'object' && 'rows' in result ? result.rows : result;
      if (
        io.empty === 'unknown' &&
        (records == null || (Array.isArray(records) && !records.length))
      )
        throw Error('No evidence from ' + definition.id + '; outcome unknown');
      return result;
    },
  };
}
export function defineSink<I, O>(definition: Sink<I, O>): Capability<I, O> {
  const { key, ...cap } = definition;
  const io = sinkSpec.parse({ ...cap.io, kind: 'sink', replay: 'simulate' });
  check(definition, io);
  if (typeof key !== 'function') throw Error('Missing delivery key: ' + cap.id);
  return {
    ...cap,
    kind: 'sink',
    io,
    idempotencyKey: (raw) =>
      z
        .string()
        .trim()
        .min(1)
        .parse(key(raw as I)),
  };
}

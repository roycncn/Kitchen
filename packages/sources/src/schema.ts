import { z, type Json } from '@flow-kitchen/sdk';
import type { EndpointDefinition, ParameterDefinition } from './types.js';
export const ResultSchema = z.object({
  provider: z.enum(['fmp', 'sec-api']),
  endpoint: z.string(),
  observedAt: z.iso.datetime(),
  mode: z.enum(['request', 'batch', 'download', 'stream']),
  parameters: z.record(z.string(), z.json()),
  contentType: z.string(),
  data: z.json(),
  pagination: z
    .object({ next: z.record(z.string(), z.json()).nullable(), capped: z.boolean() })
    .optional(),
  window: z
    .object({
      startedAt: z.iso.datetime(),
      endedAt: z.iso.datetime(),
      reason: z.enum(['duration', 'messages', 'closed']),
    })
    .optional(),
});
const forbidden = new Set([
  'apikey',
  'api_key',
  'token',
  'authorization',
  'api-key',
  'apiKey',
  'password',
  'secret',
  '__proto__',
  'constructor',
  'prototype',
]);
export function parameterSchema(p: ParameterDefinition): z.ZodType {
  let s: z.ZodType =
    p.type === 'integer'
      ? z.number().int()
      : p.type === 'number'
        ? z.number()
        : p.type === 'boolean'
          ? z.boolean()
          : p.type === 'array'
            ? z.array(z.json())
            : p.type === 'object'
              ? z.record(z.string(), z.json())
              : p.type === 'json'
                ? z.json()
                : z.string();
  if (p.format === 'date') s = z.iso.date();
  if (p.format === 'datetime') s = z.iso.datetime({ offset: true });
  if (p.enum) s = z.enum(p.enum as [string, ...string[]]);
  if (p.type === 'integer' || p.type === 'number') {
    let n = p.type === 'integer' ? z.number().int() : z.number();
    if (p.minimum !== undefined) n = n.min(p.minimum);
    if (p.maximum !== undefined) n = n.max(p.maximum);
    s = n;
  }
  return p.required ? s : s.optional();
}
export function inputSchema(def: EndpointDefinition) {
  const shape = Object.fromEntries(def.parameters.map((p) => [p.name, parameterSchema(p)]));
  return def.additionalParameters ? z.object(shape).catchall(z.json()) : z.object(shape).strict();
}
export function validateParameters(def: EndpointDefinition, input: unknown): Record<string, Json> {
  const raw = z.record(z.string(), z.json()).parse(input);
  for (const key of Object.keys(raw))
    if (forbidden.has(key) || forbidden.has(key.toLowerCase()))
      throw new Error('Credentials must be configured on the provider, never in Source parameters');
  const parsed = inputSchema(def).parse(raw) as Record<string, Json>;
  for (const p of def.parameters) {
    const v = parsed[p.name];
    if (v === undefined) continue;
    if (p.required && v === '') throw new Error(`Missing parameter: ${p.name}`);
    if (
      p.maximum !== undefined &&
      p.type === 'string' &&
      /^\d+$/.test(String(v)) &&
      Number(v) > p.maximum
    )
      throw new Error(`Parameter ${p.name} exceeds ${p.maximum}`);
  }
  if (
    def.id === 'sec-xbrl-to-json' &&
    ['htm-url', 'xbrl-url', 'accession-no'].filter((k) => parsed[k]).length !== 1
  )
    throw new Error('Supply exactly one of htm-url, xbrl-url or accession-no');
  return parsed;
}

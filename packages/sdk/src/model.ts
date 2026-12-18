import { z } from 'zod';

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export const JsonSchema = z.json();
const Key = z
  .string()
  .regex(/^[a-zA-Z][\w-]*$/)
  .max(80);
export const ParameterSchema = z
  .object({
    key: Key,
    label: z.string().min(1),
    description: z.string(),
    type: z.enum(['text', 'date', 'datetime', 'number']),
    required: z.boolean(),
  })
  .strict();
export const SlotSchema = z
  .object({
    key: Key,
    kind: z.enum(['source', 'sink']),
    contract: z.string().min(1),
    contractVersion: z.number().int().positive().optional(),
    transport: z.enum(['batch', 'stream']).optional(),
    effect: z.enum(['local', 'external']).optional(),
    description: z.string(),
  })
  .strict()
  .refine(
    (slot) => (slot.kind === 'source' ? !slot.effect : !slot.transport),
    'Source uses transport, Sink uses effect',
  );
export const RecipeSchema = z
  .object({
    kind: z.literal('recipe'),
    id: Key,
    version: z.number().int().positive(),
    title: z.string().min(1),
    method: z.string().min(1),
    parameters: z.array(ParameterSchema).max(40),
    slots: z.array(SlotSchema).max(20),
    examples: z.array(z.string()).default([]),
    qualityRules: z.array(z.string()).default([]),
  })
  .strict()
  .superRefine((r, ctx) => {
    const keys = [...r.parameters.map((p) => p.key), ...r.slots.map((s) => s.key)];
    if (new Set(keys).size !== keys.length)
      ctx.addIssue({ code: 'custom', message: 'Parameter and slot keys must be unique' });
  });
export type Recipe = z.infer<typeof RecipeSchema>;
export const IntentSchema = z
  .object({ kind: z.literal('intent'), title: z.string().min(1), intent: z.string().min(1) })
  .strict();
export type DishIntent = z.infer<typeof IntentSchema>;
export const BindingsSchema = z
  .object({
    values: z.record(z.string(), JsonSchema),
    connections: z.record(z.string(), z.string()),
  })
  .strict();
export type Bindings = z.infer<typeof BindingsSchema>;
export const RefSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('literal'), value: JsonSchema }).strict(),
  z.object({ kind: z.literal('parameter'), key: Key }).strict(),
  z
    .object({ kind: z.literal('output'), node: Key, path: z.array(z.string()).default([]) })
    .strict(),
]);
export type Ref = z.infer<typeof RefSchema>;
export const NodeSchema = z
  .object({
    id: Key,
    title: z.string().min(1),
    kind: z.enum(['source', 'transform', 'llm', 'sink', 'map']),
    capability: Key,
    dependsOn: z.array(Key),
    inputs: z.record(z.string(), RefSchema),
    when: z.object({ value: RefSchema, equals: JsonSchema }).strict().optional(),
    map: z
      .object({ items: RefSchema, itemKey: Key, maxItems: z.number().int().min(1).max(1000) })
      .strict()
      .optional(),
    retry: z.number().int().min(0).max(3).default(0),
    timeoutMs: z.number().int().min(1).max(120000).default(15000),
  })
  .strict();
export type PlanNode = z.infer<typeof NodeSchema>;
export const PlanSchema = z
  .object({
    title: z.string().min(1),
    nodes: z.array(NodeSchema).min(1).max(64),
    explanation: z.string().min(1),
  })
  .strict();
export const DishSchema = z
  .object({
    kind: z.literal('dish'),
    schemaVersion: z.literal(1),
    id: z.string().min(1),
    version: z.number().int().positive(),
    title: z.string(),
    recipe: RecipeSchema,
    bindings: BindingsSchema,
    nodes: z.array(NodeSchema).min(1).max(64),
    explanation: z.string(),
    compiledAt: z.iso.datetime(),
    compiledWith: z.object({ provider: z.string(), mode: z.enum(['llm', 'fixture']) }).strict(),
  })
  .strict();
export type Dish = z.infer<typeof DishSchema>;
export type Question = {
  key: string;
  label: string;
  description: string;
  type: 'text' | 'date' | 'datetime' | 'number' | 'connection';
  options?: { value: string; label: string }[];
};
export type Compilation =
  | { status: 'questions'; recipe: Recipe; bindings: Bindings; questions: Question[] }
  | { status: 'ready'; dish: Dish };
export type ExecutionMode = 'live' | 'replay';
export type Step = {
  nodeId: string;
  status: 'pending' | 'running' | 'succeeded' | 'failed' | 'skipped';
  attempts: number;
  input?: Json;
  output?: Json;
  error?: string;
  startedAt?: string;
  finishedAt?: string;
  reused?: boolean;
  idempotencyKey?: string;
};
export type Run = {
  id: string;
  dishId: string;
  dishVersion: number;
  dish: Dish;
  mode: ExecutionMode;
  asOf: string;
  startedAt: string;
  finishedAt?: string;
  status: 'running' | 'succeeded' | 'failed';
  steps: Step[];
  outputs: Record<string, Json>;
  connections: Record<string, string>;
  error?: string;
};
export const literal = (value: Json): Ref => ({ kind: 'literal', value });
export const parameter = (key: string): Ref => ({ kind: 'parameter', key });
export const output = (node: string, ...path: string[]): Ref => ({ kind: 'output', node, path });

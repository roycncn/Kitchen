import type { InterfaceSpec } from './io.js';
import { z } from 'zod';
import type { ExecutionMode, Json } from './model.js';

export type Context = {
  runId: string;
  asOf: string;
  mode: ExecutionMode;
  signal: AbortSignal;
  idempotencyKey: string;
};
export type Capability<I = any, O = any> = {
  id: string;
  name: string;
  description: string;
  kind: 'source' | 'transform' | 'llm' | 'sink';
  contract: string;
  input: z.ZodType<I>;
  output: z.ZodType<O>;
  io?: InterfaceSpec;
  sourceMode?: 'live' | 'historical' | 'either';
  idempotencyKey?: (input: Record<string, unknown>) => unknown;
  execute: (input: I, context: Context) => Promise<O> | O;
};
/** Implementations and credentials remain in the host; only descriptors enter prompts. */
export class Registry {
  private readonly capabilities = new Map<string, Capability>();
  register<I, O>(capability: Capability<I, O>): this {
    if (!/^[a-zA-Z][\w-]*$/.test(capability.id)) throw new Error('Invalid capability ID');
    if (this.capabilities.has(capability.id))
      throw new Error(`Duplicate capability: ${capability.id}`);
    this.capabilities.set(capability.id, capability);
    return this;
  }
  get(id: string): Capability {
    const cap = this.capabilities.get(id);
    if (!cap) throw new Error(`Unknown capability: ${id}`);
    return cap;
  }
  list(): Capability[] {
    return [...this.capabilities.values()];
  }
  describe() {
    return this.list().map(
      ({ id, name, description, kind, contract, input, output, sourceMode, io }) => ({
        id,
        name,
        description,
        kind,
        contract,
        sourceMode,
        ...(io ? { io } : {}),
        input: z.toJSONSchema(input, { io: 'input' }),
        output: z.toJSONSchema(output),
      }),
    );
  }
}
export function serializable(value: unknown): Json {
  return z.json().parse(value) as Json;
}

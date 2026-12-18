import { type Dish, type Json, type Ref, type Run, type ExecutionMode } from './model.js';
import { Registry, serializable } from './registry.js';
import { validateDish, ordered, capabilityFor } from './validation.js';
import { canonical, digest, MemoryStore, type RunStore } from './store.js';

export type ServeOptions = {
  mode?: ExecutionMode;
  asOf?: string;
  connections?: Record<string, string>;
  signal?: AbortSignal;
  onEvent?: (run: Run) => void;
};
function resolve(ref: Ref, dish: Dish, outputs: Record<string, Json>): Json {
  if (ref.kind === 'literal') return ref.value as Json;
  if (ref.kind === 'parameter') {
    const value = dish.bindings.values[ref.key];
    if (value === undefined) throw new Error(`Missing parameter ${ref.key}`);
    return value as Json;
  }
  let value: unknown = outputs[ref.node];
  for (const key of ref.path) {
    if (!value || typeof value !== 'object' || !Object.hasOwn(value, key))
      throw new Error(`Missing output path: ${ref.node}.${ref.path.join('.')}`);
    value = (value as Record<string, unknown>)[key];
  }
  return serializable(value);
}
export class KitchenRuntime {
  constructor(
    readonly registry: Registry,
    readonly store: RunStore = new MemoryStore(),
  ) {}
  async serve(input: Dish, options: ServeOptions = {}): Promise<Run> {
    const mode = options.mode ?? 'live';
    if (mode === 'replay' && !options.asOf) throw new Error('Replay requires an explicit asOf');
    const asOf = options.asOf ?? new Date().toISOString();
    if (!Number.isFinite(Date.parse(asOf))) throw new Error('Invalid asOf');
    const dish = validateDish(
      {
        ...structuredClone(input),
        bindings: {
          ...input.bindings,
          connections: { ...input.bindings.connections, ...options.connections },
        },
      },
      this.registry,
    );
    for (const n of dish.nodes) {
      const cap = capabilityFor(n, dish, this.registry);
      if (
        cap.kind === 'source' &&
        mode === 'replay' &&
        cap.sourceMode !== 'historical' &&
        cap.sourceMode !== 'either'
      )
        throw new Error(`Replay requires a historical source: ${cap.id}`);
    }
    const run: Run = {
      id: crypto.randomUUID(),
      dishId: dish.id,
      dishVersion: dish.version,
      dish,
      mode,
      asOf,
      startedAt: new Date().toISOString(),
      status: 'running',
      steps: dish.nodes.map((n) => ({ nodeId: n.id, status: 'pending', attempts: 0 })),
      outputs: {},
      connections: dish.bindings.connections,
    };
    const emit = async () => {
      await this.store.saveRun(run);
      try {
        options.onEvent?.(structuredClone(run));
      } catch {
        /* Host observers cannot change execution. */
      }
    };
    await emit();
    for (const node of ordered(dish.nodes)) {
      const step = run.steps.find((s) => s.nodeId === node.id)!;
      if (
        run.status === 'failed' ||
        node.dependsOn.some((d) => run.steps.find((s) => s.nodeId === d)?.status === 'skipped')
      ) {
        step.status = 'skipped';
        continue;
      }
      try {
        if (options.signal?.aborted) throw new Error('Run cancelled');
        if (
          node.when &&
          canonical(resolve(node.when.value, dish, run.outputs)) !== canonical(node.when.equals)
        ) {
          step.status = 'skipped';
          await emit();
          continue;
        }
        const cap = capabilityFor(node, dish, this.registry);
        const raw = Object.fromEntries(
          Object.entries(node.inputs).map(([k, v]) => [k, resolve(v, dish, run.outputs)]),
        );
        step.input = serializable(raw);
        step.startedAt = new Date().toISOString();
        step.status = 'running';
        await emit();
        for (let attempt = 0; attempt <= node.retry; attempt++) {
          step.attempts = attempt + 1;
          const controller = new AbortController();
          let timeout: ReturnType<typeof setTimeout> | undefined;
          const cancel = () => controller.abort(options.signal?.reason);
          options.signal?.addEventListener('abort', cancel, { once: true });
          if (options.signal?.aborted) cancel();
          try {
            const sinkInput = node.kind === 'sink' ? cap.input.parse(raw) : undefined;
            const key = await digest({
              ...(cap.io?.kind === 'sink'
                ? {
                    contract: cap.contract,
                    version: cap.io.version,
                    ...(cap.io.dedupe === 'run' ? { run: run.id } : {}),
                  }
                : {}),
              namespace: mode === 'replay' ? `replay:${run.id}` : 'live',
              capability: cap.id,
              ...(cap.io?.kind === 'sink' && cap.io.dedupe === 'business' ? {} : { node: node.id }),
              input: cap.idempotencyKey
                ? cap.idempotencyKey(cap.io?.kind === 'sink' ? sinkInput : raw)
                : raw,
            });
            if (node.kind === 'sink') {
              step.idempotencyKey = key;
              await emit();
            }
            const context = {
              runId: run.id,
              asOf: mode === 'live' && !options.asOf ? new Date().toISOString() : asOf,
              mode,
              signal: controller.signal,
              idempotencyKey: key,
            };
            const call = async () => {
              if (controller.signal.aborted) throw new Error('Run cancelled');
              if (node.map) {
                const items = resolve(node.map.items, dish, run.outputs);
                if (!Array.isArray(items) || items.length > node.map.maxItems)
                  throw new Error('Map input exceeds declared bound or is not an array');
                const result: Json[] = [];
                for (const item of items) {
                  if (controller.signal.aborted) throw new Error('Run cancelled');
                  result.push(
                    serializable(
                      cap.output.parse(
                        await cap.execute(
                          cap.input.parse({ ...raw, [node.map.itemKey]: item }),
                          context,
                        ),
                      ),
                    ),
                  );
                }
                return result;
              }
              const parsed = node.kind === 'sink' ? sinkInput : cap.input.parse(raw);
              if (node.kind === 'sink') {
                const receipt = await this.store.reserve(key);
                if (receipt.state === 'done') {
                  step.reused = true;
                  return receipt.value;
                }
                if (receipt.state === 'pending')
                  throw new Error(
                    'Sink delivery pending or uncertain; reconcile with destination using the idempotency key',
                  );
                // A replay records the intended delivery, without performing real-world side effects.
                const result =
                  mode === 'replay'
                    ? { simulated: true, destination: cap.id, input: serializable(parsed) }
                    : serializable(cap.output.parse(await cap.execute(parsed, context)));
                await this.store.complete(key, result);
                return result;
              }
              return serializable(cap.output.parse(await cap.execute(parsed, context)));
            };
            const aborted = new Promise<never>((_, reject) => {
              controller.signal.addEventListener(
                'abort',
                () =>
                  reject(
                    new Error(
                      options.signal?.aborted
                        ? 'Run cancelled'
                        : `Node timed out after ${node.timeoutMs}ms`,
                    ),
                  ),
                { once: true },
              );
              timeout = setTimeout(() => controller.abort(), node.timeoutMs);
            });
            const result = await Promise.race([call(), aborted]);
            step.output = result;
            run.outputs[node.id] = result;
            step.status = 'succeeded';
            break;
          } catch (error) {
            if (attempt === node.retry || options.signal?.aborted) throw error;
            await new Promise((r) => setTimeout(r, Math.min(50 * 2 ** attempt, 500)));
          } finally {
            if (timeout) clearTimeout(timeout);
            options.signal?.removeEventListener('abort', cancel);
          }
        }
      } catch (error) {
        step.status = 'failed';
        step.error = error instanceof Error ? error.message : 'Execution failed';
        run.status = 'failed';
        run.error = step.error;
      }
      step.finishedAt = new Date().toISOString();
      await emit();
    }
    if (run.status === 'running') run.status = 'succeeded';
    run.finishedAt = new Date().toISOString();
    await emit();
    return structuredClone(run);
  }
  async replay(dish: Dish, times: string[], connections: Record<string, string>): Promise<Run[]> {
    if (times.length > 1000) throw new Error('Replay is limited to 1000 observations per call');
    const runs: Run[] = [];
    for (const asOf of [...times].sort((a, b) => Date.parse(a) - Date.parse(b)))
      runs.push(await this.serve(dish, { mode: 'replay', asOf, connections }));
    return runs;
  }
}

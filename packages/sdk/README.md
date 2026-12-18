# @flow-kitchen/sdk

Kitchen is a TypeScript workflow compiler and runtime for hosts that supply their own capabilities. It uses ESM and Zod. Build from the Kitchen workspace with Node.js 22.13+.

## Entry points

| Import | Main exports |
| --- | --- |
| `@flow-kitchen/sdk` | `KitchenCompiler`, `KitchenRuntime`, `Registry`, `defineSource`, `defineSink`, `snapshotSource`, `MemoryStore`, `validateDish`, `workflowGraph`, `workflowModule`, `z` |
| `@flow-kitchen/sdk/node` | `HttpStructuredModel`, `SqliteStore`, `jevDecision` |

Keep Node adapters and credentials on the server. The core package has no UI dependency.

## Continue after clarification

```ts
import { KitchenCompiler, type Bindings, type Recipe } from '@flow-kitchen/sdk';

export async function interview(
  compiler: KitchenCompiler,
  input: Recipe | string,
  ask: (questions: import('@flow-kitchen/sdk').Question[]) => Promise<Bindings>,
) {
  const first = await compiler.cook(input);
  if (first.status === 'ready') return first;

  const answers = await ask(first.questions);
  return compiler.cook(first.recipe, {
    values: { ...first.bindings.values, ...answers.values },
    connections: { ...first.bindings.connections, ...answers.connections },
  });
}
```

If answers are incomplete, another round may return questions. Preserve the returned Recipe and bindings between rounds. Connection answers map slot keys to registered IDs. Use `compiler.extract(dish)` to propose a reusable Recipe for review.

## Execution and replay

Create a `KitchenRuntime` with the same registry used for compilation. Pass a shared store as the second argument if delivery receipts must survive across runs. Use `runtime.serve(dish)` for live execution and `runtime.replay(dish, times, connections)` for historical runs. Times are explicit observation cutoffs. Bind each source to a compatible historical implementation.

The generated TypeScript module exports `dish` and `serve(runtime, options)`. Supply the connectors when loading it. Treat exported plans, model context, and run data as sensitive application data.

Read the [Source and Sink contract](SOURCE-SINK.md) and the [complete inventory example](https://github.com/roycncn/Kitchen/blob/main/examples/custom.ts). Licensed under Apache 2.0.

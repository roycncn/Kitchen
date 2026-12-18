# Source and Sink contracts v1

Register one capability per operation. A news query, a price window, and a live quote subscription have different schemas and timing guarantees even when they share a vendor. A Recipe requests a contract. Bindings select the implementation for a particular Dish.

## A minimal pair

```ts
import { Registry, defineSource, defineSink, z } from '@flow-kitchen/sdk';

const registry = new Registry();
const log = new Map<string, number>();

registry.register(defineSource({
  id: 'warehouse', name: 'Warehouse', description: 'Read available units by SKU',
  contract: 'stock/v1', sourceMode: 'live',
  io: { version: 1, transport: 'batch', timeBasis: 'UTC at read time',
        empty: 'unknown', example: { sku: 'A' } },
  input: z.strictObject({ sku: z.string().min(1) }),
  output: z.object({ count: z.number().int().nonnegative() }),
  execute: () => ({ count: 3 }),
}));

registry.register(defineSink({
  id: 'stockLog', name: 'Stock log', description: 'Log a stock observation locally',
  contract: 'stock-log/v1',
  io: { version: 1, effect: 'local', dedupe: 'run', example: { sku: 'A', count: 3 } },
  input: z.strictObject({ sku: z.string().min(1), count: z.number().int() }),
  output: z.object({ receipt: z.string() }),
  key: ({ sku }) => sku,
  execute: ({ count }, ctx) => {
    log.set(ctx.idempotencyKey, count);
    return { receipt: ctx.idempotencyKey };
  },
}));
```

These in-memory implementations are fixtures. A production adapter should forward cancellation, handle upstream errors, enforce timeouts, and keep credentials in a server-side closure.

## Shared requirements

- Give each operation a stable, unique ID starting with a letter. Use letters, digits, underscores, or hyphens. Describe scope, units, and limits.
- Match the contract name exactly. Use a positive integer for `io.version`. If the contract ends in `/vN`, N must match that version. Bump it when field semantics, units, ordering, or delivery effects change.
- Use `z.strictObject` for inputs. Declare defaults, limits, and enums explicitly. Both schemas must convert to JSON Schema. Supply a public JSON example that passes input validation.
- `registry.describe()` exposes descriptors to planning. Keep credentials and private data out of examples, descriptions, errors, and schemas. Register only operations authorized for the caller.

## Source semantics

| Field | Meaning |
| --- | --- |
| `io.transport` | `batch` returns a finite result. A `stream` step needs a bounded window or event count and a timeout. |
| `io.timeBasis` | Document timezone, units, ordering, observation time, and window boundaries. Retain provenance in the output. |
| `sourceMode` | Choose `live`, `historical`, or `either`. For replay, enforce the cutoff in `ctx.asOf` using only records visible at that time. |
| `io.empty` | `unknown` fails on a null result, an empty array, or empty rows. Choose `valid` when an empty set is a meaningful observation. Handle custom envelopes in the adapter. |

A current API can return corrected data for an old date. Use archived observations for point-in-time replay. Report failed requests, stale data, and partial coverage explicitly. Missing evidence alone cannot establish that an event never occurred.

## Delivery semantics

Declare `io.effect` as `local` or `external`. Distinguish queued, accepted, and delivered states in the output. For external delivery, confirm the destination and pass `ctx.idempotencyKey` to the service where supported.

- `key(input)` must return a stable nonempty string. With `dedupe: 'run'`, keys are scoped to the run and node.
- With `dedupe: 'business'`, the same key can reuse a receipt across nodes and runs sharing a store. Include the tenant, destination, event identity, and relevant time window in your key. The runtime includes capability ID, contract, and version.
- A memory store is scoped to its instance. Use durable storage for restarts. Set sink `retry` to zero. Reconcile pending deliveries with the destination before retrying manually. Replay simulates delivery without executing the sink.

## Compiler and adapter checks

Specify slot kind, key, description, and contract. Set `contractVersion` (defaults to 1), plus source `transport` or sink `effect` to narrow candidates. A missing compatible implementation stops compilation. Missing bindings produce questions.

Use `parameter('sku')` for user values and `output('read', 'rows', '0', 'count')` for ancestor outputs. Declare dependencies explicitly. Use `when` for conditions and bounded `map` for a collection. Dynamic JSON and actual array lengths still require runtime checks.

LLM plans must use required parameters and declared slots. In workflows with sources, each sink must reference a source through inputs or conditions, directly or transitively. The compiler allows one plan correction after validation fails.

Test normal responses, invalid input, empty and stale windows, incorrect paths, skipped branches, duplicate delivery, and replay isolation. Import the generated module and compare its Dish and execution with the original.

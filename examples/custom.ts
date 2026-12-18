/** No NVIDIA, React, server or database dependency: a host-owned Source and Sink. */
import {
  defineSink,
  defineSource,
  KitchenCompiler,
  KitchenRuntime,
  Registry,
  z,
  parameter,
  output,
  type Recipe,
  type StructuredModel,
} from '@flow-kitchen/sdk';
const recipe: Recipe = {
  kind: 'recipe',
  id: 'stock-alert',
  version: 1,
  title: 'Log a reorder when stock is low',
  method: 'Read stock, compare with the requested minimum and log a reorder if needed.',
  parameters: [
    {
      key: 'sku',
      label: 'Which SKU?',
      description: 'Use the host inventory identifier.',
      type: 'text',
      required: true,
    },
    {
      key: 'minimum',
      label: 'Minimum stock?',
      description: 'The threshold confirmed by the user.',
      type: 'number',
      required: true,
    },
  ],
  slots: [
    { key: 'stock', kind: 'source', contract: 'stock/v1', description: 'Read available units' },
    { key: 'orders', kind: 'sink', contract: 'reorder/v1', description: 'Log a reorder request' },
  ],
  examples: [],
  qualityRules: [],
};
const deliveries: unknown[] = [];
const registry = new Registry()
  .register(
    defineSource({
      id: 'warehouse',
      name: 'Warehouse',
      description: 'Host inventory',
      io: {
        version: 1,
        transport: 'batch',
        timeBasis: 'Warehouse observation time',
        empty: 'unknown',
        example: { sku: 'SKU-42' },
      },
      contract: 'stock/v1',
      sourceMode: 'live',
      input: z.strictObject({ sku: z.string() }),
      output: z.object({ count: z.number() }),
      execute: () => ({ count: 3 }),
    }),
  )
  .register({
    id: 'below-minimum',
    name: 'Compare',
    description: 'Compare stock to threshold',
    kind: 'transform',
    contract: 'boolean/v1',
    input: z.object({ count: z.number(), minimum: z.number() }),
    output: z.object({ needed: z.boolean() }),
    execute: ({ count, minimum }) => ({ needed: count < minimum }),
  })
  .register(
    defineSink({
      id: 'order-book',
      name: 'Order book',
      description: 'Host-managed sink',
      io: { version: 1, effect: 'local', dedupe: 'business', example: { sku: 'SKU-42' } },
      key: (input) => input.sku,
      contract: 'reorder/v1',
      input: z.strictObject({ sku: z.string() }),
      output: z.object({ accepted: z.boolean() }),
      execute: (input) => {
        deliveries.push(input);
        return { accepted: true };
      },
    }),
  );
// Deterministic provider for this executable example; replace with any StructuredModel or HttpStructuredModel.
const model: StructuredModel = {
  name: 'stock-example-fixture',
  mode: 'fixture',
  async generate() {
    return {
      title: 'SKU-42 · reorder check',
      explanation: 'Read stock, compare, deliver only when needed.',
      nodes: [
        {
          id: 'read',
          title: 'Stock',
          kind: 'source',
          capability: 'stock',
          dependsOn: [],
          inputs: { sku: parameter('sku') },
        },
        {
          id: 'compare',
          title: 'Compare',
          kind: 'transform',
          capability: 'below-minimum',
          dependsOn: ['read'],
          inputs: { count: output('read', 'count'), minimum: parameter('minimum') },
        },
        {
          id: 'deliver',
          title: 'Order',
          kind: 'sink',
          capability: 'orders',
          dependsOn: ['compare'],
          inputs: { sku: parameter('sku') },
          when: { value: output('compare', 'needed'), equals: true },
        },
      ],
    };
  },
};
const compiler = new KitchenCompiler(model, registry);
const pending = await compiler.cook(recipe);
if (pending.status !== 'questions') throw new Error('Expected clarification');
const result = await compiler.cook(recipe, {
  values: { sku: 'SKU-42', minimum: 5 },
  connections: { stock: 'warehouse', orders: 'order-book' },
});
if (result.status !== 'ready') throw new Error('Expected a runnable Dish');
const runtime = new KitchenRuntime(registry);
const first = await runtime.serve(result.dish);
const second = await runtime.serve(result.dish);
if (first.status !== 'succeeded' || second.status !== 'succeeded' || deliveries.length !== 1)
  throw new Error('Custom workflow did not execute idempotently');
console.log(
  'Custom inventory workflow: clarification → compile → serve; one delivery across two Runs.',
);

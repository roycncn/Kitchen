import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile, unlink } from 'node:fs/promises';
import {
  KitchenCompiler,
  KitchenRuntime,
  Registry,
  defineSource,
  defineSink,
  RecipeSchema,
  output,
  parameter,
  literal,
  validateDish,
  workflowModule,
  workflowGraph,
  z,
  type StructuredModel,
} from '../src/index.js';

const recipe = RecipeSchema.parse({
  kind: 'recipe',
  id: 'stock',
  version: 1,
  title: '查库存',
  method: '登记库存',
  parameters: [{ key: 'sku', type: 'text', required: true, label: '商品', description: '编号' }],
  slots: [
    { kind: 'source', key: 'inventory', contract: 'stock', description: '仓库' },
    { kind: 'sink', key: 'ledger', contract: 'log/v1', description: '登记' },
  ],
});
const bindings = {
  values: { sku: 'SKU1' },
  connections: { inventory: 'warehouse', ledger: 'save' },
};
const nodes = [
  {
    id: 'read',
    title: '读库存',
    kind: 'source',
    capability: 'inventory',
    dependsOn: [],
    inputs: { sku: parameter('sku') },
  },
  {
    id: 'save',
    title: '登记',
    kind: 'sink',
    capability: 'ledger',
    dependsOn: ['read'],
    inputs: { count: output('read', 'items', '0', 'count'), action: literal('record') },
    when: { value: output('read', 'ok'), equals: true },
  },
];
function setup() {
  const stats = { reads: 0, sends: 0 };
  const source = defineSource({
    id: 'warehouse',
    name: 'Warehouse',
    contract: 'stock',
    description: 'Inventory',
    sourceMode: 'either',
    io: {
      version: 1,
      transport: 'batch',
      timeBasis: 'asOf',
      empty: 'unknown',
      example: { sku: 'A' },
    },
    input: z.strictObject({ sku: z.string() }),
    output: z.object({ items: z.array(z.object({ count: z.number() })), ok: z.boolean() }),
    execute() {
      stats.reads++;
      return { items: [{ count: 4 }], ok: true };
    },
  });
  const sink = defineSink({
    id: 'save',
    name: 'Order log',
    contract: 'log/v1',
    description: 'Save count',
    io: {
      version: 1,
      effect: 'external',
      dedupe: 'business',
      example: { action: 'record', count: 2 },
    },
    input: z.strictObject({ action: z.string(), count: z.number() }),
    output: z.object({ receipt: z.string() }),
    key: ({ action, count }) => action + count,
    execute(_, ctx) {
      stats.sends++;
      return { receipt: ctx.idempotencyKey };
    },
  });
  const registry = new Registry().register(source).register(sink);
  const model: StructuredModel = {
    name: 'fixture',
    mode: 'fixture',
    generate: async () => ({ title: '库存', explanation: 'query then store', nodes }),
  };
  return { registry, stats, source, sink, model, compiler: new KitchenCompiler(model, registry) };
}
test('connector descriptors expose schemas and public examples only', () => {
  const { registry } = setup();
  const caps = registry.describe();
  assert.equal(caps[0]?.io?.kind, 'source');
  assert.equal(caps[1]?.io?.kind, 'sink');
  assert.ok(!('execute' in caps[0]!));
  assert.ok(!('idempotencyKey' in caps[1]!));
  assert.throws(() =>
    defineSource({
      id: 'bad',
      description: 'x',
      name: 'x',
      contract: 'x',
      sourceMode: 'live',
      input: z.strictObject({ id: z.number() }),
      output: z.string(),
      execute: () => '',
      io: {
        version: 1,
        timeBasis: 'UTC',
        transport: 'batch',
        empty: 'valid',
        example: { id: 'wrong' },
      },
    }),
  );
});
test('Cook asks first, rejects incompatible versions and never performs I/O', async () => {
  const { compiler, stats } = setup();
  const missing = await compiler.cook(recipe);
  assert.equal(missing.status, 'questions');
  if (missing.status === 'questions')
    assert.deepEqual(
      missing.questions.map((q) => q.key),
      ['sku', 'inventory', 'ledger'],
    );
  const next = structuredClone(recipe);
  next.slots[0]!.contractVersion = 2;
  await assert.rejects(compiler.cook(next, bindings), /No compatible source/);
  assert.deepEqual(stats, { reads: 0, sends: 0 });
});
test('Cook repairs a missed sink once with a bounded catalog and runs only on Serve', async () => {
  const { registry, stats, source } = setup();
  registry.register({ ...source, id: 'alternative' });
  let attempts = 0;
  const compiler = new KitchenCompiler(
    {
      name: 'mock',
      mode: 'llm',
      async generate(req) {
        if (req.task === 'design') return recipe;
        if (req.task === 'bind') return bindings;
        const ctx = req.context as { feedback?: { error: string }; capabilities: { id: string }[] };
        assert.deepEqual(
          ctx.capabilities.map((c) => c.id),
          ['warehouse', 'save'],
        );
        if (attempts++) assert.match(ctx.feedback!.error, /Unused sink/);
        return {
          title: 'inventory',
          nodes: attempts === 1 ? nodes.slice(0, 1) : nodes,
          explanation: 'test',
        };
      },
    },
    registry,
  );
  const ready = await compiler.cook('读 SKU1 库存并登记');
  assert.equal(ready.status, 'ready');
  if (ready.status !== 'ready') return;
  assert.equal(attempts, 2);
  assert.equal(stats.reads + stats.sends, 0);
  assert.deepEqual(
    ready.graph.nodes.map((n) => n.capability),
    ['warehouse', 'save'],
  );
  const runtime = new KitchenRuntime(registry);
  const replay = await runtime.serve(ready.dish, { mode: 'replay', asOf: '2026-01-01T00:00:00Z' });
  assert.equal(replay.status, 'succeeded');
  assert.equal(stats.sends, 0);
  await runtime.serve(ready.dish);
  await runtime.serve(ready.dish);
  assert.equal(stats.sends, 1);
});
test('Cook rejects invalid links, missing inputs and mixed literal errors before running', async () => {
  const { compiler, registry, stats } = setup();
  const r = await compiler.cook(recipe, bindings);
  if (r.status !== 'ready') throw Error('expected ready');
  for (const patch of [
    { count: output('read', 'items', '0', 'missing') },
    { count: output('read', 'ok') },
    { action: literal(false) },
    { extra: literal(1) },
  ]) {
    const d = structuredClone(r.dish);
    Object.assign(d.nodes[1]!.inputs, patch);
    assert.throws(() => validateDish(d, registry));
  }
  const d = structuredClone(r.dish);
  d.nodes[1]!.retry = 1;
  assert.throws(() => validateDish(d, registry), /Sink retry/);
  d.nodes[1]!.retry = 0;
  delete d.nodes[1]!.inputs.action;
  assert.throws(() => validateDish(d, registry), /Missing input/);
  assert.equal(stats.sends + stats.reads, 0);
});
test('Generated TypeScript round-trips parameters, paths, conditions and map to the same executable Dish', async () => {
  const { compiler, registry } = setup();
  registry.register({
    id: 'count',
    kind: 'transform',
    name: 'count',
    description: 'count',
    contract: 'item',
    input: z.object({ item: z.object({ count: z.number() }) }),
    output: z.number(),
    execute: ({ item }) => item.count,
  });
  const result = await compiler.cook(recipe, bindings);
  if (result.status !== 'ready') throw Error('expected ready');
  const dish = result.dish;
  dish.nodes.push({
    id: 'extract',
    kind: 'map',
    title: '数量',
    capability: 'count',
    dependsOn: ['read'],
    inputs: {},
    map: { items: output('read', 'items'), itemKey: 'item', maxItems: 10 },
    retry: 0,
    timeoutMs: 1000,
  });
  const file = new URL('./generated-' + crypto.randomUUID() + '.ts', import.meta.url);
  try {
    await writeFile(file, workflowModule(dish));
    const loaded = await import(file.href);
    assert.deepEqual(loaded.dish, dish);
    assert.deepEqual(workflowGraph(loaded.dish), workflowGraph(dish));
    const run = await loaded.serve(new KitchenRuntime(registry));
    assert.deepEqual(run.outputs.extract, [4]);
  } finally {
    await unlink(file);
  }
});
test('Cook separates transport and delivery effects, and rejects disconnected LLM plans', async () => {
  const { compiler, registry } = setup();
  const stream = structuredClone(recipe);
  stream.slots[0]!.transport = 'stream';
  await assert.rejects(compiler.cook(stream, bindings), /No compatible source/);
  const local = structuredClone(recipe);
  local.slots[1]!.effect = 'local';
  await assert.rejects(compiler.cook(local, bindings), /No compatible sink/);
  for (const hardcode of [true, false]) {
    const plan = structuredClone(nodes);
    if (hardcode) Object.assign(plan[0]!.inputs, { sku: literal('SKU1') });
    else {
      delete plan[1]!.when;
      Object.assign(plan[1]!.inputs, { count: literal(99) });
    }
    const llm = new KitchenCompiler(
      {
        mode: 'llm',
        name: 'test',
        async generate() {
          return { title: 'test', explanation: 'test', nodes: plan };
        },
      },
      registry,
    );
    await assert.rejects(
      llm.cook(recipe, bindings),
      hardcode ? /Unused required parameter/ : /Sink disconnected/,
    );
  }
});
test('Empty windows preserve uncertainty unless the connector explicitly accepts an empty result', async () => {
  for (const empty of ['valid', 'unknown'] as const) {
    const source = defineSource({
      id: 'empty',
      name: 'empty',
      contract: 'rows/v1',
      description: 'query',
      sourceMode: 'live',
      io: { version: 1, transport: 'batch', timeBasis: 'UTC', empty, example: {} },
      input: z.strictObject({}),
      output: z.object({ rows: z.array(z.number()) }),
      execute: () => ({ rows: [] }),
    });
    const result = Promise.resolve(
      source.execute(
        {},
        {
          mode: 'live',
          asOf: new Date().toISOString(),
          runId: 'test',
          signal: new AbortController().signal,
          idempotencyKey: 'test',
        },
      ),
    );
    if (empty === 'valid') assert.deepEqual(await result, { rows: [] });
    else await assert.rejects(result, /outcome unknown/);
  }
});

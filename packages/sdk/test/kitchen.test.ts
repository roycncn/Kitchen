import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  KitchenCompiler,
  KitchenRuntime,
  MemoryStore,
  Registry,
  validateDish,
  z,
  output,
  literal,
  parameter,
  type Dish,
  type StructuredModel,
  RecipeSchema,
  canonical,
} from '../src/index.js';
import { SqliteStore, HttpStructuredModel } from '../src/node.js';
import {
  recipe,
  todayValues,
  Input,
  Feed,
  NT_URL,
  type FilingFeed,
} from '../../../examples/nvidia/model.js';
import {
  scenarioSource,
  assess,
  evidenceSink,
  historySource,
  secSource,
} from '../../../examples/nvidia/connectors.js';
import { NvidiaFixtureModel } from '../../../examples/nvidia/fixture-model.js';
const now = '2026-12-09T15:00:00.000Z';
function setup(scenario: Parameters<typeof scenarioSource>[0] = 'extension') {
  const delivered: unknown[] = [];
  const registry = new Registry()
    .register(scenarioSource(scenario))
    .register(assess)
    .register(evidenceSink((r) => delivered.push(r)));
  const compiler = new KitchenCompiler(new NvidiaFixtureModel(), registry);
  return { registry, compiler, delivered };
}
async function dishFor(compiler: KitchenCompiler) {
  const result = await compiler.compile(recipe, {
    values: todayValues,
    connections: { filings: 'scenario-source', delivery: 'evidence-log' },
  });
  assert.equal(result.status, 'ready');
  return (result as { dish: Dish }).dish;
}

test('Recipe interview asks concrete questions and makes no model call until bindings exist', async () => {
  const { registry } = setup();
  let calls = 0;
  const model: StructuredModel = {
    name: 'test',
    mode: 'fixture',
    async generate() {
      calls++;
      throw Error('unexpected');
    },
  };
  const result = await new KitchenCompiler(model, registry).compile(recipe);
  assert.equal(result.status, 'questions');
  if (result.status === 'questions') {
    assert.equal(result.questions.length, 8);
    assert.equal(
      result.questions.find((q) => q.key === 'filings')?.options?.[0]?.value,
      'scenario-source',
    );
  }
  assert.equal(calls, 0);
});
test('Concrete intent compiles through questions, then into a runnable Dish; Cook never delivers', async () => {
  const { compiler, delivered } = setup();
  const first = await compiler.compile({
    kind: 'intent',
    title: 'NVIDIA today',
    intent: 'NVIDIA 10-Q 今天是否延期',
  });
  assert.equal(first.status, 'questions');
  const dish = await dishFor(compiler);
  assert.equal(dish.nodes.length, 3);
  assert.match(dish.title, /NVIDIA/);
  assert.equal(delivered.length, 0);
  assert.equal(dish.compiledWith.mode, 'fixture');
});
test('Dish recompiles into a new fixed version; original stays unchanged', async () => {
  const { compiler } = setup();
  const dish = await dishFor(compiler);
  const before = JSON.stringify(dish);
  const next = await compiler.compile(dish);
  assert.equal(next.status, 'ready');
  if (next.status === 'ready') {
    assert.equal(next.dish.version, 2);
    assert.notEqual(next.dish.id, dish.id);
  }
  assert.equal(JSON.stringify(dish), before);
});
test('Dish extraction returns a proposal with questions and no concrete bindings', async () => {
  const { compiler } = setup();
  const dish = await dishFor(compiler);
  const result = await compiler.extract(dish);
  assert.equal(result.status, 'proposal');
  assert.ok(result.recipe.parameters.length);
  assert.ok(!JSON.stringify(result.recipe).includes('0001045810'));
  assert.equal((await compiler.compile(result.recipe)).status, 'questions');
});
test('Unsupported offline free text cannot silently become a template', async () => {
  const { compiler } = setup();
  await assert.rejects(
    compiler.compile({ kind: 'intent', title: 'other', intent: '安排物流路线' }),
    /离线示例/,
  );
  await assert.rejects(
    compiler.compile(
      { ...recipe, method: '任意修改' },
      {
        values: todayValues,
        connections: { filings: 'scenario-source', delivery: 'evidence-log' },
      },
    ),
    /不会理解/,
  );
});
test('Graph rejects unknown capabilities, cycles, missing ancestor edges and unknown fields', async () => {
  const { registry, compiler } = setup();
  const dish = await dishFor(compiler);
  for (const mutate of [
    (d: Dish) => {
      d.nodes[1]!.capability = 'invented';
    },
    (d: Dish) => {
      d.nodes[0]!.dependsOn = ['deliver'];
    },
    (d: Dish) => {
      d.nodes[1]!.dependsOn = [];
    },
    (d: Dish) => {
      d.nodes[1]!.inputs.feed = output('read', '__proto__');
    },
  ]) {
    const next = structuredClone(dish);
    mutate(next);
    assert.throws(() => validateDish(next, registry));
  }
  assert.throws(() => validateDish({ ...dish, arbitraryCode: 'code' }, registry));
});
test('Binding contracts, calendar dates and explicit timezones are validated', async () => {
  const { compiler } = setup();
  for (const values of [
    { ...todayValues, period: '2026-02-30' },
    { ...todayValues, deadline: '2026-12-09T17:30:00' },
  ])
    await assert.rejects(
      compiler.compile(recipe, {
        values,
        connections: { filings: 'scenario-source', delivery: 'evidence-log' },
      }),
    );
  await assert.rejects(
    compiler.compile(recipe, {
      values: todayValues,
      connections: { filings: 'evidence-log', delivery: 'evidence-log' },
    }),
    /Incompatible/,
  );
  assert.throws(
    () =>
      RecipeSchema.parse({ ...recipe, parameters: [recipe.parameters[0], recipe.parameters[0]] }),
    /unique/,
  );
});
for (const [scenario, status] of [
  ['on_time', 'filed_on_time'],
  ['late', 'filed_late'],
  ['missing', 'waiting'],
  ['unavailable', 'unable_to_determine'],
  ['extension', 'extension_declared'],
] as const) {
  test(`SEC scenario ${scenario} produces ${status}`, async () => {
    const { registry, compiler } = setup(scenario);
    const run = await new KitchenRuntime(registry).serve(await dishFor(compiler), { asOf: now });
    assert.equal(run.status, 'succeeded');
    assert.equal((run.outputs.assess as any).status, status);
    assert.equal((run.outputs.assess as any).synthetic, true);
  });
}
test('A missed monitoring deadline is overdue, but not before the deadline', async () => {
  const { registry, compiler } = setup('missing');
  const runtime = new KitchenRuntime(registry);
  const dish = await dishFor(compiler);
  const equal = await runtime.serve(dish, { asOf: '2026-12-09T22:30:00Z' });
  assert.equal((equal.outputs.assess as any).status, 'waiting');
  const after = await runtime.serve(dish, { asOf: '2026-12-09T22:30:01Z' });
  assert.equal((after.outputs.assess as any).status, 'overdue');
});
test('Old periods, future filings, stale and incomplete evidence cannot masquerade as current filing', async () => {
  const feed: FilingFeed = {
    available: true,
    complete: true,
    observedAt: now,
    synthetic: false,
    sourceUrl: NT_URL,
    records: [
      {
        form: '10-Q',
        period: '2026-07-26',
        filingDate: '2026-08-26',
        acceptedAt: '2026-08-26T20:36:00Z',
        accession: 'old',
        url: NT_URL,
      },
      {
        form: '10-Q',
        period: todayValues.period,
        filingDate: '2026-12-10',
        acceptedAt: '2026-12-10T20:00:00Z',
        accession: 'future',
        url: NT_URL,
      },
    ],
  };
  const ctx = {
    runId: 'test',
    asOf: now,
    mode: 'live' as const,
    signal: new AbortController().signal,
    idempotencyKey: 'test',
  };
  const result = await assess.execute({ feed, ...todayValues }, ctx);
  assert.equal(result.status, 'waiting');
  for (const changed of [
    { ...feed, complete: false },
    { ...feed, observedAt: '2026-12-08T15:00:00Z' },
    { ...feed, observedAt: '2026-12-10T15:00:00Z' },
  ])
    assert.equal(
      (await assess.execute({ feed: changed, ...todayValues }, ctx)).status,
      'unable_to_determine',
    );
});
test('Repeated Runs and a SQLite reopen do not duplicate confirmed sink deliveries', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'kitchen-'));
  const { registry, compiler, delivered } = setup();
  const dish = await dishFor(compiler);
  const file = join(folder, 'runs.sqlite');
  let store = new SqliteStore(file);
  const first = await new KitchenRuntime(registry, store).serve(dish, { asOf: now });
  store.close();
  store = new SqliteStore(file);
  const saved = await store.getRun(first.id);
  assert.equal(saved?.outputs.assess && saved.status, 'succeeded');
  const second = await new KitchenRuntime(registry, store).serve(dish, {
    asOf: '2026-12-09T15:01:00Z',
  });
  assert.equal(second.steps.find((s) => s.nodeId === 'deliver')?.reused, true);
  assert.equal(delivered.length, 1);
  assert.equal((await store.listRuns()).length, 2);
  store.close();
  rmSync(folder, { recursive: true });
});
test('Concurrent sink delivery is claimed atomically and ambiguous errors are not resent', async () => {
  const { registry, compiler } = setup();
  let effects = 0;
  registry.get('evidence-log').execute = async () => {
    effects++;
    await new Promise((r) => setTimeout(r, 20));
    throw new Error('Destination connection lost after write');
  };
  const runtime = new KitchenRuntime(registry);
  const dish = await dishFor(compiler);
  const runs = await Promise.all([
    runtime.serve(dish, { asOf: now }),
    runtime.serve(dish, { asOf: now }),
  ]);
  assert.equal(effects, 1);
  assert.ok(runs.every((r) => r.status === 'failed'));
  const again = await runtime.serve(dish, { asOf: now });
  assert.equal(effects, 1);
  assert.match(again.error!, /uncertain/);
});
test('Source failure retries, persists steps, and never invokes a downstream sink', async () => {
  const { registry, compiler, delivered } = setup();
  let reads = 0;
  registry.get('scenario-source').execute = () => {
    reads++;
    throw new Error('source failure');
  };
  const run = await new KitchenRuntime(registry).serve(await dishFor(compiler), { asOf: now });
  assert.equal(reads, 2);
  assert.equal(run.status, 'failed');
  assert.equal(run.steps[2]?.status, 'skipped');
  assert.equal(delivered.length, 0);
});
test('Timeout and cancellation terminate the Run', async () => {
  const { registry, compiler } = setup();
  registry.get('scenario-source').execute = () => new Promise(() => {});
  const dish = await dishFor(compiler);
  dish.nodes[0]!.timeoutMs = 10;
  dish.nodes[0]!.retry = 0;
  const run = await new KitchenRuntime(registry).serve(dish);
  assert.match(run.error!, /timed out/);
  const controller = new AbortController();
  controller.abort();
  const stopped = await new KitchenRuntime(registry).serve(dish, { signal: controller.signal });
  assert.match(stopped.error!, /cancelled/);
});
test('Replay swaps Sources, prevents future snapshot access and suppresses real sinks', async () => {
  const { registry, compiler, delivered } = setup();
  const input = { cik: todayValues.cik, period: todayValues.period };
  const source = registry.get('scenario-source');
  const feed = await source.execute(input, {
    runId: 'fixture',
    asOf: now,
    mode: 'live',
    signal: new AbortController().signal,
    idempotencyKey: 'x',
  });
  registry.register(historySource([{ at: now, input, output: feed }]));
  const runtime = new KitchenRuntime(registry);
  const dish = await dishFor(compiler);
  const [before, at] = await runtime.replay(dish, ['2026-12-09T14:59:59Z', now], {
    filings: 'sec-history',
  });
  assert.equal(before?.status, 'failed');
  assert.match(before?.error ?? '', /No historical/);
  assert.equal(at?.status, 'succeeded');
  assert.equal((at?.outputs.deliver as any).simulated, true);
  assert.equal(delivered.length, 0);
  assert.equal(dish.bindings.connections.filings, 'scenario-source');
  registry.get('scenario-source').sourceMode = 'live';
  await assert.rejects(runtime.serve(dish, { mode: 'replay', asOf: now }), /historical/);
  await assert.rejects(runtime.serve(dish, { mode: 'replay' }), /explicit asOf/);
});
test('Bounded map and conditional nodes use the same interpreter', async () => {
  const { registry, compiler } = setup();
  registry.register({
    id: 'double',
    name: 'Double',
    description: 'double',
    kind: 'transform',
    contract: 'number/v1',
    input: z.object({ item: z.number() }),
    output: z.number(),
    execute: ({ item }) => item * 2,
  });
  const dish = await dishFor(compiler);
  dish.nodes = [
    {
      id: 'mapped',
      title: 'Map',
      kind: 'map',
      capability: 'double',
      inputs: {},
      dependsOn: [],
      retry: 0,
      timeoutMs: 100,
      map: { items: literal([1, 2, 3]), itemKey: 'item', maxItems: 3 },
    },
  ];
  const run = await new KitchenRuntime(registry).serve(dish);
  assert.deepEqual(run.outputs.mapped, [2, 4, 6]);
  dish.nodes[0]!.map!.maxItems = 2;
  assert.equal((await new KitchenRuntime(registry).serve(dish)).status, 'failed');
  dish.nodes[0]!.when = { value: literal(false), equals: true };
  assert.equal((await new KitchenRuntime(registry).serve(dish)).steps[0]?.status, 'skipped');
});
test('SEC NT period is read from the document, not submissions reportDate', async () => {
  const source = secSource({
    userAgent: 'test',
    fetch: async (url: any) =>
      new Response(
        String(url).endsWith('.json')
          ? JSON.stringify({
              filings: {
                recent: {
                  form: ['NT 10-Q', '10-Q'],
                  filingDate: ['2026-12-04', '2026-08-26'],
                  reportDate: ['2026-12-04', '2026-07-26'],
                  accessionNumber: ['0001045810-26-000095', '0001045810-26-000075'],
                  primaryDocument: ['notice.htm', 'old.htm'],
                  acceptanceDateTime: ['2026-12-04T21:45:13Z', '2026-08-26T20:36:00Z'],
                },
              },
            })
          : '<div>For Period Ended&#58; October 25, 2026</div>',
        { status: 200 },
      ),
  });
  const feed = await source.execute(
    { cik: todayValues.cik, period: todayValues.period },
    {
      runId: 'test',
      asOf: now,
      mode: 'live',
      signal: new AbortController().signal,
      idempotencyKey: 'x',
    },
  );
  assert.equal(feed.complete, true);
  assert.equal(feed.records[0].period, '2026-10-25');
  assert.equal(feed.records[0].form, 'NT 10-Q');
});
test('SEC HTTP errors return unavailable evidence, not empty-success data', async () => {
  const source = secSource({
    userAgent: 'test',
    fetch: async () => new Response('unavailable', { status: 503 }),
  });
  const feed = await source.execute(
    { cik: todayValues.cik, period: todayValues.period },
    {
      runId: 'test',
      asOf: now,
      mode: 'live',
      signal: new AbortController().signal,
      idempotencyKey: 'x',
    },
  );
  assert.equal(feed.available, false);
  assert.equal(feed.complete, false);
});
test('OpenAI-compatible and Anthropic adapters return structured JSON without leaking response bodies', async () => {
  for (const provider of ['openai', 'anthropic'] as const) {
    let request: any;
    const model = new HttpStructuredModel({
      provider,
      model: 'host-selected-model',
      apiKey: 'test-secret',
      fetch: async (_url, init) => {
        request = JSON.parse(String(init?.body));
        return new Response(
          JSON.stringify(
            provider === 'openai'
              ? { choices: [{ message: { content: '{"ok":true}' } }] }
              : { content: [{ type: 'tool_use', name: 'return_result', input: { ok: true } }] },
          ),
        );
      },
    });
    assert.deepEqual(
      await model.generate({
        task: 'plan',
        instruction: 'return data',
        context: {},
        schema: { type: 'object' },
      }),
      { ok: true },
    );
    assert.equal(request.model, 'host-selected-model');
  }
  const model = new HttpStructuredModel({
    provider: 'openai',
    model: 'm',
    apiKey: 'key',
    fetch: async () => new Response('secret upstream error', { status: 401 }),
  });
  await assert.rejects(
    model.generate({ task: 'plan', instruction: '', context: {}, schema: {} }),
    /^Error: Model provider returned HTTP 401$/,
  );
});
test('Run observers cannot change persisted execution results', async () => {
  const { registry, compiler } = setup();
  const store = new MemoryStore();
  const runtime = new KitchenRuntime(registry, store);
  const run = await runtime.serve(await dishFor(compiler), {
    asOf: now,
    onEvent: (r) => {
      r.status = 'failed';
      throw Error('observer');
    },
  });
  assert.equal(run.status, 'succeeded');
  assert.equal((await store.getRun(run.id))?.status, 'succeeded');
});

test('Anthropic root and /v1 base URLs use automatic tool choice', async () => {
  for (const baseUrl of ['https://example.test', 'https://example.test/v1/']) {
    let address = '';
    let body: any;
    const model = new HttpStructuredModel({
      provider: 'anthropic',
      model: 'host-model',
      apiKey: 'test-only',
      baseUrl,
      fetch: async (url, init) => {
        address = String(url);
        body = JSON.parse(String(init?.body));
        return new Response(
          JSON.stringify({
            content: [{ type: 'tool_use', name: 'return_result', input: { ok: true } }],
          }),
        );
      },
    });
    await model.generate({
      task: 'plan',
      instruction: 'Return result',
      context: {},
      schema: { type: 'object' },
    });
    assert.equal(address, 'https://example.test/v1/messages');
    assert.deepEqual(body.tool_choice, { type: 'auto' });
    assert.match(body.system, /return_result/);
  }
});

test('LLM concrete intent extracts explicit bindings and compiles directly without an interview', async () => {
  const { registry } = setup();
  const tasks: string[] = [];
  const fixture = new NvidiaFixtureModel();
  const model: StructuredModel = {
    name: 'explicit-intent-test',
    mode: 'llm',
    async generate(request) {
      tasks.push(request.task);
      if (request.task === 'design') return recipe;
      if (request.task === 'bind')
        return {
          values: todayValues,
          connections: { filings: 'scenario-source', delivery: 'evidence-log' },
        };
      return fixture.generate(request);
    },
  };
  const result = await new KitchenCompiler(model, registry).compile({
    kind: 'intent',
    title: '具体监测',
    intent: JSON.stringify({
      values: todayValues,
      source: 'scenario-source',
      sink: 'evidence-log',
    }),
  });
  assert.equal(result.status, 'ready');
  assert.deepEqual(tasks, ['design', 'bind', 'plan']);
  if (result.status === 'ready')
    assert.equal(result.dish.bindings.values.deadline, todayValues.deadline);
});
test('Incomplete intent retains extracted values and only asks missing questions; answers override extraction', async () => {
  const { registry } = setup();
  const tasks: string[] = [];
  const model: StructuredModel = {
    name: 'partial-intent-test',
    mode: 'llm',
    async generate(request) {
      tasks.push(request.task);
      return request.task === 'design'
        ? recipe
        : { values: { company: 'NVIDIA' }, connections: { filings: 'scenario-source' } };
    },
  };
  const compiler = new KitchenCompiler(model, registry);
  const result = await compiler.compile(
    { kind: 'intent', title: '监测', intent: 'NVIDIA，source scenario-source' },
    { values: { company: 'Explicit answer' } },
  );
  assert.equal(result.status, 'questions');
  if (result.status === 'questions') {
    assert.equal(result.bindings.values.company, 'Explicit answer');
    assert.ok(!result.questions.some((q) => q.key === 'company' || q.key === 'filings'));
    assert.ok(result.questions.some((q) => q.key === 'deadline'));
  }
  assert.deepEqual(tasks, ['design', 'bind']);
});

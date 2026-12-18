import { dialog } from './dialog.js';
import { webLogin } from './login.js';
import { workbench } from './workbench.js';
import { SourceService, jsonEvidenceSink } from './sources.js';
import compression from 'compression';
import express, { type Request } from 'express';
import { createServer } from 'node:http';
import { createServer as createViteServer } from 'vite';
import { fileURLToPath } from 'node:url';
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import {
  DishSchema,
  KitchenCompiler,
  KitchenRuntime,
  Registry,
  z,
  type Snapshot,
} from '@flow-kitchen/sdk';
import { SqliteStore, HttpStructuredModel } from '@flow-kitchen/sdk/node';
import {
  recipe,
  todayValues,
  Feed,
  Input,
  NT_URL,
  type FilingFeed,
} from '../../../examples/nvidia/model.js';
import {
  secSource,
  historySource,
  scenarioSource,
  assess,
  evidenceSink,
} from '../../../examples/nvidia/connectors.js';
import { NvidiaFixtureModel } from '../../../examples/nvidia/fixture-model.js';

const root = fileURLToPath(new URL('../../../', import.meta.url));
if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));
const dataDir = process.env.KITCHEN_DATA_DIR ?? join(root, 'data');
mkdirSync(dataDir, { recursive: true });
const store = new SqliteStore(join(dataDir, 'kitchen.sqlite'));
const snapshotSchema = z.object({ at: z.iso.datetime(), input: Input, output: Feed });
const bundled = JSON.parse(
  readFileSync(join(root, 'examples/nvidia/observed-snapshot.json'), 'utf8'),
);
const archiveFile = join(dataDir, 'snapshots.json');
const snapshots: z.infer<typeof snapshotSchema>[] = z
  .array(snapshotSchema)
  .parse(
    existsSync(archiveFile)
      ? JSON.parse(readFileSync(archiveFile, 'utf8'))
      : process.env.KITCHEN_EMPTY_START === 'true'
        ? []
        : [bundled],
  );
function saveSnapshot(snapshot: Snapshot<z.infer<typeof Input>, FilingFeed>) {
  snapshots.push(snapshot);
  if (snapshots.length > 1000) snapshots.splice(0, snapshots.length - 1000);
  writeFileSync(archiveFile + '.tmp', JSON.stringify(snapshots));
  renameSync(archiveFile + '.tmp', archiveFile);
}
const provider =
  (process.env.NEW_API_PROTOCOL ?? process.env.LLM_PROVIDER) === 'anthropic'
    ? 'anthropic'
    : 'openai';
const apiKey = process.env.NEW_API_BASE_URL
  ? process.env.NEW_API_KEY
  : process.env.LLM_API_KEY ||
    (provider === 'anthropic'
      ? process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_API_KEY
      : process.env.OPENAI_API_KEY);
const model =
  process.env.NEW_API_MODEL ||
  process.env.LLM_MODEL ||
  (provider === 'anthropic' ? process.env.ANTHROPIC_MODEL : undefined);
const baseUrl =
  process.env.NEW_API_BASE_URL ||
  process.env.LLM_BASE_URL ||
  (provider === 'anthropic' ? process.env.ANTHROPIC_BASE_URL : undefined);
const llm =
  apiKey && model
    ? new HttpStructuredModel({
        reasoningEffort: process.env.NEW_API_REASONING_EFFORT === 'medium' ? 'medium' : undefined,
        provider,
        apiKey,
        model,
        baseUrl,
      })
    : null;
const endpoint = baseUrl ? new URL(baseUrl) : null;
const gateway =
  endpoint &&
  endpoint.protocol === 'https:' &&
  model &&
  (process.env.NEW_API_BASE_URL || process.env.ENABLE_NEW_API_KEYS === 'true')
    ? { host: endpoint.host, model }
    : null;
function modelFor(req: Request, transport?: typeof fetch) {
  const key = req.get('X-New-API-Key');
  if (key === undefined) {
    if (transport && model && apiKey)
      return new HttpStructuredModel({
        reasoningEffort: process.env.NEW_API_REASONING_EFFORT === 'medium' ? 'medium' : undefined,
        provider,
        model,
        apiKey,
        baseUrl,
        fetch: transport,
      });
    return llm;
  }
  if (!gateway || !baseUrl) throw Error('服务端未启用 New API 个人密钥');
  if (!/^sk-[!-~]{8,500}$/.test(key)) throw Error('New API Key 格式不正确');
  return new HttpStructuredModel({
    reasoningEffort: process.env.NEW_API_REASONING_EFFORT === 'medium' ? 'medium' : undefined,
    provider,
    apiKey: key,
    model: gateway.model,
    baseUrl,
    fetch: transport,
  });
}
const fixture = new NvidiaFixtureModel();
const sourceService = new SourceService(dataDir);
function registry(
  scenario: Parameters<typeof scenarioSource>[0] = 'extension',
  sourceIds?: string[],
) {
  const live = secSource({
    userAgent: process.env.SEC_USER_AGENT ?? 'FlowKitchen/0.2 open-source demo',
    onSnapshot: saveSnapshot,
  });
  const execute = live.execute;
  live.execute = async (input, ctx) => {
    const recent = [...snapshots]
      .reverse()
      .find(
        (s) =>
          s.input.cik === input.cik &&
          s.input.period === input.period &&
          Date.now() - Date.parse(s.at) >= 0 &&
          Date.now() - Date.parse(s.at) < 30000,
      );
    if (recent) return recent.output;
    return execute(input, ctx);
  };
  const result = new Registry()
    .register(live)
    .register(historySource(snapshots))
    .register(scenarioSource(scenario))
    .register(assess)
    .register(evidenceSink())
    .register(jsonEvidenceSink);
  for (const cap of sourceService.capabilities(sourceIds)) result.register(cap);
  return result;
}
function compiler(req: Request, mode: unknown, ids: unknown = []) {
  const sourceIds = z.array(z.string()).max(20).parse(ids);
  const chosen = modelFor(req);
  if (mode === 'llm' && !chosen)
    throw new Error('请在服务端 .env 配置 LLM_MODEL 和 LLM_API_KEY；密钥不会发往浏览器。');
  const capabilities = sourceIds.length
    ? new Registry().register(jsonEvidenceSink)
    : registry('extension', []);
  if (sourceIds.length)
    for (const cap of sourceService
      .capabilities(sourceIds)
      .filter((c) => c.sourceMode !== 'historical'))
      capabilities.register(cap);
  return new KitchenCompiler(mode === 'llm' ? chosen! : fixture, capabilities);
}
const app = express();
app.disable('x-powered-by');
const passwordHash = process.env.KITCHEN_PASSWORD_HASH;
if (process.env.KITCHEN_REQUIRE_LOGIN === 'true' && !passwordHash)
  throw Error('Kitchen requires a password hash');
app.get('/healthz', (_, res) => res.sendStatus(204));
if (passwordHash) app.use(webLogin(passwordHash));
app.get('/auth/status', (_, res) => res.json({ enabled: !!passwordHash }));
app.use(express.json({ limit: '128kb' }));
// Mutating demo endpoints are same-origin; bind to loopback unless a host opts in.
app.use('/api', (req, res, next) => {
  const origin = req.get('origin');
  if (origin && new URL(origin).host !== req.get('host')) {
    res.status(403).json({ error: 'Cross-origin writes are not enabled' });
    return;
  }
  next();
});
const readLocal = null;
app.use(
  '/api/dialog',
  compression(),
  dialog(
    modelFor,
    readLocal,
    join(dataDir, 'programs.sqlite'),
    endpoint?.origin,
    sourceService.client,
  ),
);
app.use('/api/sources', sourceService.router);
app.get('/api/model-gateway', (_, res) => res.json(gateway));
app.use('/api/workbench', workbench(dataDir, sourceService.client, modelFor, store));
app.get('/api/config', (_req, res) =>
  res.json({
    recipe,
    values: todayValues,
    llm: llm ? { name: llm.name } : null,
    capabilities: registry().describe(),
    snapshots: snapshots.map((s) => ({ at: s.at, input: s.input, complete: s.output.complete })),
    now: new Date().toISOString(),
    sourceInstances: sourceService.list(),
    providerSnapshots: sourceService.snapshots(),
    references: [
      { label: 'SEC 延期通知', url: NT_URL },
      { label: 'SEC 官方申报记录', url: 'https://data.sec.gov/submissions/CIK0001045810.json' },
      {
        label: 'EDGAR 时间规则',
        url: 'https://www.sec.gov/submit-filings/filer-support-resources/how-do-i-guides/determine-status-my-filing',
      },
    ],
  }),
);
app.post('/api/compile', async (req, res) =>
  res.json(
    await compiler(req, req.body.compiler, req.body.sourceIds).cook(
      req.body.input,
      req.body.bindings,
    ),
  ),
);
app.post('/api/extract', async (req, res) =>
  res.json(
    await compiler(
      req,
      req.body.compiler,
      req.body.sourceIds ?? sourceService.list().map((s) => s.id),
    ).extract(req.body.dish),
  ),
);
const RunBody = z.object({
  dish: z.unknown(),
  mode: z.enum(['live', 'replay']).default('live'),
  asOf: z.iso.datetime().optional(),
  scenario: z.enum(['extension', 'on_time', 'late', 'missing', 'unavailable']).optional(),
  connections: z.record(z.string(), z.string()).optional(),
});
app.post('/api/runs', async (req, res) => {
  const body = RunBody.parse(req.body);
  const engine = new KitchenRuntime(registry(body.scenario), store);
  if (req.get('accept') === 'application/x-ndjson') {
    const controller = new AbortController();
    res.on('close', () => controller.abort());
    res.setHeader('Content-Type', 'application/x-ndjson');
    res.setHeader('Cache-Control', 'no-store');
    res.flushHeaders();
    const send = (value: unknown) => {
      if (!res.destroyed) res.write(JSON.stringify(value) + '\n');
    };
    try {
      const run = await engine.serve(body.dish as any, {
        mode: body.mode,
        asOf: body.mode === 'replay' ? body.asOf : undefined,
        connections: body.connections,
        signal: controller.signal,
        onEvent: (run) => send({ type: 'run', run }),
      });
      send({ type: 'done', run });
    } catch (error) {
      send({ type: 'error', error: error instanceof Error ? error.message : 'Execution failed' });
    } finally {
      res.end();
    }
    return;
  }

  res.json(
    await engine.serve(body.dish as any, {
      mode: body.mode,
      asOf: body.mode === 'replay' ? body.asOf : undefined,
      connections: body.connections,
    }),
  );
});
app.post('/api/replay', async (req, res) => {
  const body = z
    .object({ dish: DishSchema, times: z.array(z.iso.datetime()).min(1).max(100) })
    .parse(req.body);
  const connections: Record<string, string> = {};
  const known = sourceService.list();
  for (const slot of body.dish.recipe.slots.filter((s) => s.kind === 'source')) {
    const bound = body.dish.bindings.connections[slot.key]!;
    if (slot.contract === 'filing-feed/v1') connections[slot.key] = 'sec-history';
    else if (known.some((s) => s.id === bound)) connections[slot.key] = bound + '-history';
    else if (bound.endsWith('-history')) connections[slot.key] = bound;
    else throw new Error('No historical Source is registered for ' + slot.key);
  }
  res.json(await new KitchenRuntime(registry(), store).replay(body.dish, body.times, connections));
});
app.get('/api/runs', async (_req, res) => res.json(await store.listRuns()));
app.get('/api/runs/:id', async (req, res) => {
  const run = await store.getRun(String(req.params.id));
  res.status(run ? 200 : 404).json(run ?? { error: 'Run not found' });
});
app.get('/api/health', (_req, res) => res.json({ status: 'ok', version: '0.2.0', llm: !!llm }));
app.use(
  '/api',
  (err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Request failed' });
  },
);
const server = createServer(app);
if (process.env.NODE_ENV === 'production') {
  const dist = join(root, 'apps/demo/dist');
  app.use(compression());
  app.use('/assets', express.static(join(dist, 'assets'), { immutable: true, maxAge: '1y' }));
  app.use(express.static(dist));
} else {
  const vite = await createViteServer({
    root: join(root, 'apps/demo'),
    server: {
      middlewareMode: true,
      hmr: process.env.KITCHEN_HMR === '0' ? false : { server },
    },
    appType: 'spa',
  });
  app.use(vite.middlewares);
}
const port = Number(process.env.PORT ?? 5173);
const host = process.env.HOST ?? '127.0.0.1';
server.listen(port, host, () => console.log(`Flow Kitchen: http://${host}:${port}`));
process.on('SIGTERM', () =>
  server.close(() => {
    store.close();
    process.exit(0);
  }),
);

import { Router } from 'express';
import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { z, canonical, type Capability, type Json } from '@flow-kitchen/sdk';
import {
  SourceClient,
  SourceError,
  endpoints,
  providers,
  endpoint,
  validateParameters,
  ResultSchema,
  type SourceInstance,
  type SourceResult,
} from '@flow-kitchen/sources';
const instanceSchema = z.object({
  id: z.string(),
  name: z.string(),
  endpoint: z.string(),
  parameters: z.record(z.string(), z.json()),
  createdAt: z.iso.datetime(),
  window: z
    .object({
      maxMessages: z.number().int().min(1).max(100),
      durationMs: z.number().int().min(100).max(20000),
    })
    .optional(),
});
export class SourceService {
  readonly router = Router();
  readonly client: SourceClient;
  private instances: SourceInstance[];
  private observations: { sourceId: string; result: SourceResult }[];
  constructor(private directory: string) {
    const instancesFile = join(directory, 'source-instances.json'),
      historyFile = join(directory, 'provider-snapshots.json');
    this.instances = existsSync(instancesFile)
      ? z.array(instanceSchema).parse(JSON.parse(readFileSync(instancesFile, 'utf8')))
      : [];
    this.observations = existsSync(historyFile)
      ? JSON.parse(readFileSync(historyFile, 'utf8'))
      : [];
    this.client = new SourceClient({
      credentials: { fmp: process.env.FMP_API_KEY, 'sec-api': process.env.SEC_API_KEY },
      onResult: (sourceId, result) => {
        if (sourceId) {
          this.observations.push({ sourceId, result });
          if (this.observations.length > 500)
            this.observations.splice(0, this.observations.length - 500);
          this.save(historyFile, this.observations);
        }
      },
    });
    this.router.get('/catalog', (_req, res) =>
      res.json({
        providers: providers.map((p) => ({
          ...p,
          configured: this.client.isConfigured(p.id),
          count: endpoints.filter((e) => e.provider === p.id).length,
        })),
        endpoints: endpoints.map(
          ({ id, provider, name, category, categories, mode, method, url }) => ({
            id,
            provider,
            name,
            category,
            categories,
            mode,
            method,
            url,
          }),
        ),
      }),
    );
    this.router.get('/catalog/:id', (req, res) => res.json(endpoint(String(req.params.id))));
    this.router.get('/instances', (_req, res) => res.json(this.list()));
    this.router.post('/instances', (req, res) => {
      const body = z
        .object({
          endpoint: z.string(),
          parameters: z.record(z.string(), z.json()),
          name: z.string().max(120).optional(),
          window: z
            .object({
              maxMessages: z.number().int().min(1).max(100),
              durationMs: z.number().int().min(100).max(20000),
            })
            .optional(),
        })
        .parse(req.body);
      const def = endpoint(body.endpoint);
      const parameters = validateParameters(def, body.parameters);
      const id =
        'source-' +
        createHash('sha256')
          .update(canonical({ endpoint: def.id, parameters, window: body.window ?? null }))
          .digest('hex')
          .slice(0, 16);
      let instance = this.instances.find((s) => s.id === id);
      if (!instance) {
        if (this.instances.length >= 100) throw new Error('Demo limit: 100 concrete Sources');
        instance = {
          id,
          name: body.name ?? `${def.provider} · ${def.name}`,
          endpoint: def.id,
          parameters,
          createdAt: new Date().toISOString(),
          ...(body.window ? { window: body.window } : {}),
        };
        this.instances.push(instance);
        this.save(instancesFile, this.instances);
      }
      res.json(instance);
    });
    this.router.post('/read', async (req, res) => {
      const b = z
        .object({ endpoint: z.string(), parameters: z.record(z.string(), z.json()) })
        .parse(req.body);
      res.json(await this.client.request(b.endpoint, b.parameters, { maxBytes: 2 * 1024 * 1024 }));
    });
    this.router.post('/batch', async (req, res) => {
      const b = z
        .object({
          requests: z
            .array(z.object({ endpoint: z.string(), parameters: z.record(z.string(), z.json()) }))
            .min(1)
            .max(20),
          concurrency: z.number().int().min(1).max(4).default(2),
        })
        .parse(req.body);
      res.json(await this.client.batch(b.requests, { concurrency: b.concurrency }));
    });
    this.router.post('/stream', async (req, res) => {
      const b = z
        .object({
          endpoint: z.string(),
          parameters: z.record(z.string(), z.json()),
          durationMs: z.number().int().min(100).max(20000).default(5000),
          maxMessages: z.number().int().min(1).max(100).default(20),
        })
        .parse(req.body);
      const controller = new AbortController();
      res.on('close', () => controller.abort());
      res.setHeader('Content-Type', 'application/x-ndjson');
      res.setHeader('Cache-Control', 'no-store');
      res.flushHeaders();
      res.write(JSON.stringify({ type: 'start' }) + '\n');
      try {
        let count = 0;
        for await (const event of this.client.stream(b.endpoint, b.parameters, {
          signal: controller.signal,
          durationMs: b.durationMs,
          maxMessages: b.maxMessages,
        })) {
          res.write(JSON.stringify({ type: 'event', event }) + '\n');
          count++;
        }
        res.write(
          JSON.stringify({
            type: 'end',
            count,
            message: count
              ? 'Observation window complete'
              : '窗口内没有新事件；不代表目标事件没有发生。',
          }) + '\n',
        );
      } catch (error) {
        if (!controller.signal.aborted)
          res.write(
            JSON.stringify({
              type: 'error',
              error: error instanceof Error ? error.message : 'Stream failed',
            }) + '\n',
          );
      } finally {
        res.end();
      }
    });
    this.router.use((error: unknown, _req: any, res: any, _next: any) => {
      res.status(error instanceof SourceError && error.code === 'rate_limited' ? 429 : 400).json({
        error: error instanceof Error ? error.message : 'Source operation failed',
        ...(error instanceof SourceError ? { code: error.code, upstreamStatus: error.status } : {}),
      });
    });
  }
  private save(file: string, value: unknown) {
    writeFileSync(file + '.tmp', JSON.stringify(value));
    renameSync(file + '.tmp', file);
  }
  list() {
    return structuredClone(this.instances);
  }
  snapshots() {
    return this.observations.map((o) => ({ sourceId: o.sourceId, at: o.result.observedAt }));
  }
  capabilities(ids?: string[]): Capability[] {
    if (ids)
      for (const id of ids)
        if (!this.instances.some((s) => s.id === id))
          throw new Error('Unknown concrete Source: ' + id);
    return this.instances
      .filter((s) => !ids || ids.includes(s.id))
      .flatMap((instance) => [
        this.client.bind(instance),
        {
          id: instance.id + '-history',
          name: instance.name + ' · 历史观察',
          kind: 'source' as const,
          sourceMode: 'historical' as const,
          contract: 'source-result/v1',
          description:
            'Only a stored provider observation at or before asOf. Never fetch current data for a historical run.',
          input: z.object({}).strict(),
          output: ResultSchema,
          execute: (_input: unknown, ctx: any) => {
            const found = [...this.observations]
              .reverse()
              .find(
                (o) =>
                  o.sourceId === instance.id &&
                  Date.parse(o.result.observedAt) <= Date.parse(ctx.asOf),
              );
            if (!found) throw new Error('No saved provider observation existed at this time');
            return structuredClone(found.result);
          },
        },
      ]);
  }
}
export const jsonEvidenceSink: Capability = {
  id: 'json-evidence',
  name: 'JSON Evidence · 任意结果',
  kind: 'sink',
  contract: 'json-evidence/v1',
  description:
    'Persist any JSON record in the Run evidence; no external notification. Input is {record: any JSON}.',
  input: z.object({ record: z.json() }).strict(),
  output: z.object({ stored: z.boolean(), key: z.string() }),
  execute: (_input, ctx) => ({ stored: true, key: ctx.idempotencyKey }),
};

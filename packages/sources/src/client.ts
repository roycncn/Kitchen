import { createHash } from 'node:crypto';
import { z, type Capability, type Json } from '@flow-kitchen/sdk';
import { endpoint } from './catalog.js';
import { inputSchema, ResultSchema, validateParameters } from './schema.js';
import type { Credentials, EndpointDefinition, SourceInstance, SourceResult } from './types.js';
import { streamEvents, type StreamOptions, type SocketFactory } from './stream.js';
export type ClientOptions = {
  credentials: Credentials;
  fetch?: typeof fetch;
  maxResponseBytes?: number;
  timeoutMs?: number;
  socketFactory?: SocketFactory;
  onResult?: (instanceId: string | undefined, result: SourceResult) => void;
};
export class SourceError extends Error {
  constructor(
    readonly endpointId: string,
    readonly code:
      | 'not_configured'
      | 'access_denied'
      | 'rate_limited'
      | 'invalid_parameters'
      | 'upstream_error'
      | 'response_limit'
      | 'transport_error',
    message: string,
    readonly status?: number,
    readonly retryAfter?: string,
  ) {
    super(message);
    this.name = 'SourceError';
  }
}
function valueText(value: Json) {
  return typeof value === 'object'
    ? Array.isArray(value)
      ? value.map((v) => (typeof v === 'object' ? JSON.stringify(v) : String(v))).join(',')
      : JSON.stringify(value)
    : String(value);
}
function encodePath(name: string, value: Json) {
  const raw = String(value);
  const segments = name === 'container' ? raw.split('/') : [raw];
  if (segments.some((s) => !s || s === '.' || s === '..' || s.includes('\\')))
    throw new Error(`Invalid path parameter: ${name}`);
  return segments.map(encodeURIComponent).join('/');
}
export function buildRequest(def: EndpointDefinition, parameters: Record<string, Json>) {
  let url = def.url;
  const body: Record<string, Json> = {};
  for (const p of def.parameters)
    if (p.location === 'path')
      url = url.replace('{' + p.name + '}', encodePath(p.name, parameters[p.name]!));
  if (/[{}]/.test(url)) throw new Error('Unbound URL path parameter');
  const target = new URL(url);
  for (const [name, value] of Object.entries(parameters)) {
    const param = def.parameters.find((p) => p.name === name);
    const location = param?.location ?? 'query';
    if (location === 'query') target.searchParams.set(name, valueText(value));
    else if (location === 'body') body[name] = value;
  }
  return { url: target.toString(), body };
}
export class SourceClient {
  constructor(private readonly options: ClientOptions) {}
  isConfigured(provider: 'fmp' | 'sec-api') {
    return Boolean(this.options.credentials[provider]);
  }
  private key(def: EndpointDefinition) {
    const key = this.options.credentials[def.provider];
    if (!key)
      throw new SourceError(
        def.id,
        'not_configured',
        `${def.provider} is not configured on the server`,
      );
    return key;
  }
  private redact(text: string) {
    for (const key of Object.values(this.options.credentials))
      if (key) text = text.replaceAll(key, '[REDACTED]');
    return text;
  }
  private async response(
    def: EndpointDefinition,
    parameters: Record<string, Json>,
    signal?: AbortSignal,
  ) {
    const key = this.key(def);
    const request = buildRequest(def, parameters);
    const controller = AbortSignal.timeout(this.options.timeoutMs ?? 30000);
    const combined = signal ? AbortSignal.any([signal, controller]) : controller;
    let response: Response;
    try {
      response = await (this.options.fetch ?? fetch)(request.url, {
        method: def.method as 'GET' | 'POST',
        headers: {
          Accept: 'application/json,text/plain,*/*',
          ...(def.provider === 'fmp' ? { apikey: key } : { Authorization: key }),
          ...(def.method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(def.method === 'POST' ? { body: JSON.stringify(request.body) } : {}),
        signal: combined,
        redirect: 'error',
      });
    } catch {
      throw new SourceError(
        def.id,
        'transport_error',
        combined.aborted ? 'Source request cancelled or timed out' : 'Provider connection failed',
      );
    }
    if (!response.ok) {
      await response.body?.cancel();
      const status = response.status;
      throw new SourceError(
        def.id,
        status === 401 || status === 403
          ? 'access_denied'
          : status === 429
            ? 'rate_limited'
            : status === 400
              ? 'invalid_parameters'
              : 'upstream_error',
        `${def.provider} returned HTTP ${status}${status === 401 || status === 403 ? ' (check credentials and endpoint entitlements)' : ''}`,
        status,
        response.headers.get('retry-after') ?? undefined,
      );
    }
    return response;
  }
  async request(
    id: string,
    input: Record<string, Json>,
    options: { signal?: AbortSignal; maxBytes?: number } = {},
  ): Promise<SourceResult> {
    const def = endpoint(id);
    if (def.method === 'WS') throw new Error('Use stream() or collect() for a streaming Source');
    const parameters = validateParameters(def, input);
    const response = await this.response(def, parameters, options.signal);
    const limit = options.maxBytes ?? this.options.maxResponseBytes ?? 10 * 1024 * 1024;
    if (Number(response.headers.get('content-length') ?? 0) > limit) {
      await response.body?.cancel();
      throw new SourceError(
        id,
        'response_limit',
        'Response exceeds the bounded read limit; use download() for large files',
      );
    }
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    const reader = response.body?.getReader();
    if (reader)
      try {
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          bytes += chunk.value.byteLength;
          if (bytes > limit)
            throw new SourceError(
              id,
              'response_limit',
              'Response exceeds the bounded read limit; use download() for large files',
            );
          chunks.push(chunk.value);
        }
      } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
      }
    const buffer = Buffer.concat(chunks);
    const contentType = response.headers.get('content-type') ?? 'application/octet-stream';
    let data: Json;
    if (def.response === 'json' || contentType.includes('json')) {
      try {
        data = JSON.parse(this.redact(buffer.toString('utf8')));
      } catch {
        throw new SourceError(id, 'upstream_error', 'Provider response was not valid JSON');
      }
      if (
        data &&
        typeof data === 'object' &&
        !Array.isArray(data) &&
        ('Error Message' in data || 'error' in data)
      )
        throw new SourceError(
          id,
          'upstream_error',
          'Provider returned an application-level error; check endpoint parameters and plan permissions',
        );
    } else if (def.response === 'text' || /text|csv|xml|html/.test(contentType)) {
      data = this.redact(buffer.toString('utf8'));
    } else data = { encoding: 'base64', bytes, content: buffer.toString('base64') };
    const result: SourceResult = {
      provider: def.provider,
      endpoint: id,
      observedAt: new Date().toISOString(),
      mode: def.mode,
      parameters,
      contentType,
      data,
    };
    const p = def.pagination;
    if (p) {
      const current = Number(parameters[p.cursor] ?? def.sample[p.cursor] ?? 0),
        size = Number(parameters[p.size] ?? p.defaultSize);
      if (!Number.isFinite(current) || !Number.isFinite(size) || size <= 0)
        throw new Error('Invalid pagination bounds');
      const list = Array.isArray(data)
        ? data
        : data && typeof data === 'object'
          ? Object.values(data).find((v) => Array.isArray(v))
          : undefined;
      const count = Array.isArray(list) ? list.length : 0;
      const next = current + (p.kind === 'page' ? 1 : size);
      const capped = p.maxOffset !== undefined && next >= p.maxOffset;
      result.pagination = {
        next:
          count >= size && !capped
            ? {
                ...parameters,
                [p.cursor]: ['number', 'integer'].includes(
                  def.parameters.find((param) => param.name === p.cursor)?.type ?? '',
                )
                  ? next
                  : String(next),
              }
            : null,
        capped: count >= size && capped,
      };
    }
    return result;
  }
  async *pages(
    id: string,
    parameters: Record<string, Json>,
    options: { maxPages?: number; signal?: AbortSignal } = {},
  ) {
    const max = options.maxPages ?? 10;
    if (!Number.isInteger(max) || max < 1 || max > 1000)
      throw new Error('maxPages must be between 1 and 1000');
    if (!endpoint(id).pagination)
      throw new Error('This endpoint has no documented pagination strategy');
    let next: Record<string, Json> | null = parameters;
    let previous = '';
    for (let i = 0; i < max && next; i++) {
      const result = await this.request(id, next, options);
      const hash = createHash('sha256').update(JSON.stringify(result.data)).digest('hex');
      if (hash === previous)
        throw new SourceError(
          id,
          'upstream_error',
          'Provider repeated the same page; pagination stopped',
        );
      previous = hash;
      yield result;
      next = result.pagination?.next ?? null;
    }
  }
  async batch(
    requests: { endpoint: string; parameters: Record<string, Json> }[],
    options: { concurrency?: number; signal?: AbortSignal } = {},
  ) {
    if (requests.length > 100) throw new Error('Batch limit is 100 requests');
    const concurrency = options.concurrency ?? 3;
    if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 8)
      throw new Error('Concurrency must be 1–8');
    const results: (
      | { ok: true; result: SourceResult }
      | { ok: false; endpoint: string; error: string; code: string }
    )[] = new Array(requests.length);
    let cursor = 0;
    await Promise.all(
      Array.from({ length: Math.min(concurrency, requests.length) }, async () => {
        while (cursor < requests.length) {
          const i = cursor++;
          const item = requests[i]!;
          try {
            results[i] = {
              ok: true,
              result: await this.request(item.endpoint, item.parameters, options),
            };
          } catch (error) {
            results[i] = {
              ok: false,
              endpoint: item.endpoint,
              error: this.redact(error instanceof Error ? error.message : 'Source failed'),
              code: error instanceof SourceError ? error.code : 'invalid_parameters',
            };
          }
        }
      }),
    );
    return results;
  }
  /** Streams a download directly to the host; the caller owns storage and byte limits. */
  async download(id: string, input: Record<string, Json>, signal?: AbortSignal) {
    const def = endpoint(id);
    if (def.method === 'WS') throw new Error('Use stream() for WebSockets');
    const parameters = validateParameters(def, input);
    const response = await this.response(def, parameters, signal);
    return {
      body: response.body,
      contentType: response.headers.get('content-type'),
      contentLength: response.headers.get('content-length'),
      endpoint: id,
      observedAt: new Date().toISOString(),
    };
  }
  stream(id: string, input: Record<string, Json>, options: StreamOptions = {}) {
    const def = endpoint(id);
    if (def.method !== 'WS') throw new Error('This endpoint is not a stream');
    const parameters = validateParameters(def, input);
    return streamEvents(def, parameters, this.key(def), {
      ...options,
      socketFactory: this.options.socketFactory,
    });
  }
  async collect(id: string, input: Record<string, Json>, options: StreamOptions = {}) {
    const def = endpoint(id),
      parameters = validateParameters(def, input),
      startedAt = new Date().toISOString();
    const data: Json[] = [];
    const maxMessages = options.maxMessages ?? 20;
    for await (const event of this.stream(id, parameters, {
      durationMs: 5000,
      ...options,
      maxMessages,
    }))
      data.push(event.data);
    return {
      provider: def.provider,
      endpoint: id,
      observedAt: new Date().toISOString(),
      mode: 'stream' as const,
      parameters,
      contentType: 'application/json',
      data,
      window: {
        startedAt,
        endedAt: new Date().toISOString(),
        reason: data.length >= maxMessages ? ('messages' as const) : ('duration' as const),
      },
    };
  }
  capability(id: string): Capability {
    const def = endpoint(id);
    return {
      id: def.id,
      name: `${def.provider} · ${def.name}`,
      kind: 'source',
      contract: 'source-result/v1',
      sourceMode: 'live',
      description: `${def.mode.toUpperCase()} ${def.method} ${def.url}. ${def.notes?.join(' ') ?? ''}`,
      input: inputSchema(def),
      output: ResultSchema,
      execute: async (input, ctx) =>
        def.method === 'WS'
          ? this.collect(id, input, { signal: ctx.signal, durationMs: 5000, maxMessages: 20 })
          : this.request(id, input, { signal: ctx.signal }),
    };
  }
  bind(inputInstance: SourceInstance): Capability {
    const instance = structuredClone(inputInstance);
    const def = endpoint(instance.endpoint);
    validateParameters(def, instance.parameters);
    if (!/^[a-zA-Z][\w-]*$/.test(instance.id)) throw new Error('Invalid source instance ID');
    return {
      id: instance.id,
      name: instance.name,
      kind: 'source',
      contract: 'source-result/v1',
      sourceMode: 'live',
      description: `Concrete ${def.provider} ${def.mode} Source: ${def.name}. Fixed parameters: ${JSON.stringify(instance.parameters)}. No input parameters are required.`,
      input: z.object({}).strict(),
      output: ResultSchema,
      execute: async (_input, ctx) => {
        const result =
          def.method === 'WS'
            ? await this.collect(def.id, instance.parameters, {
                signal: ctx.signal,
                durationMs: instance.window?.durationMs ?? 5000,
                maxMessages: instance.window?.maxMessages ?? 20,
              })
            : await this.request(def.id, instance.parameters, { signal: ctx.signal });
        this.options.onResult?.(instance.id, result);
        return result;
      },
    };
  }
}

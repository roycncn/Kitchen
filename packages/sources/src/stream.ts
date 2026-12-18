import WebSocket from 'ws';
import type { Json } from '@flow-kitchen/sdk';
import type { EndpointDefinition, SourceResult } from './types.js';
export type SocketFactory = (url: string) => WebSocket;
export type StreamOptions = {
  signal?: AbortSignal;
  durationMs?: number;
  maxMessages?: number;
  maxQueue?: number;
  socketFactory?: SocketFactory;
};
/** A native WebSocket iterator. A quiet window means no observed event, not proof of absence. */
export async function* streamEvents(
  def: EndpointDefinition,
  parameters: Record<string, Json>,
  apiKey: string,
  options: StreamOptions = {},
): AsyncGenerator<SourceResult> {
  const maxMessages = options.maxMessages ?? Infinity,
    maxQueue = options.maxQueue ?? 256;
  if (maxMessages < 1 || maxQueue < 1 || maxQueue > 10000) throw new Error('Invalid stream bounds');
  if (
    options.durationMs !== undefined &&
    (!Number.isFinite(options.durationMs) || options.durationMs < 1 || options.durationMs > 300000)
  )
    throw new Error('Stream window must be 1–300000 ms');
  if (options.signal?.aborted) throw new Error('Stream cancelled');
  const url = new URL(def.url);
  if (def.provider === 'sec-api') url.searchParams.set('apiKey', apiKey);
  const socket = (
    options.socketFactory ??
    ((url) => new WebSocket(url, { handshakeTimeout: 10000, maxPayload: 2 * 1024 * 1024 }))
  )(url.toString());
  const queue: SourceResult[] = [];
  let ended = false,
    opened = false,
    failure: Error | undefined,
    wake: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let subscribed = false;
  const notify = () => {
    wake?.();
    wake = undefined;
  };
  const stop = () => {
    ended = true;
    if (socket.readyState === WebSocket.OPEN) socket.close();
    else if (socket.readyState === WebSocket.CONNECTING) socket.terminate();
    notify();
  };
  const fail = (message: string) => {
    if (ended) return;
    failure = new Error(message);
    stop();
  };
  const cancel = () => fail('Stream cancelled');
  options.signal?.addEventListener('abort', cancel, { once: true });
  socket.on('open', () => {
    opened = true;
    if (def.provider === 'fmp') socket.send(JSON.stringify({ event: 'login', data: { apiKey } }));
    notify();
  });
  const subscribe = () => {
    if (subscribed) return;
    subscribed = true;
    socket.send(
      JSON.stringify({
        event: 'subscribe',
        data: { ticker: (parameters.symbols as Json[]).map((v) => String(v).toLowerCase()) },
      }),
    );
  };
  socket.on('message', (raw) => {
    if (ended) return;
    let parsed: any;
    try {
      parsed = JSON.parse(raw.toString().replaceAll(apiKey, '[REDACTED]'));
    } catch {
      fail('Provider sent a non-JSON WebSocket message');
      return;
    }
    for (const item of Array.isArray(parsed) ? parsed : [parsed]) {
      if (!item || typeof item !== 'object') continue;
      const description = JSON.stringify(item);
      if (
        item.error ||
        /unauthori[sz]ed|invalid api|authentication failed|not authorized|access denied|subscription required/i.test(
          description,
        )
      ) {
        fail('Stream access denied or provider error; check credentials and subscription');
        return;
      }
      if (def.provider === 'fmp') {
        if (
          !subscribed &&
          (/login|authenticated|success/i.test(description) || item.event === 'login')
        )
          subscribe();
        if (item.event || item.status || (!item.s && !item.symbol && !item.ticker)) continue;
      } else {
        if (!item.accessionNo && !item.formType) continue;
        if (
          parameters.ticker &&
          String(item.ticker).toUpperCase() !== String(parameters.ticker).toUpperCase()
        )
          continue;
        if (
          Array.isArray(parameters.formTypes) &&
          parameters.formTypes.length &&
          !parameters.formTypes.includes(item.formType)
        )
          continue;
      }
      if (queue.length >= maxQueue) {
        fail('Stream consumer fell behind; bounded event queue overflowed');
        return;
      }
      queue.push({
        provider: def.provider,
        endpoint: def.id,
        observedAt: new Date().toISOString(),
        mode: 'stream',
        parameters,
        contentType: 'application/json',
        data: item,
      });
      notify();
    }
  });
  socket.on('error', () => fail('Provider WebSocket connection failed'));
  socket.on('close', () => {
    if (!ended) fail('Provider closed the stream; continuity is not guaranteed');
  });
  if (options.durationMs !== undefined)
    timer = setTimeout(() => {
      if (!opened) fail('WebSocket connection timed out');
      else stop();
    }, options.durationMs);
  try {
    let count = 0;
    while (true) {
      if (options.signal?.aborted) throw new Error('Stream cancelled');
      if (failure) throw failure;
      const next = queue.shift();
      if (next) {
        yield next;
        if (++count >= maxMessages) break;
        continue;
      }
      if (ended) break;
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    }
  } finally {
    if (timer) clearTimeout(timer);
    options.signal?.removeEventListener('abort', cancel);
    stop();
  }
}

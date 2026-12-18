import { nextEvent, streamArgs } from './stream.js';
import { defineSource, z, type Registry } from '@flow-kitchen/sdk';
import type { SourceClient } from '@flow-kitchen/sources';
import { localTime, windowFor } from '../../../scripts/nvda-monitor/core.mjs';
import { barParams } from './local.js';
const symbol = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z0-9.-]{0,14}$/);
const range = { symbol, date: z.iso.date().optional() };
export const chart = barParams.extend({ symbol });
export const stories = z.strictObject({
  ...range,
  limit: z.number().int().min(1).max(100).default(20),
});
export const filings = z.strictObject({
  ...range,
  form: z
    .string()
    .regex(/^[A-Za-z0-9][A-Za-z0-9 /-]{0,20}$/)
    .optional(),
  limit: z.number().int().min(1).max(50).default(10),
});
const envelope = { source: z.string(), symbol: z.string() };
const timestamp = z.number().int();
const barsOut = z.object({
  ...envelope,
  interval: z.enum(['1m', '1d']),
  status: z.string().optional(),
  rows: z.array(
    z.object({
      timeMs: timestamp,
      trading_day: z.iso.date(),
      open: z.number(),
      high: z.number(),
      low: z.number(),
      close: z.number(),
      volume: z.number().nonnegative(),
    }),
  ),
});
const newsOut = z.object({
  ...envelope,
  rows: z.array(
    z.object({
      timeMs: timestamp,
      title: z.string(),
      story_id: z.string(),
      url: z.string(),
      source: z.string(),
      symbols: z.array(z.string()),
      snippet: z.string(),
    }),
  ),
});
const filingsOut = z.object({
  ...envelope,
  rows: z.array(
    z.object({
      timeMs: timestamp,
      formType: z.string(),
      accessionNo: z.string(),
      periodOfReport: z.string().nullable(),
      filedAt: z.string(),
      url: z.string().nullable(),
    }),
  ),
});
const streamOut = z.object({
  ...envelope,
  channel: z.enum(['T', 'Q', 'AM']),
  rows: z.array(z.looseObject({ ev: z.string(), sym: z.string() })).length(1),
});
export function marketSources() {
  return [
    process.env.FMP_API_KEY ? 'FMP' : '',
    process.env.SEC_API_KEY ? 'SEC API' : '',
    process.env.MASSIVE_API_KEY ? 'Massive' : '',
  ].filter(Boolean);
}
export function registerMarket(reg: Registry, client: SourceClient) {
  const cache = new Map<string, Promise<unknown>>();
  const sources = marketSources();
  if (process.env.MASSIVE_API_KEY && process.env.MASSIVE_WS_URL) {
    reg.register(
      defineSource({
        id: 'massiveLive',
        name: 'Massive 逐笔与分钟流',
        description: '等待下一条指定证券事件',
        io: {
          version: 1,
          transport: 'stream',
          timeBasis: '下一条事件，最长 35 秒',
          empty: 'unknown',
          example: { symbol: 'NVDA', channel: 'T' },
        },
        sourceMode: 'live',
        contract: 'market-event',
        input: streamArgs,
        output: streamOut,
        execute: async (args) => streamOut.parse(await nextEvent(args)),
      }),
    );
  }
  for (const [id, input, name, contract, provider] of [
    ['fmpBars', chart, 'FMP 美股行情', 'bars', 'FMP'],
    ['fmpNews', stories, 'FMP 股票新闻', 'news', 'FMP'],
    ['filings', filings, 'SEC API 申报', 'filings', 'SEC API'],
    ['massive', chart, 'Massive 美股行情', 'bars', 'Massive'],
  ] as const) {
    if (!sources.includes(provider)) continue;
    const output: z.ZodType =
      contract === 'bars' ? barsOut : contract === 'news' ? newsOut : filingsOut;
    reg.register(
      defineSource({
        id,
        input: input as z.ZodType,
        output,
        name,
        io: {
          version: 1,
          transport: 'batch',
          timeBasis: '美东自然日，timeMs 为 Unix 毫秒，时间倒序',
          empty: 'unknown',
          example: { symbol: 'NVDA', limit: 5 },
        },
        sourceMode: 'live',
        contract,
        description: name,
        execute: async (args) => {
          const key = JSON.stringify([id, args]);
          if (!cache.has(key)) cache.set(key, load(client, id, args));
          return z.json().parse(await cache.get(key));
        },
      }),
    );
  }
}
async function load(client: SourceClient, id: string, args: unknown) {
  if (id === 'filings') {
    const { symbol, date, form, limit } = filings.parse(args);
    let query = 'ticker:"' + symbol + '"';
    if (form) query += ' AND formType:"' + form + '"';
    if (date) {
      const { start, end } = windowFor(date, 'America/New_York');
      query +=
        ' AND filedAt:[' +
        new Date(start).toISOString() +
        ' TO ' +
        new Date(end - 1).toISOString() +
        ']';
    }
    const { data } = await client.request('sec-query-api', {
      query,
      size: String(limit),
      from: '0',
      sort: [{ filedAt: { order: 'desc' } }],
    });
    const items = z
      .object({ filings: z.array(z.record(z.string(), z.unknown())) })
      .parse(data).filings;
    return {
      source: 'SEC API',
      symbol,
      rows: items.map((r) => ({
        formType: r.formType,
        accessionNo: r.accessionNo,
        periodOfReport: r.periodOfReport ?? null,
        filedAt: r.filedAt,
        timeMs: Date.parse(String(r.filedAt)),
        url: r.linkToFilingDetails ?? r.linkToHtml ?? null,
      })),
    };
  }
  if (id === 'fmpNews') {
    const { symbol, date, limit } = stories.parse(args);
    const { data } = await client.request('fmp-news-stock', {
      symbols: [symbol],
      limit,
      ...(date ? { from: date, to: date } : {}),
    });
    if (!Array.isArray(data)) throw Error('FMP 新闻响应不完整');
    return {
      source: 'FMP',
      symbol,
      rows: z
        .array(
          z.object({
            publishedDate: z.string(),
            title: z.string(),
            url: z.string(),
            publisher: z.string().nullish(),
            site: z.string().nullish(),
            text: z.string().nullish(),
          }),
        )
        .parse(data)
        .slice(0, limit)
        .map((r) => ({
          timeMs: localTime(r.publishedDate),
          title: r.title,
          story_id: r.url,
          url: r.url,
          source: r.publisher ?? r.site ?? 'FMP',
          symbols: [symbol],
          snippet: r.text ?? '',
        })),
    };
  }
  const { symbol, date, limit, interval } = chart.parse(args);
  const minute = interval === '1m';
  if (id === 'massive') {
    const day = (offset: number) =>
      new Date(Date.now() - offset * 86400000).toISOString().slice(0, 10);
    const url =
      (process.env.MASSIVE_BASE_URL ?? 'https://api.massive.com') +
      '/v2/aggs/ticker/' +
      encodeURIComponent(symbol) +
      '/range/1/' +
      (minute ? 'minute' : 'day') +
      '/' +
      (date ?? day(minute ? 12 : 2400)) +
      '/' +
      (date ?? day(0)) +
      '?adjusted=true&sort=desc&limit=' +
      limit;
    const response = await fetch(url, {
      headers: process.env.MASSIVE_BASE_URL
        ? { 'X-Proxy-Key': process.env.MASSIVE_API_KEY! }
        : { Authorization: 'Bearer ' + process.env.MASSIVE_API_KEY },
      signal: AbortSignal.timeout(20000),
      redirect: 'error',
    });
    if (!response.ok) throw Error('Massive HTTP ' + response.status);
    const data = await response.json();
    if (
      !['OK', 'DELAYED'].includes(data.status) ||
      (!Array.isArray(data.results) && data.resultsCount !== 0)
    )
      throw Error('Massive 行情响应不完整');
    const fmt = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York' });
    return {
      source: 'Massive',
      symbol,
      interval,
      status: data.status,
      rows: (data.results ?? []).slice(0, limit).map((r: Record<string, number>) => ({
        timeMs: r.t,
        trading_day: fmt.format(r.t),
        open: r.o,
        high: r.h,
        low: r.l,
        close: r.c,
        volume: r.v,
      })),
    };
  }
  const { data } = await client.request(
    minute ? 'fmp-historical-chart-1min' : 'fmp-historical-price-eod-full',
    { symbol, ...(minute ? { allSessions: true } : {}), ...(date ? { from: date, to: date } : {}) },
  );
  if (!Array.isArray(data)) throw Error('FMP 行情响应不完整');
  return {
    source: 'FMP',
    symbol,
    interval,
    rows: z
      .array(
        z.object({
          date: z.string(),
          open: z.number(),
          close: z.number(),
          high: z.number(),
          low: z.number(),
          volume: z.number(),
        }),
      )
      .parse(data)
      .filter((r) => !date || r.date.startsWith(date))
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, limit)
      .map((r) => ({
        timeMs: localTime(minute ? r.date : r.date + ' 00:00:00'),
        trading_day: r.date.slice(0, 10),
        open: r.open,
        high: r.high,
        low: r.low,
        close: r.close,
        volume: r.volume,
      })),
  };
}

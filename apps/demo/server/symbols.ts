import { z } from '@flow-kitchen/sdk';

export const symbolInput = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[\p{L}\p{N} ._&'(),:/+$-]+$/u)
  .describe(
    '证券简码、标准代码、RIC 或目录中的准确公司名，例如 BABA、BABA_NYSE、9988.HK、Alibaba。',
  );
export class SymbolError extends Error {}
type Match = { symbol: string };
type Query = (
  lookup: 'ticker' | 'ric' | 'alias' | 'canonical',
  params: Record<string, string>,
) => Promise<Match[]>;
const unique = (rows: Match[], input: string) => {
  const codes = [...new Set(rows.map((row) => row.symbol))];
  if (codes.length > 1)
    throw new SymbolError(`“${input}”对应多个证券，请指定其中一个：${codes.join('、')}`);
  return codes[0];
};

export function symbolResolver(query: Query) {
  const cache = new Map<string, { expires: number; result: Promise<string> }>();
  async function lookup(input: string, news: boolean, date: string) {
    const ticker = input
      .replace(/^\$/, '')
      .replace(/^US[.:]/, '')
      .replace(/^HK[.:](\d+)$/, '$1.HK');
    const hk = /^(\d{1,5})(?:\.HK|_HK)$/.exec(ticker);
    const key = hk ? Number(hk[1]) + '.HK' : ticker;
    const canonical = key.includes('_');
    const us = async (raw: string, full = false) =>
      unique(await query(full ? 'canonical' : 'ticker', { key: raw, date }), input);
    const ric = async () => unique(await query('ric', { key, date }), input);
    if (!news && hk)
      throw new SymbolError(
        `“${input}”为港股，Massive 行情仅支持美股，请使用对应美股代码或仅查询 LSEG 新闻`,
      );
    if (canonical) {
      const exact = news ? await ric() : await us(key, true);
      if (exact) return exact;
    } else {
      if (key.includes('.') && !key.endsWith('.US')) {
        const resolved = await ric();
        if (resolved) {
          if (news || (await us(resolved, true))) return resolved;
          throw new SymbolError(`“${input}”对应 ${resolved}，不在该日期的美股行情范围内`);
        }
      }
      if (!hk && /^[A-Z0-9.-]{1,20}$/.test(key)) {
        const hit = await us(key.replace(/\.US$/, ''));
        if (hit) return hit;
      }
    }
    // Resolve the exact catalog identity only. No fuzzy prefix matching or exchange guessing.
    const alias = hk ? String(Number(hk[1])).padStart(5, '0') + '.HK' : key;
    const mapped = unique(await query('alias', { key: alias, date }), input);
    if (mapped && (news || (await us(mapped, true)))) return mapped;
    throw new SymbolError(
      `未在${news ? 'LSEG 新闻映射和证券目录' : 'Massive 美股行情'}中找到“${input}”${mapped ? '（' + mapped + '）' : ''}，请核对公司或上市市场`,
    );
  }
  return function resolve(
    symbol: string,
    news: boolean,
    date = new Date().toISOString().slice(0, 10),
  ) {
    const input = symbolInput.parse(symbol).toUpperCase();
    const key = JSON.stringify([input, news, date]);
    const existing = cache.get(key);
    if (existing && existing.expires > Date.now()) return existing.result;
    const result = lookup(input, news, date);
    if (cache.size >= 512) cache.delete(cache.keys().next().value!);
    cache.set(key, { result, expires: Date.now() + 300000 });
    result.catch(() => {
      if (cache.get(key)?.result === result) cache.delete(key);
    });
    return result;
  };
}

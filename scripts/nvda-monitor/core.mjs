import { createHash } from 'node:crypto';
export const hash = (value) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 24);
export function localTime(text, zone = 'America/New_York') {
  if (/(?:Z|[+-]\d{2}:?\d{2})$/.test(text)) return Date.parse(text);
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(text);
  if (!match) throw new Error('Invalid provider timestamp');
  const nums = match.slice(1).map(Number);
  const wall = Date.UTC(nums[0], nums[1] - 1, nums[2], nums[3], nums[4], nums[5] || 0);
  let utc = wall;
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  for (let i = 0; i < 3; i++) {
    const p = Object.fromEntries(fmt.formatToParts(new Date(utc)).map((p) => [p.type, p.value]));
    const displayed = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
    utc += wall - displayed;
  }
  return utc;
}
export function windowFor(date, zone) {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !Number.isFinite(Date.parse(date)) ||
    new Date(date).toISOString().slice(0, 10) !== date
  )
    throw new Error('Invalid MONITOR_DATE');
  const next = new Date(Date.parse(date) + 86400000).toISOString().slice(0, 10);
  return { start: localTime(date + ' 00:00:00', zone), end: localTime(next + ' 00:00:00', zone) };
}
function xmlText(value) {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]*>/g, '')
    .replace(/&#(x[\da-f]+|\d+);/gi, (_, n) =>
      String.fromCodePoint(n[0].toLowerCase() === 'x' ? parseInt(n.slice(1), 16) : +n),
    )
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .trim();
}
export function parseNews(xml) {
  if (!/<rss\b/i.test(xml) || !/<channel\b/i.test(xml) || !/<\/rss>/i.test(xml))
    throw new Error('Official newsroom response is not a complete RSS feed');
  return [...xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)].map((m) => {
    const field = (name) =>
      xmlText(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)<\\/${name}>`, 'i').exec(m[1])?.[1] ?? '');
    const title = field('title'),
      url = field('link'),
      publishedAt = Date.parse(field('pubDate'));
    if (!title || !/^https:\/\//.test(url) || !Number.isFinite(publishedAt))
      throw new Error('Official RSS item has missing title, URL or publication time');
    return {
      title,
      url,
      publishedAt: new Date(publishedAt).toISOString(),
      description: field('description').slice(0, 1600),
    };
  });
}
export function normalizeBars(rows, now, zone = 'America/New_York') {
  if (!Array.isArray(rows)) throw new Error('Minute-bar response is not an array');
  const byTime = new Map();
  for (const r of rows) {
    const at = localTime(String(r.date), zone);
    for (const k of ['open', 'high', 'low', 'close', 'volume'])
      if (typeof r[k] !== 'number' || !Number.isFinite(r[k]) || r[k] < 0)
        throw new Error('Invalid OHLCV data');
    if (r.close <= 0 || r.open <= 0) throw new Error('Invalid minute price');
    if (at + 60000 > now) continue;
    byTime.set(at, {
      at,
      ...Object.fromEntries(['open', 'high', 'low', 'close', 'volume'].map((k) => [k, r[k]])),
    });
  }
  return [...byTime.values()].sort((a, b) => a.at - b.at);
}
function tradingSession(at) {
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(at));
  const v = Object.fromEntries(p.map((p) => [p.type, p.value]));
  const t = v.hour + ':' + v.minute;
  return (
    `${v.year}-${v.month}-${v.day}:` +
    (t < '04:00'
      ? 'overnight'
      : t < '09:30'
        ? 'premarket'
        : t < '16:00'
          ? 'regular'
          : t < '20:00'
            ? 'postmarket'
            : 'overnight')
  );
}
export function anomalyEvents(
  bars,
  { start, end, onePct = 1, fivePct = 2, volumeRatio = 3, volumeFloor = 100000 },
) {
  const events = [];
  for (let i = 1; i < bars.length; i++) {
    const b = bars[i],
      prev = bars[i - 1];
    if (b.at < start || b.at >= end || b.at - prev.at !== 60000) continue;
    const one = (b.close / prev.close - 1) * 100;
    const five =
      i >= 5 && b.at - bars[i - 5].at === 300000 ? (b.close / bars[i - 5].close - 1) * 100 : null;
    const past = bars.slice(Math.max(0, i - 20), i);
    const complete =
      past.length === 20 &&
      b.at - past[0].at === 1200000 &&
      tradingSession(past[0].at) === tradingSession(b.at);
    const avg = complete ? past.reduce((n, b) => n + b.volume, 0) / 20 : null;
    const ratio = avg > 0 ? b.volume / avg : null;
    const triggers = [];
    if (Math.abs(one) >= onePct) triggers.push('one_minute_price');
    if (five !== null && Math.abs(five) >= fivePct) triggers.push('five_minute_price');
    if (ratio !== null && ratio >= volumeRatio && b.volume >= volumeFloor)
      triggers.push('volume_spike');
    if (triggers.length)
      events.push({
        id: 'market-' + new Date(b.at).toISOString(),
        type: 'market_anomaly',
        eventAt: new Date(b.at).toISOString(),
        symbol: 'NVDA',
        triggers,
        metrics: {
          close: b.close,
          oneMinutePct: one,
          fiveMinutePct: five,
          volume: b.volume,
          previous20MinuteMeanVolume: avg,
          volumeRatio: ratio,
        },
        rule: { onePct, fivePct, volumeRatio, volumeFloor },
        note: 'Threshold observation; no causal link to filings or statements is inferred.',
      });
  }
  return events;
}
export function filingEvents(filings, { start, end, now, targetPeriod }) {
  return filings
    .filter((f) => {
      const time = Date.parse(f.filedAt);
      if (!Number.isFinite(time)) throw new Error('SEC filing has invalid filedAt');
      return time >= start && time < end && time <= now;
    })
    .map((f) => {
      if (!f.accessionNo) throw new Error('SEC filing missing accession');
      const period = f.periodOfReport ?? f.reportDate ?? null;
      return {
        id: 'sec-' + f.accessionNo,
        type: 'sec_filing',
        eventAt: f.filedAt,
        form: f.formType,
        accession: f.accessionNo,
        url: f.linkToFilingDetails ?? f.linkToHtml ?? null,
        reportedPeriod: period,
        targetPeriod,
        periodVerified: period === targetPeriod,
        classification: /^10-Q(?:\/A)?$/.test(f.formType)
          ? period === targetPeriod
            ? 'target_quarter_report_filed'
            : 'quarterly_filing_period_unverified'
          : /^NT/.test(f.formType)
            ? 'extension_notice'
            : 'company_current_report',
        note: 'A new filing is evidence of publication; 8-K does not by itself prove the delayed 10-Q was filed.',
      };
    });
}
export async function deliver(
  url,
  payload,
  {
    headers = {},
    secret = /** @type {string | undefined} */ (undefined),
    fetchImpl = fetch,
    timeoutMs = 15000,
  } = {},
) {
  const { createHmac } = await import('node:crypto');
  const body = JSON.stringify(payload),
    timestamp = String(Math.floor(Date.now() / 1000));
  const target = new URL(url);
  if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password)
    throw new Error('Webhook must be an HTTP(S) URL without embedded credentials');
  let r;
  try {
    r = await fetchImpl(target, {
      method: 'POST',
      redirect: 'error',
      headers: {
        ...headers,
        'Content-Type': 'application/json',
        'Idempotency-Key': payload.deliveryId,
        'X-Kitchen-Timestamp': timestamp,
        ...(secret
          ? {
              'X-Kitchen-Signature':
                'sha256=' +
                createHmac('sha256', secret)
                  .update(timestamp + '.' + body)
                  .digest('hex'),
            }
          : {}),
      },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new Error('Webhook connection failed or timed out');
  }
  await r.body?.cancel();
  if (!r.ok) throw new Error('Webhook returned HTTP ' + r.status);
  return r.status;
}

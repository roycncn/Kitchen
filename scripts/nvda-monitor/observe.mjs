import { parseNews, normalizeBars, anomalyEvents, filingEvents, hash } from './core.mjs';
export async function observe({
  client,
  stop,
  bounds,
  date,
  zone,
  targetPeriod,
  thresholds,
  enabled = [0, 1, 2],
}) {
  async function rss() {
    const r = await fetch('https://nvidianews.nvidia.com/releases.xml', {
      signal: AbortSignal.timeout(15000),
      headers: { Accept: 'application/rss+xml,application/xml' },
    });
    if (!r.ok) {
      await r.body?.cancel();
      throw new Error('Official newsroom HTTP ' + r.status);
    }
    let bytes = 0;
    const chunks = [];
    for await (const chunk of r.body) {
      bytes += chunk.length;
      if (bytes > 2 * 1024 * 1024) throw new Error('RSS exceeds read bound');
      chunks.push(chunk);
    }
    return parseNews(Buffer.concat(chunks).toString('utf8'));
  }
  async function filings() {
    const all = [];
    const query = `cik:1045810 AND formType:("10-Q" OR "10-Q/A" OR "NT 10-Q" OR "8-K" OR "8-K/A") AND filedAt:[${new Date(bounds.start).toISOString()} TO ${new Date(bounds.end - 1).toISOString()}]`;
    for (let from = 0; from < 500; from += 50) {
      const r = await client.request(
        'sec-query-api',
        { query, from: String(from), size: '50', sort: [{ filedAt: { order: 'asc' } }] },
        { signal: stop.signal },
      );
      if (!Array.isArray(r.data?.filings)) throw new Error('Invalid SEC query response');
      all.push(...r.data.filings);
      if (r.data.filings.length < 50) return all;
    }
    throw new Error(
      'SEC query exceeds 500 filing bound; narrow query before asserting completeness',
    );
  }

  const now = Date.now(),
    observedAt = new Date(now).toISOString();
  const requests = await Promise.allSettled([
    enabled.includes(0) ? rss() : null,
    enabled.includes(1) ? filings() : null,
    enabled.includes(2)
      ? client.request(
          'fmp-historical-chart-1min',
          {
            symbol: 'NVDA',
            from: new Date(bounds.start - 86400000).toISOString().slice(0, 10),
            to: new Date(bounds.end).toISOString().slice(0, 10),
            allSessions: true,
          },
          { signal: stop.signal },
        )
      : null,
  ]);
  const statuses = {},
    events = [];
  let market = null,
    savedBars = [];
  for (let i = 0; i < requests.length; i++) {
    if (!enabled.includes(i)) continue;
    const source = ['nvidia-newsroom', 'sec-api', 'fmp-minute-bars'][i];
    try {
      const r = requests[i];
      if (r.status === 'rejected') throw r.reason;
      const value = r.value;
      let count = 0;
      if (i === 0) {
        const news = value.filter((n) => {
          const at = Date.parse(n.publishedAt);
          return at >= bounds.start && at < bounds.end && at <= now;
        });
        events.push(
          ...news.map((n) => ({
            id: 'news-' + hash(n.url),
            type: 'official_announcement',
            eventAt: n.publishedAt,
            title: n.title,
            url: n.url,
            filingRelated: /10-Q|filing|quarterly report|delay|extension|financial statement/i.test(
              n.title + ' ' + n.description,
            ),
            description: n.description,
          })),
        );
        count = news.length;
      }
      if (i === 1) {
        const found = filingEvents(value, { ...bounds, now, targetPeriod });
        events.push(...found);
        count = found.length;
      }
      if (i === 2) {
        const bars = normalizeBars(
          value.data,
          now,
          process.env.FMP_BAR_TIMEZONE ?? 'America/New_York',
        );
        savedBars = bars;
        const relevant = bars.filter((b) => b.at >= bounds.start && b.at < bounds.end);
        events.push(...anomalyEvents(bars, { ...bounds, ...thresholds }));
        count = relevant.length;
        const last = relevant.at(-1);
        market = {
          lastCompletedBar: last ? { ...last, at: new Date(last.at).toISOString() } : null,
          lagSeconds: last ? Math.round((now - last.at - 60000) / 1000) : null,
          providerTimezone: process.env.FMP_BAR_TIMEZONE ?? 'America/New_York',
          note: 'Completed bars only; data may be delayed. Market moves are not attributed to announcements.',
        };
        if (!last) throw new Error('No completed minute bars available in target day');
        const et = new Intl.DateTimeFormat('en-US', {
          timeZone: 'America/New_York',
          hour: '2-digit',
          minute: '2-digit',
          hourCycle: 'h23',
        }).format(new Date(now));
        if (
          now >= bounds.start &&
          now < bounds.end &&
          et >= '09:35' &&
          et <= '16:05' &&
          market.lagSeconds > 300
        )
          throw new Error('Minute data is more than 5 minutes old during regular trading hours');
      }
      statuses[source] = { status: 'ok', count, observedAt };
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Source failed';
      statuses[source] = { status: 'error', message, observedAt };
      events.push({
        id: `health-${source}-${Math.floor(now / 3600000)}`,
        type: 'source_error',
        eventAt: observedAt,
        source,
        message,
      });
    }
  }
  const phase =
    now >= bounds.end ? 'day_complete' : now < bounds.start ? 'before_window' : 'monitoring';
  const report = {
    schemaVersion: 1,
    symbol: 'NVDA',
    monitorDate: date,
    timeZone: zone,
    window: {
      start: new Date(bounds.start).toISOString(),
      endExclusive: new Date(bounds.end).toISOString(),
    },
    phase,
    observedAt,
    thresholds,
    sources: statuses,
    market,
    coverage:
      'Official NVIDIA newsroom RSS and SEC 10-Q/10-Q-A/NT10-Q/8-K/8-K-A only. Investor-relations site is not covered. No new item is not proof that no statement exists.',
    events,
  };
  return { report, bars: savedBars };
}

import { useEffect, useState } from 'react';
import './local.css';
type Row = {
  timeMs: number;
  title?: string;
  language?: string;
  source?: string;
  snippet?: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  session?: string;
};
type Data = { symbol?: string; rows: Row[]; error?: string };
const clock = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
function Feed({ url, news = false }: { url: string; news?: boolean }) {
  const [data, set] = useState<Data>();
  useEffect(() => {
    const controller = new AbortController();
    fetch(url, { signal: controller.signal })
      .then((r) => r.json())
      .then(set)
      .catch(() => {
        if (!controller.signal.aborted) set({ rows: [], error: '请求失败' });
      });
    return () => controller.abort();
  }, [url]);
  const rows = data?.rows ?? [];
  return (
    <section>
      <h2>
        {news ? 'LSEG 新闻' : 'Massive 美股行情'} <small>{data?.symbol}</small>
      </h2>
      {!rows.length ? (
        <p>{data ? data.error || '所选时段暂无记录' : '正在读取…'}</p>
      ) : news ? (
        rows.map((r, i) => (
          <article key={i}>
            <small>
              {clock.format(r.timeMs)} · {r.source} · {r.language}
            </small>
            <div>{r.title}</div>
            {r.snippet && <p>{r.snippet}</p>}
          </article>
        ))
      ) : (
        <table>
          <thead>
            <tr>
              {['美东时间', '开', '高', '低', '收', '成交量'].map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.timeMs}>
                <td>
                  {clock.format(r.timeMs)} {r.session}
                </td>
                {[r.open, r.high, r.low, r.close, r.volume].map((v, i) => (
                  <td key={i}>{v?.toLocaleString('en-US', { maximumFractionDigits: 4 })}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
export default function Local() {
  const [q, update] = useState({ symbol: 'NVDA', date: '', interval: '1m', lang: 'en', id: 0 });
  const params = new URLSearchParams({ symbol: q.symbol, ...(q.date ? { date: q.date } : {}) });
  return (
    <main className="local">
      <header>
        <a href="/">Kitchen</a> / 本地数据
      </header>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          update({
            symbol: String(f.get('symbol')).trim().toUpperCase(),
            date: String(f.get('date')),
            interval: String(f.get('interval')),
            lang: String(f.get('lang')),
            id: q.id + 1,
          });
        }}
      >
        <label>
          美股代码
          <input name="symbol" required defaultValue="NVDA" />
        </label>
        <label>
          美东日期 · 留空看最近记录
          <input name="date" type="date" />
        </label>
        <label>
          行情
          <select name="interval">
            <option value="1m">分钟线</option>
            <option value="1d">日线</option>
          </select>
        </label>
        <label>
          新闻语言
          <select name="lang">
            <option value="en">英语</option>
            <option value="">全部</option>
            <option value="zh">中文</option>
          </select>
        </label>
        <button>查询 / 刷新</button>
      </form>
      <p>按美东时间倒序显示。新闻按证券关联筛选，时间为版本创建时间。行情时间为 K 线结束时间。</p>
      <div className="feeds" key={q.id}>
        <Feed news url={'/api/local/news?' + params + (q.lang ? '&lang=' + q.lang : '')} />
        <Feed
          url={
            '/api/local/bars?' + params + '&interval=' + q.interval + (q.date ? '&limit=1500' : '')
          }
        />
      </div>
    </main>
  );
}

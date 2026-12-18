/// <reference types="vite/client" />
import { Logout } from './Logout.js';
import { ModelKey, modelHeaders } from './ModelKey.js';
import { useEffect, useRef, useState } from 'react';
import './focus.css';
import './workbench.css';
const sources = ['NVIDIA 新闻室', 'SEC 申报', 'FMP 分钟行情'];
const keys = ['nvidia-newsroom', 'sec-api', 'fmp-minute-bars'];
const initial = {
  date: '2026-12-09',
  zone: 'America/New_York',
  targetPeriod: '2026-10-25',
  enabled: [0, 1, 2],
  thresholds: { onePct: 1, fivePct: 2, volumeRatio: 3, volumeFloor: 100000 },
};
type Settings = typeof initial;
type Event = {
  id: string;
  type: string;
  eventAt: string;
  url?: string;
  title?: string;
  form?: string;
  message?: string;
  periodVerified?: boolean;
  classification?: string;
  reportedPeriod?: string;
  metrics?: {
    oneMinutePct: number;
    fiveMinutePct: number | null;
    volumeRatio: number | null;
    volume: number;
    close: number;
  };
  triggers?: string[];
};
type Observation = {
  id: string;
  parent?: string;
  delivery?: string;
  settings: Settings;
  bars: [number, number][];
  report: {
    observedAt: string;
    events: Event[];
    sources: Record<string, { count: number; status: string; message?: string }>;
  };
};
type History = { id: string; date: string; at: string; parent?: string };
type Draft = { name: string; settings: Settings; origin: string; exception: string };
type Reply = {
  answer: string;
  suggestions: string[];
  thresholds: Settings['thresholds'] | null;
  date: string | null;
  zone: string | null;
  targetPeriod: string | null;
};
async function api<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(
    '/api/workbench/' + path,
    body
      ? {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(path === 'ask' ? modelHeaders() : {}),
          },
          body: JSON.stringify(body),
        }
      : undefined,
  );
  const data = await r.json();
  if (!r.ok) throw Error(data.error || '请求失败');
  return data;
}
const num = (n: number | null | undefined) => (n == null ? '缺数据' : n.toFixed(2));
function title(e: Event) {
  return (
    e.title ??
    e.form ??
    e.message ??
    (e.metrics
      ? 'NVDA · ' +
        e.metrics.close.toFixed(2) +
        ' 美元 · 1 分钟 ' +
        num(e.metrics.oneMinutePct) +
        '%'
      : '观察记录')
  );
}
function verdict(e: Event) {
  if (e.metrics) return '触发规则';
  if (e.message) return '来源异常';
  switch (e.classification) {
    case 'user_flagged_lead':
      return '仅作线索';
    case 'extension_notice':
      return '延期通知';
    case 'company_current_report':
      return '不是目标 10-Q';
    case 'target_quarter_report_filed':
      return '目标季报';
    case 'quarterly_filing_period_unverified':
      return '期间不匹配或缺失';
    default:
      return '官方新闻室';
  }
}
const movements = (o: Observation) => o.report.events.filter((e) => e.metrics);
const labels = {
  onePct: '1 分钟绝对涨跌幅 ≥ %',
  fivePct: '5 分钟绝对涨跌幅 ≥ %',
  volumeRatio: '20 分钟均量倍数 ≥',
  volumeFloor: '放量最低股数',
};
function Chart({ data, select }: { data: Observation; select: (e: Event) => void }) {
  const values = data.bars.map((b) => b[1]),
    min = Math.min(...values),
    max = Math.max(...values),
    start = data.bars[0]![0],
    end = data.bars.at(-1)![0];
  const x = (t: number) => 12 + (656 * (t - start)) / Math.max(1, end - start),
    y = (v: number) => 145 - (126 * (v - min)) / Math.max(0.001, max - min);
  return (
    <div className="chart">
      <b>NVDA · 分钟线</b>
      <span>
        {' '}
        {values.length} 根已完成 · {min.toFixed(2)} — {max.toFixed(2)} USD
      </span>
      <svg viewBox="0 0 680 162" role="img" aria-label="NVDA 收盘价与异动">
        <path
          d={data.bars
            .map(
              ([t, v], i) =>
                (i && t - data.bars[i - 1]![0] === 60000 ? 'L' : 'M') + x(t) + ' ' + y(v),
            )
            .join(' ')}
          fill="none"
          stroke="#356b50"
          strokeWidth="1.6"
        />
        {movements(data).map((e) => (
          <circle
            key={e.id}
            cx={x(Date.parse(e.eventAt))}
            cy={y(e.metrics!.close)}
            r="5"
            fill="#b97414"
            onClick={() => select(e)}
          >
            <title>{title(e)}</title>
          </circle>
        ))}
      </svg>
      <small>
        {new Date(start).toLocaleTimeString('zh-CN', { timeZone: data.settings.zone })} —{' '}
        {new Date(end).toLocaleTimeString('zh-CN', { timeZone: data.settings.zone })} · 橙点为异动 ·
        缺失时段不连线
      </small>
    </div>
  );
}
export default function Workbench() {
  const [settings, set] = useState(initial),
    [data, show] = useState<Observation>(),
    [trial, compare] = useState<Observation>(),
    [history, list] = useState<History[]>([]),
    [tab, view] = useState('结果'),
    [card, open] = useState('setup'),
    [sel, choose] = useState(''),
    [text, write] = useState(''),
    [busy, wait] = useState(''),
    [error, fail] = useState(''),
    [configured, config] = useState(false),
    [messages, chat] = useState<string[]>([]),
    [suggestions, suggest] = useState<number[]>([]),
    [watch, monitor] = useState(false),
    [zoom, scale] = useState(1),
    [drafts, save] = useState<Draft[]>(() =>
      JSON.parse(localStorage.getItem('kitchen.recipes') || '[]'),
    ),
    [exception, note] = useState(''),
    [mobile, pane] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  const refresh = () => api<History[]>('history').then(list);
  useEffect(() => {
    void refresh().catch((e) => fail(e.message));
    void api<{ configured: boolean }>('delivery')
      .then((v) => config(v.configured))
      .catch((e) => fail(e.message));
  }, []);
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'nearest' });
  }, [card, messages.length, sel, error]);
  const act = async (label: string, fn: () => Promise<void>) => {
    if (busy) return;
    wait(label);
    fail('');
    try {
      await fn();
    } catch (e) {
      fail(String((e as Error).message));
      monitor(false);
    } finally {
      wait('');
    }
  };
  const panel = (k: string, id = '') => {
    if (['setup', 'rules', 'sources', 'history', 'recipe', 'correct', 'delivery'].includes(k))
      monitor(false);
    open(k);
    choose(id);
    pane(true);
    fail('');
  };
  const load = (o: Observation) => {
    show(o);
    set(o.settings);
    compare(undefined);
    choose('');
    view('结果');
    open('done');
    pane(false);
  };
  const read = () =>
    act('正在读取所选数据源', async () => {
      const o = await api<Observation>('observe', settings);
      load(o);
      chat((m) => [
        ...m,
        '已读取 ' + settings.date + ' 的记录。发现 ' + movements(o).length + ' 个行情异动分钟。',
      ]);
      await refresh();
    });
  useEffect(() => {
    if (!watch || busy) return;
    const id = setTimeout(read, 60000);
    return () => clearTimeout(id);
  }, [watch, busy, settings, data]);
  const toggle = (i: number) =>
    set({
      ...settings,
      enabled: settings.enabled.includes(i)
        ? settings.enabled.filter((n) => n !== i)
        : [...settings.enabled, i],
    });
  const timezone = data?.settings.zone ?? settings.zone;
  const fmt = (at: string) =>
    new Date(at).toLocaleTimeString('zh-CN', { hour12: false, timeZone: timezone });
  const events = [...(data?.report.events ?? [])].sort(
    (a, b) => Date.parse(a.eventAt) - Date.parse(b.eventAt),
  );
  const selected = events.find((e) => e.id === sel);
  const sourceRows = Object.entries(data?.report.sources ?? {});
  const bad = sourceRows.filter(([, v]) => v.status === 'error');
  const found = events.find((e) => e.classification === 'target_quarter_report_filed');
  const conclusion = !data
    ? '确认日期与来源，开始读取 NVIDIA 披露和分钟行情。'
    : found
      ? fmt(found.eventAt) + ' 已找到目标期间的 ' + found.form + '。'
      : data.report.sources['sec-api']?.status === 'ok'
        ? '所查时段内，尚未核实目标期间的 10-Q。'
        : '申报来源缺失或读取失败，无法判断是否补交。';
  const simulate = (demote?: string) =>
    act('用原数据试跑', async () => {
      if (!data) return;
      monitor(false);
      compare(
        await api<Observation>('trial', {
          id: data.id,
          thresholds: demote ? data.settings.thresholds : settings.thresholds,
          demote,
        }),
      );
      panel('compare');
      await refresh();
    });
  const corrections =
    trial?.report.events.filter(
      (e) =>
        e.classification === 'user_flagged_lead' &&
        events.find((old) => old.id === e.id)?.classification !== e.classification,
    ) ?? [];
  const notification = data?.parent
    ? '试跑 · 不发送'
    : (data?.delivery ?? (configured ? '待预览' : '未配置'));
  const focus = (e: Event) => panel('event', e.id);
  const query = (v: string) =>
    act('正在分析', async () => {
      if (!v.trim()) return;
      monitor(false);
      write('');
      chat((m) => [...m, '我 · ' + v]);
      const reply = await api<Reply>('ask', {
        id: data?.id,
        text: v,
        selected: selected?.id,
        settings,
      });
      chat((m) => [...m, reply.answer]);
      suggest(reply.suggestions.map((k) => ['newsroom', 'sec', 'fmp'].indexOf(k)));
      set({
        ...settings,
        date: reply.date ?? settings.date,
        zone: reply.zone ?? settings.zone,
        targetPeriod: reply.targetPeriod ?? settings.targetPeriod,
        thresholds: reply.thresholds ?? settings.thresholds,
      });
      if (
        selected &&
        !selected.metrics &&
        !selected.message &&
        /不是|误判|不算|线索|不对|错误|不应/.test(v)
      ) {
        panel('correct', selected.id);
        return;
      }
      panel(
        reply.thresholds && data
          ? 'rules'
          : reply.suggestions.length
            ? 'sources'
            : data
              ? 'done'
              : 'setup',
      );
    });
  const matching = text.match(/@([^@\s]*)$/);
  const matches = sources
    .map((name, i) => ({ name, i }))
    .filter((s) => s.name.toLowerCase().includes(matching?.[1]?.toLowerCase() ?? ''));
  const add = (i: number) => {
    if (!settings.enabled.includes(i)) toggle(i);
    write(text.replace(/@[^@\s]*$/, ''));
    panel('sources', keys[i]);
  };
  const next = trial
    ? '查看试跑差异'
    : bad.length
      ? '处理数据缺口'
      : !data
        ? '确认观察范围'
        : !data.parent && !data.delivery
          ? configured
            ? '预览首次通知'
            : '配置 webhook'
          : '';
  const rules = (
    <>
      {(Object.keys(labels) as (keyof typeof labels)[]).map((k) => (
        <label key={k}>
          {labels[k]}
          <input
            type="number"
            step="any"
            value={settings.thresholds[k]}
            onChange={(e) =>
              set({
                ...settings,
                thresholds: { ...settings.thresholds, [k]: Number(e.target.value) },
              })
            }
          />
        </label>
      ))}
      <small>任一价格规则命中，或量比和最低股数同时达标，即记录异动。</small>
    </>
  );
  const buttons = (
    <div className="actions">
      <button onClick={() => panel('setup')}>调整任务</button>
      <button onClick={() => panel('rules')}>调整规则</button>
      <button onClick={() => panel('recipe')}>整理为方法</button>
    </div>
  );
  return (
    <div className={'bench ' + (mobile ? 'talk' : '')}>
      <header>
        <strong>Kitchen</strong>
        {import.meta.env.VITE_LOCAL_DATA && <a href="?view=local">本地新闻与行情</a>}
        <span>真实数据 · NVIDIA</span>
        <div className="spacer" />
        <ModelKey />
        <Logout />
        <a href="?view=focus">四个演练场景</a>
        <a href="?view=studio">通用 SDK 工作台</a>
        <button onClick={() => panel('history')}>历史</button>
        <button
          onClick={() => {
            monitor(false);
            show(undefined);
            compare(undefined);
            chat([]);
            suggest([]);
            write('');
            note('');
            set(initial);
            panel('setup');
            view('结果');
          }}
          disabled={!!busy}
        >
          新任务
        </button>
      </header>
      <div className="mobile">
        <button onClick={() => pane(false)}>产物</button>
        <button onClick={() => pane(true)}>对话与操作</button>
      </div>
      <div className="split">
        <section className="product">
          <div className="heading">
            <h1>NVIDIA {(data?.settings.date ?? settings.date).slice(5)} 披露与行情监测</h1>
            <em>
              {busy ||
                (watch ? '定时观察中' : data ? (bad.length ? '部分缺失' : '已读取') : '未开始')}
            </em>
          </div>
          <nav>
            {['结果', '流程画布', '执行记录'].map((k) => (
              <button className={tab === k ? 'active' : ''} onClick={() => view(k)} key={k}>
                {k}
              </button>
            ))}
          </nav>
          <div className="output">
            {tab === '结果' ? (
              <>
                <h2>{conclusion}</h2>
                {data ? (
                  <>
                    <p>
                      {data.settings.date} · {timezone} · 读取于{' '}
                      {new Date(data.report.observedAt).toLocaleString('zh-CN')}（浏览器时间）
                    </p>
                    {sourceRows.map(([key, v]) => (
                      <button
                        key={key}
                        className={'line ' + (sel === key ? 'marked' : '')}
                        onClick={() => panel('sources', key)}
                      >
                        <small>来源</small>
                        <b>{sources[keys.indexOf(key)]}</b>
                        <em className={v.status === 'error' ? 'bad' : ''}>
                          {v.status === 'error' ? '无法判断' : v.count + ' 条'}
                        </em>
                      </button>
                    ))}
                    {!!data.bars.length && <Chart data={data} select={focus} />}
                    {events.map((e) => (
                      <button
                        key={e.id}
                        className={'line ' + (sel === e.id ? 'marked' : '')}
                        onClick={() => focus(e)}
                      >
                        <small>{fmt(e.eventAt)}</small>
                        <b>{title(e)}</b>
                        <em className={e.message ? 'bad' : ''}>{verdict(e)}</em>
                      </button>
                    ))}
                    <button className="line" onClick={() => panel('delivery')}>
                      <small>通知</small>
                      <b>Webhook</b>
                      <em>{notification}</em>
                    </button>
                    <p>新闻室 RSS 只覆盖当前可检索内容。行情与披露的时间接近不能证明因果关系。</p>
                  </>
                ) : (
                  <div className="intro">
                    <p>
                      {settings.date} · {settings.zone} · 目标季度结束日 {settings.targetPeriod}
                    </p>
                    {sources.map((n, i) => (
                      <button className="line" key={n} onClick={() => panel('sources', keys[i])}>
                        <small>0{i + 1}</small>
                        <b>
                          {n}
                          <small>
                            {
                              [
                                '核对公司原文，区分声明与第三方消息',
                                '匹配 10-Q 的报告期间，单独识别延期通知',
                                '按价格变化与成交量定位异动分钟',
                              ][i]
                            }
                          </small>
                        </b>
                        <em>{settings.enabled.includes(i) ? '待读取' : '未选用'}</em>
                      </button>
                    ))}
                    <div className="actions">
                      <button onClick={() => panel('history')}>打开历史观察</button>
                      <button onClick={() => panel('setup')}>确认范围 →</button>
                    </div>
                  </div>
                )}
              </>
            ) : tab === '执行记录' ? (
              <>
                {!data ? (
                  '还没有运行。'
                ) : (
                  <>
                    <p>
                      {data.parent ? '原数据试跑' : '读取观察'} · {data.report.observedAt}
                    </p>
                    {sourceRows.map(([k, v]) => (
                      <button className="line" key={k} onClick={() => panel('sources', k)}>
                        {data.parent ? '复用快照' : v.status === 'ok' ? '读取成功' : '读取失败'} ·{' '}
                        {k} · {v.message ?? v.count}
                      </button>
                    ))}
                    <p>异动判断 · {movements(data).length} 条</p>
                    <p>交付 · {notification}</p>
                  </>
                )}
              </>
            ) : (
              <>
                {data ? (
                  <>
                    <div className="actions">
                      <button onClick={() => scale(Math.max(0.5, zoom - 0.1))}>−</button>
                      <button onClick={() => scale(1)}>{Math.round(zoom * 100)}%</button>
                      <button onClick={() => scale(Math.min(2, zoom + 0.1))}>＋</button>
                    </div>
                    <div className="flow" style={{ zoom }}>
                      <div>
                        {sourceRows.map(([k, v]) => (
                          <button
                            key={k}
                            className={v.status === 'error' ? 'bad' : ''}
                            onClick={() => panel('sources', k)}
                          >
                            {sources[keys.indexOf(k)]}
                            <small>{v.status}</small>
                          </button>
                        ))}
                      </div>
                      <span>→</span>
                      <div>
                        {sourceRows.some(([k]) => k !== keys[2]) && (
                          <button onClick={() => panel('done')}>披露判断</button>
                        )}
                        {data.report.sources[keys[2]!] && (
                          <button onClick={() => panel('rules')}>异动规则</button>
                        )}
                      </div>
                      <span>→</span>
                      <button onClick={() => panel('delivery')}>
                        Webhook<small>{notification}</small>
                      </button>
                    </div>
                  </>
                ) : (
                  '读取后显示这次使用的来源与判断。'
                )}
              </>
            )}
          </div>
        </section>
        <aside>
          <div className="heading">
            <h1>对话</h1>
            <button onClick={() => panel('recipe')}>方法草稿 · {drafts.length}</button>
          </div>
          <div className="thread">
            {messages.map((m, i) => (
              <div key={i} className={m.startsWith('我 ·') ? 'mine' : 'reply'}>
                {m}
              </div>
            ))}
            <article>
              <fieldset disabled={!!busy}>
                {card === 'setup' && (
                  <>
                    <h3>确认观察范围</h3>
                    <p>读取指定日期的官方消息、申报和分钟行情。即使没有 webhook，也能先看结果。</p>
                    <label>
                      观察日期
                      <input
                        type="date"
                        value={settings.date}
                        onChange={(e) => set({ ...settings, date: e.target.value })}
                      />
                    </label>
                    <label>
                      目标季度结束日
                      <input
                        type="date"
                        value={settings.targetPeriod}
                        onChange={(e) => set({ ...settings, targetPeriod: e.target.value })}
                      />
                    </label>
                    <label>
                      当地时间
                      <select
                        value={settings.zone}
                        onChange={(e) => set({ ...settings, zone: e.target.value })}
                      >
                        <option value="America/New_York">纽约 · 交易所</option>
                        <option value="America/Los_Angeles">加州 · 公司总部</option>
                      </select>
                    </label>
                    <div className="actions">
                      <button
                        className="primary"
                        disabled={
                          !settings.enabled.length || !settings.date || !settings.targetPeriod
                        }
                        onClick={read}
                      >
                        开始读取
                      </button>
                      <button onClick={() => panel('rules')}>异动规则</button>
                    </div>
                  </>
                )}
                {card === 'sources' && (
                  <>
                    <h3>本次数据源</h3>
                    {sources.map((n, i) => (
                      <button
                        key={n}
                        className={'line ' + (sel === keys[i] ? 'marked' : '')}
                        onClick={() => toggle(i)}
                      >
                        {settings.enabled.includes(i) ? '✓ ' : '＋ '}
                        {n} {suggestions.includes(i) ? '· 建议' : ''}
                        <small>{data?.report.sources[keys[i]!]?.message}</small>
                      </button>
                    ))}
                    <p>变更从下一次读取生效。其他 FMP / SEC 接口可在通用 SDK 工作台绑定。</p>
                    <button
                      disabled={
                        !settings.enabled.length || !settings.date || !settings.targetPeriod
                      }
                      onClick={read}
                    >
                      重新读取
                    </button>{' '}
                    <button onClick={() => panel('setup')}>返回任务</button>
                  </>
                )}
                {card === 'done' && data && (
                  <>
                    <h3>{conclusion}</h3>
                    <p>
                      命中 {movements(data).length} 个异动分钟。
                      {bad.length ? '部分来源无法判断。' : ''}通知状态为「{notification}」。
                    </p>
                    {buttons}
                    <div className="actions">
                      <button onClick={read}>刷新观察</button>
                      <button onClick={() => monitor(!watch)}>
                        {watch ? '暂停定时读取' : '页面内每分钟读取'}
                      </button>
                    </div>
                  </>
                )}
                {card === 'event' && selected && (
                  <>
                    <h3>{title(selected)}</h3>
                    <p>{selected.eventAt}</p>
                    {selected.metrics ? (
                      <>
                        <p>
                          1 分钟 {num(selected.metrics.oneMinutePct)}% · 5 分钟{' '}
                          {num(selected.metrics.fiveMinutePct)}% · 量比{' '}
                          {num(selected.metrics.volumeRatio)} 倍 · {selected.metrics.volume} 股
                        </p>
                        <p>触发项 {selected.triggers?.join(' / ')}</p>
                        <pre>{JSON.stringify(data?.settings.thresholds, null, 2)}</pre>
                      </>
                    ) : (
                      <p>
                        {selected.reportedPeriod ?? '期间未核实'} ·{' '}
                        {selected.message ?? verdict(selected)}
                      </p>
                    )}
                    {selected.url && /^https:\/\//.test(selected.url) && (
                      <a href={selected.url} target="_blank" rel="noreferrer">
                        查看原始证据 ↗
                      </a>
                    )}
                    {!selected.metrics &&
                      !selected.message &&
                      selected.classification !== 'user_flagged_lead' && (
                        <div className="actions">
                          <button onClick={() => panel('correct', selected.id)}>
                            这条不能作为证明
                          </button>
                        </div>
                      )}
                    {buttons}
                  </>
                )}
                {card === 'correct' && selected && (
                  <>
                    <h3>修正这次的披露判断</h3>
                    <p>
                      {title(selected)} · {verdict(selected)} → 仅作线索
                    </p>
                    <p>保留原始证据，将这条记录移出确认依据。只影响这次试跑，不改通用方法。</p>
                    <button className="primary" onClick={() => simulate(selected.id)}>
                      用原数据试跑
                    </button>{' '}
                    <button onClick={() => focus(selected)}>返回</button>
                  </>
                )}
                {card === 'rules' && (
                  <>
                    <h3>异动规则</h3>
                    {rules}
                    <div className="actions">
                      {data && (
                        <button className="primary" onClick={() => simulate()}>
                          用原数据试跑
                        </button>
                      )}
                      <button onClick={() => panel('setup')}>返回任务</button>
                    </div>
                  </>
                )}
                {card === 'compare' && trial && data && (
                  <>
                    <h3>前后对比</h3>
                    <p>同一份观察快照 · 不重新读取，不发送通知</p>
                    <table className="kt">
                      <thead>
                        <tr>
                          <th>规则</th>
                          <th>原结果</th>
                          <th>试跑</th>
                        </tr>
                      </thead>
                      <tbody>
                        {corrections.map((e) => (
                          <tr key={e.id} className="changed">
                            <td>{title(e)}</td>
                            <td>{verdict(events.find((old) => old.id === e.id)!)}</td>
                            <td>仅作线索</td>
                          </tr>
                        ))}
                        <tr>
                          <td>目标季报</td>
                          <td>{found ? '已核实' : '未核实'}</td>
                          <td>
                            {trial.report.events.some(
                              (e) => e.classification === 'target_quarter_report_filed',
                            )
                              ? '已核实'
                              : '未核实'}
                          </td>
                        </tr>
                        {(Object.keys(labels) as (keyof typeof labels)[]).map((k) => (
                          <tr
                            key={k}
                            className={
                              data.settings.thresholds[k] === trial.settings.thresholds[k]
                                ? ''
                                : 'changed'
                            }
                          >
                            <td>{labels[k]}</td>
                            <td>{data.settings.thresholds[k]}</td>
                            <td>{trial.settings.thresholds[k]}</td>
                          </tr>
                        ))}
                        <tr>
                          <td>异动分钟</td>
                          <td>{movements(data).length}</td>
                          <td>{movements(trial).length}</td>
                        </tr>
                      </tbody>
                    </table>
                    <div className="actions">
                      <button className="primary" onClick={() => load(trial)}>
                        采用修正
                      </button>
                      <button onClick={() => load(data)}>保持原样</button>
                    </div>
                  </>
                )}
                {card === 'history' && (
                  <>
                    <h3>已保存的观察</h3>
                    {!history.length && <p>尚无历史记录</p>}
                    {history.map((h) => (
                      <button
                        key={h.id}
                        className="line"
                        onClick={() =>
                          act('打开观察', async () => {
                            monitor(false);
                            chat([]);
                            suggest([]);
                            load(await api<Observation>('history/' + h.id));
                          })
                        }
                      >
                        {h.date} · {h.parent ? '试跑' : '原始观察'}{' '}
                        <small>{new Date(h.at).toLocaleString()}</small>
                      </button>
                    ))}
                  </>
                )}
                {card === 'recipe' && (
                  <>
                    <h3>可复用方法 · NVIDIA 监测</h3>
                    <p>复用来源、时间口径和异动规则。仅保存在当前浏览器，尚未经过领域专家验证。</p>
                    <pre>{JSON.stringify(settings.thresholds, null, 2)}</pre>
                    <input
                      placeholder="补充反例或未解决问题"
                      value={exception}
                      onChange={(e) => note(e.target.value)}
                    />
                    <button
                      onClick={() => {
                        const all = [
                          {
                            settings,
                            name: '观察方法 ' + (drafts.length + 1),
                            origin: data?.report.observedAt ?? '手动配置',
                            exception,
                          },
                          ...drafts,
                        ];
                        localStorage.setItem('kitchen.recipes', JSON.stringify(all));
                        save(all);
                        note('');
                      }}
                    >
                      保存草稿
                    </button>
                    {drafts.map((d) => (
                      <button
                        key={d.name}
                        className="line"
                        onClick={() => {
                          set({
                            ...d.settings,
                            date: settings.date,
                            targetPeriod: settings.targetPeriod,
                          });
                          panel('setup');
                        }}
                      >
                        {d.name} · {d.exception || '复用规则'}
                        <small>{d.origin}</small>
                      </button>
                    ))}
                  </>
                )}
                {card === 'delivery' && (
                  <>
                    <h3>Webhook · {notification}</h3>
                    {!configured ? (
                      <p>请在服务端配置 WEBHOOK_URL 和可选签名密钥。读取、试跑均可独立进行。</p>
                    ) : data && !data.parent && !data.delivery ? (
                      <>
                        <p>仅向服务端绑定的目标发送以下报告。</p>
                        <pre>{JSON.stringify(data.report, null, 2)}</pre>
                        <button
                          className="primary"
                          onClick={() =>
                            act('发送中', async () => {
                              const r = await api<{ delivery: string }>('delivery', {
                                id: data.id,
                              });
                              show({ ...data, delivery: r.delivery });
                            })
                          }
                        >
                          确认发送
                        </button>
                      </>
                    ) : (
                      <p>试跑不发送。已发送或待核实的报告不会重复投递。</p>
                    )}
                  </>
                )}
              </fieldset>
            </article>
            {error && (
              <p role="alert" className="bad">
                {error}
              </p>
            )}
            {busy && <p role="status">{busy}…</p>}
            <div ref={bottom} />
          </div>
          <div className="compose">
            {next && (
              <div className="need">
                需要你 · {next}
                <button
                  onClick={() =>
                    panel(trial ? 'compare' : bad.length ? 'sources' : !data ? 'setup' : 'delivery')
                  }
                >
                  去处理
                </button>
              </div>
            )}
            <div className="actions">
              {settings.enabled.map((i) => (
                <button key={i} onClick={() => panel('sources', keys[i])}>
                  @{sources[i]}
                </button>
              ))}
              <button onClick={() => query('请根据当前任务推荐数据源')}>让 AI 找</button>
            </div>
            {matching &&
              matches.map((m) => (
                <button key={m.i} onClick={() => add(m.i)}>
                  {m.name}
                </button>
              ))}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (matching && matches.length) add(matches[0]!.i);
                else void query(text);
              }}
            >
              <input
                aria-label="对话"
                value={text}
                onChange={(e) => write(e.target.value)}
                placeholder="追问当前结果，或输入 @ 添加来源"
                onKeyDown={(e) => {
                  if (e.key === 'Escape') write(text.replace(/@[^@\s]*$/, ''));
                }}
              />
              <button className="primary" disabled={!!busy || !text.trim()}>
                发送
              </button>
            </form>
          </div>
        </aside>
      </div>
    </div>
  );
}

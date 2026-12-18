import { useEffect, useRef, useState } from 'react';
import type {
  EndpointDefinition,
  SourceInstance,
  SourceResult,
  ProviderId,
} from '@flow-kitchen/sources/catalog';
type Summary = Pick<
  EndpointDefinition,
  'id' | 'provider' | 'name' | 'category' | 'categories' | 'mode' | 'method' | 'url'
>;
async function request<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(
    '/api/sources' + path,
    body
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      : undefined,
  );
  const v = await r.json();
  if (!r.ok) throw new Error(v.error ?? 'Source request failed');
  return v;
}
export function SourceExplorer({ onBind }: { onBind: (source: SourceInstance) => void }) {
  const [catalog, setCatalog] = useState<{
    providers: { id: ProviderId; name: string; count: number; configured: boolean }[];
    endpoints: Summary[];
  }>();
  const [provider, setProvider] = useState<ProviderId>('fmp'),
    [query, setQuery] = useState(''),
    [mode, setMode] = useState(''),
    [category, setCategory] = useState('');
  const [detail, setDetail] = useState<EndpointDefinition>(),
    [parameters, setParameters] = useState('{}'),
    [name, setName] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState('');
  const [result, setResult] = useState<SourceResult>(),
    [events, setEvents] = useState<unknown[]>([]),
    [message, setMessage] = useState(''),
    [batch, setBatch] = useState('[]');
  const controller = useRef<AbortController | null>(null);
  const selection = useRef(0);
  useEffect(() => {
    request<typeof catalog>('/catalog')
      .then(setCatalog)
      .catch((e) => setError(e.message));
    return () => controller.current?.abort();
  }, []);
  const act = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy('');
    }
  };
  const choose = async (id: string) => {
    const version = ++selection.current;
    setError('');
    try {
      const d = await request<EndpointDefinition>('/catalog/' + encodeURIComponent(id));
      if (version !== selection.current) return;
      setDetail(d);
      setParameters(JSON.stringify(d.sample, null, 2));
      setName(d.name);
      setResult(undefined);
      setEvents([]);
      setMessage('');
    } catch (e) {
      setError(String(e));
    }
  };
  const read = async (params = JSON.parse(parameters)) => {
    if (!detail) return;
    setResult(await request<SourceResult>('/read', { endpoint: detail.id, parameters: params }));
  };
  const stream = async () => {
    if (!detail) return;
    controller.current = new AbortController();
    setEvents([]);
    setMessage('连接中…');
    const r = await fetch('/api/sources/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpoint: detail.id,
        parameters: JSON.parse(parameters),
        durationMs: 5000,
        maxMessages: 20,
      }),
      signal: controller.current.signal,
    });
    if (!r.ok) throw new Error((await r.json()).error);
    const reader = r.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let end;
        while ((end = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, end);
          buffer = buffer.slice(end + 1);
          if (!line) continue;
          const item = JSON.parse(line);
          if (item.type === 'event') setEvents((v) => [...v, item.event]);
          if (item.type === 'error') throw new Error(item.error);
          if (item.type === 'start') setMessage('观察 5 秒，最多 20 个事件');
          if (item.type === 'end') setMessage(item.message ?? `完成：${item.count} 个事件`);
        }
      }
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  };
  const visible =
    catalog?.endpoints.filter(
      (e) =>
        e.provider === provider &&
        (!mode || e.mode === mode) &&
        (!category || e.category === category) &&
        `${e.name} ${e.url} ${e.category}`.toLowerCase().includes(query.toLowerCase()),
    ) ?? [];
  const categories = [
    ...new Set(catalog?.endpoints.filter((e) => e.provider === provider).map((e) => e.category)),
  ].sort();
  return (
    <section className="source-explorer">
      <div className="section-heading">
        <div>
          <span className="mini-label">SOURCE LIBRARY</span>
          <h2>从数据服务，到具体的数据源。</h2>
        </div>
        <span className="subtle">Provider → 接口 → 参数 → Source</span>
      </div>
      <div className="provider-cards">
        {catalog?.providers.map((p) => (
          <button
            key={p.id}
            className={provider === p.id ? 'selected' : ''}
            onClick={() => {
              setProvider(p.id);
              setCategory('');
            }}
          >
            <strong>{p.name}</strong>
            <span>
              {p.count} 个接口 · {p.configured ? '服务端已配置' : '待配置密钥'}
            </span>
          </button>
        ))}
      </div>
      <div className="source-filters">
        <input
          aria-label="搜索 Source 接口"
          placeholder="搜索名称、路径、分类…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select aria-label="Source 传输模式" value={mode} onChange={(e) => setMode(e.target.value)}>
          <option value="">全部模式</option>
          {['request', 'batch', 'download', 'stream'].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
        <select
          aria-label="Source 分类"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        >
          <option value="">全部分类</option>
          {categories.map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
        <span>{visible.length} 项</span>
      </div>
      <div className="source-browser">
        <div className="endpoint-list">
          {visible.map((e) => (
            <button
              disabled={!!busy}
              key={e.id}
              className={detail?.id === e.id ? 'selected' : ''}
              onClick={() => void choose(e.id)}
            >
              <small>
                {e.mode.toUpperCase()} · {e.category}
              </small>
              <strong>{e.name}</strong>
              <code>{e.url.replace(/^https?:\/\/[^/]+/, '')}</code>
            </button>
          ))}
        </div>
        <div className="endpoint-detail">
          {detail ? (
            <>
              <span className="mini-label">
                {detail.provider} / {detail.mode}
              </span>
              <h3>{detail.name}</h3>
              <code className="endpoint-url">
                {detail.method} {detail.url}
              </code>
              <a href={detail.docs} target="_blank" rel="noreferrer">
                接口文档 ↗
              </a>
              <div className="parameter-table">
                {detail.parameters.map((p) => (
                  <div key={p.name}>
                    <code>
                      {p.name}
                      {p.required ? ' *' : ''}
                    </code>
                    <span>
                      {p.location} · {p.type}
                      {p.maximum !== undefined ? ` ≤ ${p.maximum}` : ''}
                    </span>
                  </div>
                ))}
              </div>
              <label className="field">
                参数 JSON
                <textarea
                  aria-label="Source 参数 JSON"
                  rows={9}
                  value={parameters}
                  onChange={(e) => {
                    setParameters(e.target.value);
                    setResult(undefined);
                  }}
                />
              </label>
              <p className="subtle">
                * 必填。
                {detail.additionalParameters
                  ? '可填写文档中的其他查询参数。'
                  : '支持上方声明的参数。'}
                密钥由服务端注入。
              </p>
              {detail.notes?.map((n, i) => (
                <p key={i} className="subtle">
                  {n}
                </p>
              ))}
              <div className="source-actions">
                <button
                  className="button secondary"
                  disabled={!!busy}
                  onClick={() => void act('read', detail.mode === 'stream' ? stream : () => read())}
                >
                  {busy === 'read'
                    ? '读取中…'
                    : detail.mode === 'stream'
                      ? '观察 5 秒事件流'
                      : detail.mode === 'download'
                        ? '预览下载（上限 2 MB）'
                        : '读取一页'}
                </button>
                {busy === 'read' && detail.mode === 'stream' && (
                  <button className="text-button" onClick={() => controller.current?.abort()}>
                    停止
                  </button>
                )}
                {result?.pagination?.next && (
                  <button
                    className="button secondary"
                    disabled={!!busy}
                    onClick={() =>
                      void act('read', async () => {
                        const p = result.pagination!.next!;
                        setParameters(JSON.stringify(p, null, 2));
                        await read(p);
                      })
                    }
                  >
                    下一页
                  </button>
                )}
              </div>
              <label className="field">
                具体 Source 名称
                <input
                  aria-label="Source 名称"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <button
                className="button primary"
                disabled={!!busy}
                onClick={() =>
                  void act('bind', async () => {
                    const source = await request<SourceInstance>('/instances', {
                      endpoint: detail.id,
                      parameters: JSON.parse(parameters),
                      name,
                      ...(detail.mode === 'stream'
                        ? { window: { durationMs: 5000, maxMessages: 20 } }
                        : {}),
                    });
                    onBind(source);
                    setMessage('已保存为具体 Source，可用于下方 Recipe / Dish。');
                  })
                }
              >
                绑定参数，加入编译上下文
              </button>
              {message && <p role="status">{message}</p>}
              {result && (
                <>
                  <p className="subtle">
                    观察时间 {result.observedAt}
                    {result.pagination?.capped ? ' · 达到供应商分页上限，请缩小查询范围' : ''}
                  </p>
                  <pre className="source-output">{JSON.stringify(result.data, null, 2)}</pre>
                </>
              )}
              {events.length > 0 && (
                <pre className="source-output">{JSON.stringify(events, null, 2)}</pre>
              )}
              <details>
                <summary>批量执行多个请求</summary>
                <p className="subtle">
                  填写请求数组，每项为 endpoint（接口 ID）和 parameters；最多 20 项，并发
                  2。与接口自身的 batch 模式相互独立。
                </p>
                <code>{detail.id}</code>
                <textarea
                  aria-label="批量 Source 请求"
                  rows={6}
                  value={batch}
                  onChange={(e) => setBatch(e.target.value)}
                />
                <button
                  disabled={!!busy}
                  className="button secondary"
                  onClick={() =>
                    void act('batch', async () => {
                      setEvents(
                        await request<unknown[]>('/batch', {
                          requests: JSON.parse(batch),
                          concurrency: 2,
                        }),
                      );
                    })
                  }
                >
                  执行批量
                </button>
              </details>
            </>
          ) : (
            <div className="result-empty">
              <h3>选择一个具体接口</h3>
              <p>查看参数、读取数据，或建立一个可复用的 Source。</p>
            </div>
          )}
        </div>
      </div>
      {error && (
        <div role="alert" className="error">
          {error}
        </div>
      )}
    </section>
  );
}

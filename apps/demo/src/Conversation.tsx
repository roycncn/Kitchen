import { NodeInspector } from './NodeInspector.js';
import { workflowSource } from '../shared/workflow.js';
import type { Call } from '../server/traffic.js';
import { useEffect, useRef, useState } from 'react';
import type { Dish, Run } from '@flow-kitchen/sdk';
import { KitchenCanvas } from '@flow-kitchen/react';
import '@flow-kitchen/react/style.css';

import { Logout } from './Logout.js';
import './conversation.css';

type LiveRun = Run & { calls?: Call[]; events?: unknown[]; state?: Record<string, unknown> };
const flowParam = new URLSearchParams(location.search).get('flow');
function flowLink(id: string) {
  return location.origin + '/?flow=' + encodeURIComponent(id);
}
for (const key of ['kitchen.recipes', 'kitchen.demo.recipe', 'kitchen.recent'])
  localStorage.removeItem(key);
const recentKey = 'kitchen.recent.20261218';
type Recent = { id: string; title: string };
function recentFlows(): Recent[] {
  try {
    return JSON.parse(localStorage.getItem(recentKey) ?? '[]');
  } catch {
    return [];
  }
}
type Debug = { durationMs: number; attempts: number; at: string };
type Message = {
  workflowContext?: { version: number; nodes: number; edges: number; bytes: number };
  at?: string;
  calls?: Call[];
  debug?: Debug;
  role: 'user' | 'assistant';
  text: string;
  version?: number;
};
type Session = {
  messages: Message[];
  dish: Dish | null;
  plan: unknown;
  workflowId?: string;
  pending?: boolean;
  error?: string;
};
const clear: Session = { messages: [], dish: null, plan: null };
async function post<T>(path: string, data: unknown): Promise<T> {
  const r = await fetch('/api/dialog/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (r.status === 413) throw Error('对话已超过请求长度限制，请开启新对话。');
  const v = await r.json();
  if (!r.ok) throw Error(v.error || '请求失败');
  return v;
}
function outputSize(value: unknown) {
  if (value && typeof value === 'object' && 'rows' in value && Array.isArray(value.rows))
    return ' · ' + value.rows.length + ' 条';
  if (typeof value === 'string') return ' · ' + value.length + ' 字符';
  if (value == null) return '';
  return ' · ' + JSON.stringify(value).slice(0, 180);
}
function elapsed(start?: string, end?: string) {
  return start && end ? Date.parse(end) - Date.parse(start) + ' ms' : '';
}
async function runStream(dish: Dish, update: (run: Run) => void) {
  const r = await fetch('/api/dialog/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson' },
    body: JSON.stringify({ dish }),
  });
  if (!r.ok) throw Error((await r.json()).error);
  const stream = r.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  while (true) {
    const { value, done } = await stream.read();
    if (done) throw Error('执行连接中断');
    buffer += value;
    const lines = buffer.split('\n');
    buffer = lines.pop()!;
    for (const line of lines) {
      const event = JSON.parse(line);
      if (event.error) throw Error(event.error);
      if (event.run) {
        update(event.run);
        return;
      }
      if (event.progress)
        update({
          ...event.progress,
          dish,
          dishId: dish.id,
          dishVersion: dish.version,
          connections: dish.bindings.connections,
          outputs: {},
          mode: 'live',
          asOf: event.progress.startedAt,
        });
    }
  }
}
function CallLog({ call, index }: { call: Call; index: number }) {
  return (
    <details>
      <summary className={call.error ? 'failed' : 'succeeded'}>
        #{index + 1} · {call.status ? 'HTTP ' + call.status : call.error} · {call.durationMs} ms ·{' '}
        {call.responseModel ?? call.model} · 输入 {call.inputTokens ?? '—'} / 输出{' '}
        {call.outputTokens ?? '—'} tokens
      </summary>
      <pre>{JSON.stringify(call, null, 2)}</pre>
    </details>
  );
}
function Traffic({
  messages,
  pending,
  calls,
}: {
  messages: Message[];
  pending?: boolean;
  calls?: Call[];
}) {
  const last = messages.flatMap((m) => m.calls ?? []).at(-1);
  return (
    <>
      <div>
        网关请求 ·{' '}
        {pending
          ? '等待模型响应'
          : (last?.error ?? (last?.status ? '最近 HTTP ' + last.status : '暂无连接记录'))}{' '}
        · {messages.length} 条消息
      </div>
      {calls?.length ? (
        <div>
          本次流程运行
          {calls.map((call, i) => (
            <CallLog key={i} call={call} index={i} />
          ))}
        </div>
      ) : null}
      {messages
        .map((m, i) => {
          if (m.role !== 'user') return null;
          const next = messages[i + 1];
          const reply = next?.role === 'assistant' ? next : null;
          const at = m.at ?? reply?.debug?.at;
          const timing = reply?.debug;
          return (
            <details key={i} open={i === messages.length - 1 || i === messages.length - 2}>
              <summary>
                消息 {i + 1} · {at ? new Date(at).toLocaleTimeString() : '历史'} ·{' '}
                {timing
                  ? timing.durationMs + ' ms · ' + timing.attempts + ' 次调用'
                  : pending && !next
                    ? '请求中'
                    : reply
                      ? '已回复'
                      : '未收到回复'}{' '}
                · {m.text.slice(0, 34)}
              </summary>
              <div className="payload">
                <b>user</b>　{m.text}
              </div>
              {m.workflowContext && (
                <div className="payload">
                  上下文 · workflow.ts v{m.workflowContext.version} · {m.workflowContext.bytes} B ·
                  流程图 {m.workflowContext.nodes} 个节点 / {m.workflowContext.edges} 条连线
                </div>
              )}
              {m.calls?.map((call, index) => (
                <CallLog key={index} call={call} index={index} />
              ))}
              {reply && (
                <div className="payload">
                  <b>assistant</b>　{reply.text}
                </div>
              )}
            </details>
          );
        })
        .reverse()}
    </>
  );
}
export default function Conversation() {
  const [session, set] = useState<Session>(clear),
    [text, write] = useState(''),
    [task, wait] = useState(flowParam ? '正在打开流程…' : ''),
    [connected, connect] = useState(false),
    [localError, fail] = useState(''),
    [lastRun, result] = useState<LiveRun | null>(null),
    [status, info] = useState<{
      model?: string;
      decisionModel?: string | null;
      local: boolean;
      sources?: string[];
      gateway?: string;
    }>(),
    [recent, remember] = useState(recentFlows),
    [selected, select] = useState<string | null>(null),
    [wide, expand] = useState(false),
    [traffic, showTraffic] = useState(false),
    [shared, share] = useState(false),
    [copied, copy] = useState(false);
  const { messages, dish, plan, workflowId } = session;
  const input = useRef<HTMLTextAreaElement>(null),
    log = useRef<HTMLDivElement>(null);

  const hasJev = dish?.nodes.some((n) => n.capability === 'jev');
  const external = dish?.nodes.some((n) => n.kind === 'llm');
  const busy = task || (session.pending ? '正在理解需求…' : '');
  const error = localError || session.error;
  const version = dish?.version;
  const inspected = dish?.nodes.find((n) => n.id === selected);
  useEffect(() => {
    const close = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (wide) expand(false);
        else select(null);
      }
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [wide]);
  const run = lastRun?.dishVersion === version ? lastRun : null;
  useEffect(() => {
    result(null);
    select(null);
    copy(false);
  }, [version]);
  function applySnapshot(value: Session) {
    set((old) => {
      if (old.workflowId && old.workflowId !== value.workflowId) return old;
      if (old.messages.length > value.messages.length) return old;
      if (old.messages.length === value.messages.length && old.pending === false && value.pending)
        return old;
      return value;
    });
  }
  async function loadFlow(id: string) {
    const r = await fetch('/api/dialog/workflow/' + encodeURIComponent(id));
    const value = await r.json();
    if (!r.ok) throw Error(value.error || '打开流程失败');
    applySnapshot(value);
  }
  useEffect(() => {
    if (!workflowId) return;
    const stream = new EventSource(
      '/api/dialog/workflow/' + encodeURIComponent(workflowId) + '/events',
    );
    let retry: number | undefined;
    stream.onmessage = (event) => {
      clearInterval(retry);
      retry = undefined;
      connect(true);
      applySnapshot(JSON.parse(event.data));
    };
    stream.onerror = () => {
      connect(false);
      if (retry === undefined)
        retry = window.setInterval(() => void loadFlow(workflowId).catch(() => {}), 3000);
    };
    const resume = () => {
      if (!document.hidden) void loadFlow(workflowId).catch(() => {});
    };
    document.addEventListener('visibilitychange', resume);
    return () => {
      document.removeEventListener('visibilitychange', resume);
      clearInterval(retry);
      stream.close();
    };
  }, [workflowId]);
  useEffect(() => {
    if (flowParam) {
      void loadFlow(flowParam)
        .catch((e) => fail(String(e)))
        .finally(() => wait(''));
    }
    const restorePage = (e: PageTransitionEvent) => {
      if (e.persisted) location.reload();
    };
    window.addEventListener('pageshow', restorePage);
    fetch('/api/dialog/status')
      .then((r) => r.json())
      .then(info)
      .catch(() => fail('无法连接服务'));
    return () => window.removeEventListener('pageshow', restorePage);
  }, []);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [messages, busy, error]);
  useEffect(() => {
    if (!workflowId || !messages.length) return;
    const title = dish?.title ?? messages[0]!.text.slice(0, 48);
    const list = [
      { id: workflowId, title },
      ...recentFlows().filter((x) => x.id !== workflowId),
    ].slice(0, 50);
    remember(list);
    try {
      localStorage.setItem(recentKey, JSON.stringify(list));
    } catch {}
  }, [workflowId, dish?.title, messages.length]);
  async function send() {
    const value = text.trim();
    if (!value || busy) return;
    wait('正在保存…');
    fail('');
    write('');
    let accepted = false;
    try {
      const reply = await post<{ workflowId: string }>('chat', {
        text: value,
        workflowId,
        offset: messages.length,
      });
      accepted = true;
      if (!workflowId) history.replaceState(null, '', flowLink(reply.workflowId));

      await loadFlow(reply.workflowId);
    } catch (e) {
      if (!accepted) {
        write((draft) => (draft ? value + '\n' + draft : value));
        if (workflowId) await loadFlow(workflowId).catch(() => {});
      }
      fail(String(e));
    } finally {
      wait('');
      input.current?.focus();
    }
  }
  async function serve() {
    if (!dish || busy) return;
    wait('正在运行流程…');
    fail('');
    result(null);
    try {
      await runStream(dish, result);
    } catch (e) {
      fail(String(e));
    } finally {
      wait('');
    }
  }
  return (
    <main className="conversation">
      <section className={wide ? 'artifact wide' : 'artifact'}>
        <div className="bar">
          <strong>Kitchen</strong>
          <span>流程图</span>
          <small>
            {dish
              ? 'v' +
                dish.version +
                ' · ' +
                dish.nodes.length +
                ' 节点 · ' +
                dish.nodes.reduce((a, n) => a + n.dependsOn.length, 0) +
                ' 依赖'
              : '等待需求'}
          </small>
          {dish && (
            <button aria-pressed={wide} onClick={() => expand(!wide)}>
              {wide ? '收起画布' : '展开画布'}
            </button>
          )}
          <button className="accent" disabled={!dish || !!busy} onClick={serve}>
            {external ? '运行并调用模型' : '▷ 运行'}
          </button>
        </div>
        {external && (
          <small className="notice">
            {' '}
            {hasJev
              ? '运行时会将决策问题与所选证据发送给 TypeSafe Jev。'
              : '运行时将把分析节点的上游数据发往模型。'}
          </small>
        )}
        <div className="graph">
          {dish ? (
            <KitchenCanvas
              selectedId={selected}
              onSelectNode={select}
              compact={dish.nodes.length > 2}
              dish={dish}
              run={run}
              busy={!!busy}
            />
          ) : (
            <div className="empty">在右侧描述任务，流程图会显示在这里。</div>
          )}
        </div>
        {dish && inspected ? (
          <NodeInspector
            key={inspected.id}
            dish={dish}
            run={run}
            node={inspected}
            select={select}
          />
        ) : (
          <>
            <div className="bar">
              <b>workflow.ts</b>
              <small>TypeScript · @flow-kitchen/sdk</small>
              <button
                disabled={!dish}
                onClick={async () => {
                  if (dish)
                    try {
                      await navigator.clipboard.writeText(workflowSource(dish));
                      copy(true);
                    } catch {
                      fail('复制失败，请手动选择代码');
                    }
                }}
              >
                {copied ? '已复制' : '复制代码'}
              </button>
            </div>
            <pre className="code" key={dish?.id + ':' + dish?.version}>
              {dish ? workflowSource(dish) : '// 等待生成 SDK 代码'}
            </pre>
          </>
        )}
        <div className="trace" aria-label="调试信息">
          <div className="bar">
            <b>DEBUG</b>
            <button aria-pressed={!traffic} onClick={() => showTraffic(false)}>
              执行
            </button>
            <button aria-pressed={traffic} onClick={() => showTraffic(true)}>
              LLM 通信
            </button>
            {!traffic && (
              <>
                <span>{run?.status ?? (dish ? '校验通过' : '就绪')}</span>
                <small>{elapsed(run?.startedAt, run?.finishedAt)}</small>
              </>
            )}
          </div>
          {traffic ? (
            <div className="logs" key="traffic">
              <div>
                {status?.decisionModel && <div>决策模型 · TypeSafe / {status.decisionModel}</div>}
                {status?.gateway ?? '默认网关'} · {status?.model ?? '模型未配置'} · 对话同步{' '}
                {workflowId ? (connected ? '已连接' : '重连中') : '待创建'}
              </div>
              <Traffic messages={messages} pending={session.pending} calls={run?.calls} />
              {error && <div role="alert">{error}</div>}
            </div>
          ) : (
            <div className="logs" key="execution">
              <div>
                {status?.model ?? '模型未连接'} ·{' '}
                {[...(status?.local ? ['LSEG / Massive'] : []), ...(status?.sources ?? [])].join(
                  ' · ',
                ) || '本地数据未配置'}
              </div>
              {!!run?.events?.length && (
                <div className="succeeded">触发 {JSON.stringify(run.events)}</div>
              )}
              {run?.state && Object.keys(run.state).length > 0 && (
                <div>状态 {JSON.stringify(run.state)}</div>
              )}
              {dish && (
                <details>
                  <summary>
                    {dish.compiledAt} · {dish.title} · v{dish.version}
                  </summary>
                  <div>{dish.explanation}</div>
                  <pre>{JSON.stringify(plan, null, 2)}</pre>
                </details>
              )}
              {run && (
                <div>
                  Run {run.id} · {run.startedAt}
                </div>
              )}
              {run?.steps.map((step) => (
                <details key={run.id + step.nodeId} open={step.status === 'failed'}>
                  <summary className={step.status}>
                    {step.nodeId} · {step.status} · {elapsed(step.startedAt, step.finishedAt)}{' '}
                    {outputSize(step.output)}
                    {step.error}
                  </summary>
                  <pre>{JSON.stringify({ output: step.output, ...step }, null, 2)}</pre>
                </details>
              ))}
              {error && <div role="alert">{error}</div>}
            </div>
          )}
        </div>
      </section>
      <aside>
        <div className="bar">
          <b>对话</b>
          {workflowId && (
            <span
              className={connected ? 'sync online' : 'sync'}
              title={connected ? '同一流程的消息与版本自动同步' : '正在连接，自动补齐消息'}
            >
              {connected ? '实时' : '重连中'}
            </span>
          )}
          <small>
            {status?.model?.split('/').pop() ?? (status ? '未配置模型' : '连接中…')}
            {status?.decisionModel ? ' · Jev' : ''}
          </small>
          <Logout />
          {recent.length > 0 && (
            <details className="recent">
              <summary>历史</summary>
              <nav>
                {recent.map((x) => (
                  <a key={x.id} href={flowLink(x.id)}>
                    {x.title}
                  </a>
                ))}
              </nav>
            </details>
          )}
          {workflowId && (
            <button
              title="复制包含完整对话和流程的链接，打开后可以继续编辑"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(flowLink(workflowId));
                  share(true);
                  setTimeout(() => share(false), 2000);
                } catch {
                  prompt('复制流程链接', flowLink(workflowId));
                }
              }}
            >
              {shared ? '已复制' : '分享'}
            </button>
          )}
          <button disabled={!!busy} onClick={() => location.assign('/')}>
            新对话
          </button>
        </div>
        <div className="thread" ref={log} role="log">
          {!messages.length && <p>直接说你想做什么，后续修改也在这里说。</p>}
          {messages.map((m, i) => (
            <article key={i} className={m.role}>
              {m.text}
              {m.debug && (
                <small>
                  {m.version ? '生成 v' + m.version : '回复'} · {m.debug.durationMs} ms ·{' '}
                  {m.debug.attempts} 次调用 · {new Date(m.debug.at).toLocaleTimeString()}
                </small>
              )}
            </article>
          ))}
          {busy && <p>{busy}</p>}
          {error && <p role="alert">{error}</p>}
        </div>
        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <textarea
            aria-label="对话"
            autoFocus
            ref={input}
            placeholder="输入需求，或继续修改当前流程…"
            value={text}
            maxLength={12000}
            onChange={(e) => write(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              }
            }}
          />
          <div>
            <small>Shift + Enter 换行</small>
            <button className="accent" disabled={!!busy || !text.trim()}>
              发送 ↑
            </button>
          </div>
        </form>
      </aside>
    </main>
  );
}

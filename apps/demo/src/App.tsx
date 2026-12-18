import { Logout } from './Logout.js';
import { ModelKey, modelHeaders } from './ModelKey.js';
import { Panel } from './Panel.js';
import { SourceExplorer } from './SourceExplorer.js';
import type { SourceInstance } from '@flow-kitchen/sources/catalog';
import { useEffect, useState } from 'react';
import { KitchenCanvas } from '@flow-kitchen/react';
import '@flow-kitchen/react/style.css';
import type { Recipe, Dish, Run, Bindings, Question, Compilation } from '@flow-kitchen/sdk';
import { statusLabels, Assessment } from '../../../examples/nvidia/model.js';

type Config = {
  sourceInstances: SourceInstance[];
  providerSnapshots: { sourceId: string; at: string }[];
  recipe: Recipe;
  values: Record<string, string>;
  llm: { name: string } | null;
  now: string;
  capabilities: { id: string; name: string; kind: string; contract: string }[];
  snapshots: { at: string; complete: boolean }[];
  references: { label: string; url: string }[];
};
async function api<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(
    '/api' + path,
    body === undefined
      ? undefined
      : {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(path === '/compile' || path === '/extract' ? modelHeaders() : {}),
          },
          body: JSON.stringify(body),
        },
  );
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? `HTTP ${response.status}`);
  return data;
}
function assessmentOf(run: Run | null) {
  for (const value of Object.values(run?.outputs ?? {})) {
    const parsed = Assessment.safeParse(value);
    if (parsed.success) return parsed.data;
  }
  return undefined;
}
const defaultIntent =
  '监测 NVIDIA 本期 10-Q 今天会不会再次延期。明确报告期间和监测截止时间，只采用官方证据；保存结论，查询失败不能当作未提交。';
export default function App() {
  const [showEditor, setShowEditor] = useState(true),
    [showResults, setShowResults] = useState(false),
    [showHistory, setShowHistory] = useState(false);
  const [showSources, setShowSources] = useState(false),
    [activeSources, setActiveSources] = useState<string[]>([]);
  const [config, setConfig] = useState<Config | null>(null),
    [entry, setEntry] = useState<'recipe' | 'intent'>('intent');
  const [recipe, setRecipe] = useState<Recipe | null>(null),
    [intent, setIntent] = useState(defaultIntent),
    [questions, setQuestions] = useState<Question[]>([]);
  const [bindings, setBindings] = useState<Bindings>({ values: {}, connections: {} }),
    [confirmed, setConfirmed] = useState(false);
  const [dish, setDish] = useState<Dish | null>(null),
    [run, setRun] = useState<Run | null>(null),
    [runs, setRuns] = useState<Run[]>([]),
    [proposal, setProposal] = useState<Recipe | null>(null);
  const [busy, setBusy] = useState(''),
    [error, setError] = useState(''),
    [compiler, setCompiler] = useState('fixture');
  const [sourceMode, setSourceMode] = useState<'live' | 'history' | 'scenario'>('live'),
    [scenario, setScenario] = useState('extension'),
    [asOf, setAsOf] = useState(''),
    [showSdk, setShowSdk] = useState(false),
    [watch, setWatch] = useState(false);
  const refresh = async () => {
    const c = await api<Config>('/config');
    setConfig(c);
    setAsOf((v) => v || c.snapshots.at(-1)?.at || '');
    return c;
  };
  useEffect(() => {
    refresh()
      .then((c) => {
        setRecipe(c.recipe);
        setCompiler(c.llm ? 'llm' : 'fixture');
      })
      .catch((e) => setError(e.message));
    api<Run[]>('/runs')
      .then(setRuns)
      .catch(() => {});
  }, []);
  const task = async (label: string, fn: () => Promise<void>) => {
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
  const reset = () => {
    setDish(null);
    setRun(null);
    setConfirmed(false);
    setWatch(false);
  };
  const compile = async () => {
    if (!recipe) return;
    const result = await api<Compilation>('/compile', {
      input:
        entry === 'intent' && !questions.length
          ? {
              kind: 'intent',
              title: activeSources.length ? '具体数据源工作流' : 'NVIDIA · 本期 10-Q 披露监测',
              intent,
            }
          : recipe,
      bindings,
      compiler,
      sourceIds: activeSources,
    });
    if (result.status === 'questions') {
      setRecipe(result.recipe);
      setBindings(result.bindings);
      setQuestions(result.questions);
    } else {
      setDish(result.dish);
      if (window.matchMedia('(max-width:740px)').matches) setShowEditor(false);
      setQuestions([]);
      setRun(null);
    }
  };
  const serve = async () => {
    if (!dish) return;
    const connections: Record<string, string> = {};
    for (const slot of dish.recipe.slots.filter((s) => s.kind === 'source')) {
      const bound = dish.bindings.connections[slot.key]!;
      if (slot.contract === 'filing-feed/v1')
        connections[slot.key] =
          sourceMode === 'history'
            ? 'sec-history'
            : sourceMode === 'scenario'
              ? 'scenario-source'
              : 'sec-live';
      else {
        if (sourceMode === 'scenario')
          throw new Error('第三方 Source 没有合成场景，请选择实时或历史回放');
        connections[slot.key] =
          sourceMode === 'history'
            ? bound.replace(/-history$/, '') + '-history'
            : bound.replace(/-history$/, '');
      }
    }
    const payload = {
      dish,
      mode: sourceMode === 'history' ? 'replay' : 'live',
      connections,
      ...(sourceMode === 'history' ? { asOf } : {}),
      ...(sourceMode === 'scenario' ? { scenario } : {}),
    };
    const response = await fetch('/api/runs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson' },
      body: JSON.stringify(payload),
    });
    if (!response.ok) throw new Error((await response.json()).error ?? '执行失败');
    const reader = response.body!.getReader(),
      decoder = new TextDecoder();
    let buffer = '',
      result: Run | undefined;
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });
        let end;
        while ((end = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, end);
          buffer = buffer.slice(end + 1);
          if (!line) continue;
          const event = JSON.parse(line);
          if (event.type === 'error') throw new Error(event.error);
          if (event.run) setRun(event.run);
          if (event.type === 'done') result = event.run;
        }
      }
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
    if (!result) throw new Error('运行连接中断，请从 Run 历史检查执行记录。');
    setRun(result);
    setShowResults(true);
    setRuns(await api('/runs'));
    await refresh();
    if (result.status === 'failed') setError(result.error ?? '执行失败，查看步骤记录。');
  };
  useEffect(() => {
    if (!watch || !dish || sourceMode !== 'live') return;
    const timer = setInterval(() => {
      if (!busy) void task('定时检查', serve);
    }, 60000);
    return () => clearInterval(timer);
  }, [watch, dish, sourceMode, busy]);
  const extract = () =>
    task('提炼 Recipe', async () => {
      const result = await api<{ recipe: Recipe }>('/extract', {
        dish,
        compiler,
        sourceIds: activeSources,
      });
      setProposal(result.recipe);
    });
  const assessment = assessmentOf(run);
  const useExample = () => {
    if (!config || !recipe) return;
    const values = Object.fromEntries(
      recipe.parameters
        .filter((p) => config.values[p.key] !== undefined)
        .map((p) => [p.key, config.values[p.key]!]),
    );
    const connections: Record<string, string> = {};
    let sourceIndex = 0;
    for (const slot of recipe.slots) {
      const preferred =
        slot.kind === 'source'
          ? slot.contract === 'source-result/v1'
            ? (activeSources[sourceIndex++] ?? activeSources[0])
            : 'sec-live'
          : slot.contract === 'json-evidence/v1'
            ? 'json-evidence'
            : 'evidence-log';
      if (
        config.capabilities.some(
          (c) => c.id === preferred && c.kind === slot.kind && c.contract === slot.contract,
        )
      )
        connections[slot.key] = preferred!;
    }
    setBindings({ values, connections });
    setConfirmed(false);
  };
  const selectedSourceIds = dish
    ? dish.recipe.slots
        .filter((s) => s.kind === 'source' && s.contract === 'source-result/v1')
        .map((s) => dish.bindings.connections[s.key]?.replace(/-history$/, ''))
    : activeSources;
  const availableSnapshots = selectedSourceIds.length
    ? (config?.providerSnapshots.filter((s) => selectedSourceIds.includes(s.sourceId)) ?? [])
    : (config?.snapshots ?? []);
  useEffect(() => {
    if (!availableSnapshots.some((s) => s.at === asOf))
      setAsOf(availableSnapshots.at(-1)?.at ?? '');
  }, [JSON.stringify(availableSnapshots)]);
  const genericOutputs = Object.entries(run?.outputs ?? {}).filter(
    ([, v]) => v && typeof v === 'object' && 'provider' in v && 'observedAt' in v,
  );
  const recipeText = recipe?.method ?? '';
  const canCook =
    questions.length > 0 &&
    confirmed &&
    questions.every((q) =>
      q.type === 'connection'
        ? Boolean(bindings.connections[q.key])
        : bindings.values[q.key] !== undefined && bindings.values[q.key] !== '',
    );
  return (
    <div className="app">
      <header className="topbar">
        <a href="#" className="brand">
          <span className="logo">
            fk<span>·</span>
          </span>
          flow kitchen<span className="alpha">SDK 0.2</span>
        </a>
        <nav>
          <a href="/">返回聚焦工作台</a>
          <ModelKey onUse={() => setCompiler('llm')} />
          <Logout />
          <button onClick={() => setShowSources(!showSources)}>Sources · 数据源</button>
          <button onClick={() => setShowSdk(!showSdk)}>SDK 接入</button>
          <a href="https://www.apache.org/licenses/LICENSE-2.0" target="_blank" rel="noreferrer">
            Apache 2.0 <span>↗</span>
          </a>
        </nav>
        <span className="oss">OPEN SOURCE</span>
      </header>
      <main>
        <div className="workspace-heading">
          <div>
            <span className="mini-label">WORKFLOW CANVAS</span>
            <h1>{activeSources.length ? '自定义数据流程' : 'NVIDIA · 10-Q 披露监测'}</h1>
          </div>
          <div className="workflow-stages">
            <span className={!dish ? 'current' : ''}>1 方法与绑定</span>
            <i>→</i>
            <span className={dish && !run ? 'current' : ''}>2 Cook 成图</span>
            <i>→</i>
            <span className={run ? 'current' : ''}>3 Serve 执行</span>
          </div>
        </div>
        <div className="board-tools">
          <button
            className={showEditor ? 'selected' : ''}
            onClick={() => setShowEditor(!showEditor)}
          >
            方法与绑定
          </button>
          <button onClick={() => setShowSources(true)}>＋ Source / 数据源</button>
          <button onClick={() => setShowResults(true)}>
            运行结果 {run ? '· ' + run.status : ''}
          </button>
          <button onClick={() => setShowHistory(true)}>Run 历史 · {runs.length}</button>
          <span>{dish ? '已编译 · 可检查并执行' : '草稿 · 回答问题后编译'}</span>
        </div>
        {showSdk && (
          <Panel title="SDK 接入" onClose={() => setShowSdk(false)}>
            <section className="sdk-panel">
              <div>
                <h2>宿主选择模型、能力和存储。</h2>
                <p>SDK 不依赖 NVIDIA、React 或这台 Demo 服务。注册任意符合契约的 Source / Sink。</p>
              </div>
              <pre>{`const compiler = new KitchenCompiler(model, registry);\nconst result = await compiler.compile(recipeOrIntent, bindings);\n// result.status === 'questions' → 收集具体回答后再编译\nconst run = await runtime.serve(result.dish);\nconst proposal = await compiler.extract(result.dish);\n// 确认 proposal.recipe，再绑定新的对象\nawait runtime.replay(dish, historicalTimes, { source: 'archive' });`}</pre>
            </section>
          </Panel>
        )}
        {showSources && (
          <Panel title="Source 数据源" onClose={() => setShowSources(false)}>
            <SourceExplorer
              onBind={(source) => {
                setActiveSources((ids) => (ids.includes(source.id) ? ids : [...ids, source.id]));
                setIntent(
                  `读取已绑定的 Source「${source.name}」（${source.id}），参数已固定：${JSON.stringify(source.parameters)}。把取得的结果保存为 JSON Evidence。`,
                );
                setEntry('intent');
                setCompiler('llm');
                setQuestions([]);
                setBindings({ values: {}, connections: {} });
                reset();
                void refresh();
                setShowEditor(true);
              }}
            />
          </Panel>
        )}
        {activeSources.length > 0 && (
          <div className="selected-sources">
            <span>编译上下文 · {activeSources.length} 个具体 Source</span>
            {activeSources.map((id) => (
              <button
                key={id}
                onClick={() => {
                  setActiveSources((v) => v.filter((x) => x !== id));
                  setQuestions([]);
                  reset();
                }}
              >
                {config?.sourceInstances.find((s) => s.id === id)?.name ?? id} ×
              </button>
            ))}
            <button
              onClick={() => {
                setActiveSources([]);
                setIntent(defaultIntent);
                setRecipe(config?.recipe ?? null);
                setQuestions([]);
                reset();
              }}
            >
              返回 NVIDIA 示例
            </button>
          </div>
        )}
        <div className={`workspace ${showEditor ? 'editor-open' : ''}`}>
          <aside className="editor" hidden={!showEditor}>
            <div className="editor-title">
              <strong>方法与绑定</strong>
              <button aria-label="收起方法面板" onClick={() => setShowEditor(false)}>
                ×
              </button>
            </div>
            <p className="editor-help">
              {entry === 'intent'
                ? '描述具体要做的事，直接生成可运行流程。只有缺少必要信息时才补问。'
                : '填写通用方法，澄清对象、参数和绑定，再生成 Dish 与可运行流程。'}
            </p>
            <details className="case-note">
              <summary>NVIDIA 示例 · 2026-12-09</summary>
              <p>
                目标期间 2026-10-25；观察截止 12 月 9 日 17:30
                ET。案例日期固定，实时读取时间随执行更新。
              </p>
            </details>
            <div className="panel-heading">
              <span className="mini-label">
                {entry === 'intent' ? 'DISH → RUNNABLE GRAPH' : 'RECIPE → QUESTIONS → DISH'}
              </span>
              <span className="subtle">Cook 不执行交付</span>
            </div>
            <div className="tabs">
              <button
                className={entry === 'intent' ? 'selected' : ''}
                onClick={() => {
                  setEntry('intent');
                  setBindings({ values: {}, connections: {} });
                  setQuestions([]);
                  reset();
                }}
              >
                具体意图 · Dish
              </button>
              <button
                className={entry === 'recipe' ? 'selected' : ''}
                onClick={() => {
                  setEntry('recipe');
                  setBindings({ values: {}, connections: {} });
                  setQuestions([]);
                  reset();
                }}
              >
                通用方法 · Recipe
              </button>
            </div>
            <label className="field">
              {entry === 'intent' ? '这次想做什么？' : '可复用的判断方法'}
              <textarea
                aria-label="方法或意图"
                rows={6}
                value={entry === 'intent' ? intent : recipeText}
                onChange={(e) => {
                  entry === 'intent'
                    ? setIntent(e.target.value)
                    : setRecipe(
                        recipe
                          ? { ...recipe, method: e.target.value, version: recipe.version + 1 }
                          : null,
                      );
                  setBindings({ values: {}, connections: {} });
                  setQuestions([]);
                  reset();
                }}
              />
            </label>
            <label className="field">
              编译器
              <select
                aria-label="编译器"
                value={compiler}
                onChange={(e) => {
                  setCompiler(e.target.value);
                  setBindings({ values: {}, connections: {} });
                  setQuestions([]);
                  reset();
                }}
              >
                <option value="fixture">离线示例 · 非 LLM</option>
                <option value="llm">{config?.llm?.name ?? '真实 LLM · 待服务端配置'}</option>
              </select>
            </label>
            <p className="compiler-note">
              {compiler === 'fixture'
                ? '固定 NVIDIA 示例用于体验闭环；不会假装理解任意自然语言。'
                : '模型只生成结构化计划，由 SDK 校验。默认使用服务端密钥，可在本页指定个人 Key。'}
            </p>
            {entry === 'intent' && !activeSources.length && (
              <button
                className="example-button"
                disabled={!!busy || !config}
                onClick={() => {
                  if (!config) return;
                  const values = config.values,
                    connections = { filings: 'sec-live', delivery: 'evidence-log' };
                  setIntent(
                    `监测 NVIDIA 本期 10-Q 披露。采用以下明确的监测参数（案例日期固定为 2026-12-09）：\n${JSON.stringify(values, null, 2)}\n使用 Source sec-live 读取官方申报，使用 Sink evidence-log 保存判断与证据。失败时标记无法判断。生成可运行流程，暂不执行。`,
                  );
                  setBindings(
                    compiler === 'fixture'
                      ? { values, connections }
                      : { values: {}, connections: {} },
                  );
                  setQuestions([]);
                  reset();
                }}
              >
                使用完整 NVIDIA 示例
              </button>
            )}
            {!questions.length && (
              <button
                className={`button full ${entry === 'intent' ? 'primary' : 'secondary'}`}
                disabled={!!busy || !config}
                onClick={() =>
                  task(entry === 'intent' ? '生成流程' : '澄清问题', async () => {
                    reset();
                    const result = await api<Compilation>('/compile', {
                      input:
                        entry === 'intent'
                          ? {
                              kind: 'intent',
                              title: activeSources.length
                                ? '具体数据源工作流'
                                : 'NVIDIA · 本期 10-Q 披露监测',
                              intent,
                            }
                          : recipe,
                      bindings: entry === 'intent' ? bindings : { values: {}, connections: {} },
                      compiler,
                      sourceIds: activeSources,
                    });
                    if (result.status === 'questions') {
                      setRecipe(result.recipe);
                      setBindings(result.bindings);
                      setQuestions(result.questions);
                    } else {
                      setDish(result.dish);
                      setQuestions([]);
                      setRun(null);
                      if (window.matchMedia('(max-width:740px)').matches) setShowEditor(false);
                    }
                  })
                }
              >
                {busy === '生成流程'
                  ? '正在生成流程…'
                  : busy === '澄清问题'
                    ? '整理问题中…'
                    : entry === 'intent'
                      ? '生成可运行流程'
                      : '澄清具体问题'}
              </button>
            )}
            {questions.length > 0 && (
              <div className="questions">
                <div className="questions-title">
                  <h3>{entry === 'intent' ? '还缺少这些必要信息' : '让这份方法具体起来'}</h3>
                  <span>{questions.length} 个问题</span>
                </div>
                <button className="example-button" onClick={useExample}>
                  {activeSources.length
                    ? '使用已选 Source 与 JSON Evidence'
                    : '用今日 NVIDIA 案例回答'}
                </button>
                {questions.map((q) => (
                  <label className="field" key={q.key}>
                    {q.label}
                    {q.type === 'connection' ? (
                      <select
                        aria-label={q.label}
                        value={bindings.connections[q.key] ?? ''}
                        onChange={(e) => {
                          setBindings({
                            ...bindings,
                            connections: { ...bindings.connections, [q.key]: e.target.value },
                          });
                          reset();
                        }}
                      >
                        <option value="">选择已注册的能力</option>
                        {q.options?.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        aria-label={q.label}
                        type={q.type === 'date' ? 'date' : q.type === 'number' ? 'number' : 'text'}
                        value={String(bindings.values[q.key] ?? '')}
                        onChange={(e) => {
                          setBindings({
                            ...bindings,
                            values: {
                              ...bindings.values,
                              [q.key]:
                                q.type === 'number' ? Number(e.target.value) : e.target.value,
                            },
                          });
                          reset();
                        }}
                      />
                    )}
                    <small>{q.description}</small>
                  </label>
                ))}
                <label className="check">
                  <input
                    type="checkbox"
                    checked={confirmed}
                    onChange={(e) => setConfirmed(e.target.checked)}
                  />
                  <span>确认对象、期限依据与交付目标</span>
                </label>
                <button
                  className="button full primary"
                  disabled={!!busy || !canCook}
                  onClick={() => task('编译计划', compile)}
                >
                  {busy === '编译计划'
                    ? '编译中…'
                    : entry === 'intent'
                      ? '补全并生成流程'
                      : '生成 Dish · 可运行流程'}
                </button>
              </div>
            )}
            {dish && (
              <div className="bound-summary">
                <span className="mini-label">BOUND CONTEXT</span>
                <h3>{dish.title}</h3>
                <dl>
                  <dt>目标期间</dt>
                  <dd>{String(dish.bindings.values.period ?? '由 Source 参数确定')}</dd>
                  <dt>截止时间</dt>
                  <dd>{String(dish.bindings.values.deadline ?? '按执行窗口')}</dd>
                  <dt>Source</dt>
                  <dd>
                    {
                      dish.bindings.connections[
                        dish.recipe.slots.find((s) => s.kind === 'source')?.key ?? ''
                      ]
                    }
                  </dd>
                  <dt>Sink</dt>
                  <dd>
                    {
                      dish.bindings.connections[
                        dish.recipe.slots.find((s) => s.kind === 'sink')?.key ?? ''
                      ]
                    }
                  </dd>
                </dl>
                <button
                  className="text-button"
                  disabled={!!busy}
                  onClick={() =>
                    task('重新编译', async () => {
                      const result = await api<Compilation>('/compile', {
                        input: dish,
                        bindings: dish.bindings,
                        compiler,
                        sourceIds: activeSources,
                      });
                      if (result.status === 'ready') {
                        setDish(result.dish);
                        setRun(null);
                      }
                    })
                  }
                >
                  从已有 Dish 编译新版本
                </button>
              </div>
            )}
          </aside>
          <div className="main-column">
            <div className="execution-bar">
              <div>
                <span className="mini-label">SOURCE TIME</span>
                <div className="mode-switch">
                  <button
                    className={sourceMode === 'live' ? 'selected' : ''}
                    onClick={() => {
                      setSourceMode('live');
                      setRun(null);
                    }}
                  >
                    实时
                  </button>
                  <button
                    className={sourceMode === 'history' ? 'selected' : ''}
                    onClick={() => {
                      setSourceMode('history');
                      setWatch(false);
                      setRun(null);
                    }}
                  >
                    历史回放
                  </button>
                  <button
                    className={sourceMode === 'scenario' ? 'selected' : ''}
                    onClick={() => {
                      setSourceMode('scenario');
                      setWatch(false);
                      setRun(null);
                    }}
                  >
                    合成场景
                  </button>
                </div>
              </div>
              <div className="execution-control">
                {sourceMode === 'history' ? (
                  <label>
                    观察快照
                    <select
                      aria-label="历史快照"
                      value={asOf}
                      onChange={(e) => {
                        setAsOf(e.target.value);
                        setRun(null);
                      }}
                    >
                      {availableSnapshots.map((s) => (
                        <option key={s.at} value={s.at}>
                          {s.at.replace('T', ' ').slice(0, 19)} UTC
                        </option>
                      ))}
                    </select>
                  </label>
                ) : sourceMode === 'scenario' ? (
                  <select
                    aria-label="合成场景"
                    value={scenario}
                    onChange={(e) => {
                      setScenario(e.target.value);
                      setRun(null);
                    }}
                  >
                    <option value="extension">已声明延期</option>
                    <option value="on_time">按期提交</option>
                    <option value="late">延迟补交</option>
                    <option value="missing">未找到报告</option>
                    <option value="unavailable">查询失败</option>
                  </select>
                ) : (
                  <label className="watch">
                    <input
                      type="checkbox"
                      checked={watch}
                      disabled={!dish}
                      onChange={(e) => setWatch(e.target.checked)}
                    />
                    页面打开时每分钟检查
                  </label>
                )}
              </div>
            </div>
            <KitchenCanvas
              dish={dish}
              run={run}
              busy={!!busy}
              onServe={() => task('执行流程', serve)}
              onExtract={extract}
            />
            {error && (
              <div role="alert" className="error">
                <strong>这一步没有完成</strong>
                <p>{error}</p>
              </div>
            )}
            {sourceMode === 'history' && dish && (
              <div className="replay-bar">
                <p>只读取观察时已保存的快照。缺失历史不会用实时数据代替，交付会被模拟。</p>
                <button
                  className="button secondary"
                  disabled={!!busy}
                  onClick={() =>
                    task('回测历史', async () => {
                      const result = await api<Run[]>('/replay', {
                        dish,
                        times: availableSnapshots.map((s) => s.at),
                      });
                      setRuns(result.reverse());
                      setRun(result[0] ?? null);
                    })
                  }
                >
                  回测全部已存快照
                </button>
              </div>
            )}
            {showResults && (
              <Panel title="运行结果与证据" onClose={() => setShowResults(false)}>
                <section className={`result ${assessment ? 'has-result' : ''}`} aria-live="polite">
                  <div className="result-heading">
                    <span className="mini-label">EVIDENCE, NOT A GUESS</span>
                    <span className="data-label">
                      {assessment
                        ? assessment.synthetic
                          ? '合成测试数据'
                          : run?.mode === 'replay'
                            ? '真实历史快照'
                            : 'SEC 官方实时查询'
                        : genericOutputs.length
                          ? '供应商观察数据'
                          : '等待第一次运行'}
                    </span>
                  </div>
                  {assessment ? (
                    <>
                      <h2>{statusLabels[assessment.status] ?? assessment.status}</h2>
                      <p>{assessment.message}</p>
                      <div className="result-grid">
                        <div>
                          <span>观察时间</span>
                          <strong>
                            {new Date(assessment.asOf).toLocaleString('zh-CN', {
                              timeZone: 'Asia/Singapore',
                              hour12: false,
                            })}{' '}
                            SGT
                          </strong>
                        </div>
                        <div>
                          <span>证据时间</span>
                          <strong>
                            {new Date(assessment.observedAt).toLocaleString('zh-CN', {
                              timeZone: 'Asia/Singapore',
                              hour12: false,
                            })}{' '}
                            SGT
                          </strong>
                        </div>
                        <div>
                          <span>SEC filingDate</span>
                          <strong>{assessment.filingDate ?? '尚未找到本期 10-Q'}</strong>
                        </div>
                      </div>
                      {assessment.evidence.map((e: any) => (
                        <a
                          className="evidence-link"
                          key={e.accession}
                          href={e.url}
                          target="_blank"
                          rel="noreferrer"
                        >
                          <span>{e.form}</span>
                          {e.accession}
                          <span>查看原始证据 ↗</span>
                        </a>
                      ))}
                      <p className="result-footnote">
                        {run?.mode === 'replay'
                          ? '回放结果只描述当时已知的信息。'
                          : '期限未到时无法预知将来是否延期。'}{' '}
                        披露时间异常不代表公司财务异常。
                      </p>
                    </>
                  ) : genericOutputs.length ? (
                    <>
                      {genericOutputs.map(([id, value]) => (
                        <div key={id}>
                          <h3>{id}</h3>
                          <pre className="source-output">{JSON.stringify(value, null, 2)}</pre>
                        </div>
                      ))}
                    </>
                  ) : (
                    <div className="result-empty">
                      <div className="empty-icon">≋</div>
                      <h3>结论，需要证据。</h3>
                      <p>
                        执行后，在这里查看本期记录、观察时间与判断依据。
                        <br />
                        查询失败会显示“无法判断”，不会显示“逾期”。
                      </p>
                    </div>
                  )}
                </section>
              </Panel>
            )}
            {proposal && (
              <Panel title="Recipe 提案" onClose={() => setProposal(null)}>
                <section className="proposal">
                  <span className="mini-label">RECIPE PROPOSAL · AWAITING YOUR REVIEW</span>
                  <h2>{proposal.title}</h2>
                  <p>{proposal.method}</p>
                  <div className="proposal-tags">
                    {proposal.parameters.map((p) => (
                      <span key={p.key}>{p.label}</span>
                    ))}
                  </div>
                  <button
                    className="button primary"
                    onClick={() => {
                      setRecipe(proposal);
                      setEntry('recipe');
                      setBindings({ values: {}, connections: {} });
                      setQuestions([]);
                      setProposal(null);
                      reset();
                    }}
                  >
                    接受提案，绑定新的对象
                  </button>
                  <button className="text-button" onClick={() => setProposal(null)}>
                    丢弃提案
                  </button>
                </section>
              </Panel>
            )}
            {showHistory && (
              <Panel title="Run 历史" onClose={() => setShowHistory(false)}>
                <section className="run-history">
                  <div className="section-heading">
                    <h3>Run 历史</h3>
                    <span>{runs.length} 次可追溯执行</span>
                  </div>
                  {runs.length ? (
                    runs.slice(0, 8).map((r) => (
                      <button
                        key={r.id}
                        onClick={() => {
                          setRun(r);
                          setDish(r.dish);
                          setShowHistory(false);
                          setWatch(false);
                          setRecipe(r.dish.recipe);
                          setBindings(r.dish.bindings);
                          setActiveSources(
                            r.dish.recipe.slots
                              .filter(
                                (s) => s.kind === 'source' && s.contract === 'source-result/v1',
                              )
                              .map((s) =>
                                r.dish.bindings.connections[s.key]!.replace(/-history$/, ''),
                              ),
                          );
                        }}
                        className="run-row"
                      >
                        <span className={`run-state ${r.status}`}>
                          {r.status === 'succeeded' ? '✓' : '!'}
                        </span>
                        <span>
                          {r.mode === 'replay'
                            ? '历史回放'
                            : assessmentOf(r)?.synthetic
                              ? '合成场景'
                              : '实时执行'}
                          <small>
                            {r.id.slice(0, 8)} · Dish v{r.dishVersion}
                          </small>
                        </span>
                        <time>
                          {new Date(r.asOf).toLocaleTimeString('zh-CN', { hour12: false })}
                        </time>
                        <code>{assessmentOf(r)?.status ?? r.status}</code>
                      </button>
                    ))
                  ) : (
                    <p className="subtle no-runs">每次 Serve 都留下独立的输入、输出和步骤记录。</p>
                  )}
                </section>
              </Panel>
            )}
          </div>
        </div>
        <footer className="board-footer">
          <span>FLOW KITCHEN · APACHE 2.0 · SDK FIRST</span>
          <span>画板展示 Dish，SDK 执行同一份 Dish。点击节点查看参数与运行证据。</span>
        </footer>
      </main>
    </div>
  );
}

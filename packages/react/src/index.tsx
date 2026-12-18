import type { Dish, Run } from '@flow-kitchen/sdk';
import { useEffect, useId, useRef, useState } from 'react';
import { layout, type Layout } from './layout.js';
export type CanvasProps = {
  dish: Dish | null;
  run?: Run | null;
  busy?: boolean;
  compact?: boolean;
  selectedId?: string | null;
  onSelectNode?: (id: string | null) => void;
  onServe?: () => void;
  onExtract?: () => void;
};
/** Layout is presentation only. Every edge comes from the executable Dish dependencies. */
export function KitchenCanvas({
  dish,
  run,
  busy,
  onServe,
  onExtract,
  compact = false,
  selectedId,
  onSelectNode,
}: CanvasProps) {
  const [localSelected, setLocalSelected] = useState<string | null>(null),
    [view, setView] = useState({ x: 40, y: 80, scale: 1 });
  const surface = useRef<HTMLDivElement>(null),
    drag = useRef<{ pointerId: number; x: number; y: number; vx: number; vy: number } | null>(null);
  const endDrag = ({ pointerId }: { pointerId: number }) => {
    if (drag.current?.pointerId === pointerId) drag.current = null;
  };
  const marker = useId().replace(/:/g, '');
  const selected = selectedId === undefined ? localSelected : selectedId;
  const setSelected = onSelectNode ?? setLocalSelected;
  const [hover, highlight] = useState<string | null>(null);
  const focus = hover ?? selected;
  const [placed, place] = useState<{ key: string; graph: Layout } | null>(null);
  const [layoutError, setLayoutError] = useState(false);
  const w = compact ? 158 : 250,
    h = compact ? 106 : 184;
  // A chat snapshot may replace the dish object without changing its topology.
  const topology = JSON.stringify(
    dish?.nodes.map(({ id, dependsOn }) => ({ id, dependsOn })) ?? [],
  );
  const layoutKey = w + topology;
  const graph = placed?.key === layoutKey ? placed.graph : null;
  useEffect(() => {
    let cancelled = false;
    setLocalSelected(null);
    highlight(null);
    setLayoutError(false);
    layout(JSON.parse(topology), w, h)
      .then((graph) => {
        if (!cancelled) place({ key: layoutKey, graph });
      })
      .catch(() => {
        if (!cancelled) setLayoutError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [topology, layoutKey, w, h]);
  const fit = () => {
    if (!surface.current || !graph) return;
    const { width, height } = surface.current.getBoundingClientRect();
    const scale = Math.max(
      0.025,
      Math.min(
        1,
        (width - (compact ? 24 : 80)) / graph.width,
        (height - (compact ? 54 : 100)) / graph.height,
      ),
    );
    setView({
      x: (width - graph.width * scale) / 2,
      y: (height - graph.height * scale) / 2 - (compact ? 18 : 0),
      scale,
    });
  };
  useEffect(() => {
    fit();
    const observer = new ResizeObserver(fit);
    if (surface.current) observer.observe(surface.current);
    return () => observer.disconnect();
  }, [graph]);
  const zoom = (factor: number) =>
    setView((v) => {
      const scale = Math.max(0.025, Math.min(2, v.scale * factor));
      const w = surface.current?.clientWidth ?? 0,
        h = surface.current?.clientHeight ?? 0;
      return {
        x: w / 2 - ((w / 2 - v.x) * scale) / v.scale,
        y: h / 2 - ((h / 2 - v.y) * scale) / v.scale,
        scale,
      };
    });
  const step = run?.steps.find((s) => s.nodeId === selected),
    node = dish?.nodes.find((n) => n.id === selected);
  return (
    <section className="fk-canvas" aria-label="Dish 执行画布">
      <div className="fk-toolbar">
        <div>
          <span className="fk-kicker">{dish ? 'COMPILED · EXECUTABLE DAG' : 'YOUR WORKSPACE'}</span>
          <h2>{dish?.title ?? '从一个方法，开始一张流程图。'}</h2>
        </div>
        <span className="fk-version">{dish ? `DISH v${dish.version}` : '等待编译'}</span>
      </div>
      <div
        className="fk-surface"
        ref={surface}
        onPointerDown={(e) => {
          if (
            e.button !== 0 ||
            drag.current ||
            (e.target as Element).closest('button,.fk-navigation')
          )
            return;
          if (!e.currentTarget.isConnected) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = {
            pointerId: e.pointerId,
            x: e.clientX,
            y: e.clientY,
            vx: view.x,
            vy: view.y,
          };
        }}
        onPointerMove={(e) => {
          const start = drag.current;
          if (!start || start.pointerId !== e.pointerId) return;
          // React may process queued moves after pointerup has cleared the drag ref.
          const x = start.vx + e.clientX - start.x;
          const y = start.vy + e.clientY - start.y;
          setView((v) => ({ ...v, x, y }));
        }}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
      >
        {!dish ? (
          <div className="fk-empty">
            <div className="fk-ghost">
              <span>Source</span>
              <i />
              <span>处理 / 判断</span>
              <i />
              <span>Sink</span>
            </div>
            <h3>这里将生成真正执行的流程。</h3>
            <p>
              Dish：具体意图 → 可运行流程。Recipe：通用方法 → 澄清问题 → Dish。
              <br />
              生成后，检查节点与连线，再 Serve 执行。
            </p>
            <small>示意占位 · 尚未生成 Dish，不可执行</small>
          </div>
        ) : !graph ? (
          <span className="fk-kicker">
            {layoutError ? '布局加载失败，请刷新页面' : '正在排列节点…'}
          </span>
        ) : (
          <div
            className="fk-graph"
            style={{
              width: graph.width,
              height: graph.height,
              transform: `translate(${view.x}px,${view.y}px) scale(${view.scale})`,
            }}
          >
            <svg
              className="fk-edges"
              width={graph.width}
              height={graph.height}
              aria-label="执行依赖连线"
            >
              <defs>
                {['#72889c', '#087950', '#3167c6'].map((color, i) => (
                  <marker
                    key={color}
                    id={marker + i}
                    viewBox="0 0 10 10"
                    refX="10"
                    refY="5"
                    markerWidth="5"
                    markerHeight="5"
                    orient="auto"
                  >
                    <path d="M 0 0 L 10 5 L 0 10 z" fill={color} />
                  </marker>
                ))}
              </defs>
              {graph.routes.map(({ from, to, path }, index) => {
                const direction = from === focus ? 1 : to === focus ? 2 : 0;
                return (
                  <path
                    key={index}
                    data-from={from}
                    data-to={to}
                    d={path}
                    fill="none"
                    stroke={direction === 1 ? '#087950' : direction === 2 ? '#3167c6' : '#72889c'}
                    strokeWidth={direction ? 3.4 : 2.4}
                    opacity={focus && !direction ? 0.26 : 1}
                    markerEnd={`url(#${marker}${direction})`}
                  />
                );
              })}
            </svg>
            {dish.nodes.map((n) => {
              const state = run?.steps.find((s) => s.nodeId === n.id),
                p = graph.positions.get(n.id)!;
              return (
                <button
                  key={n.id}
                  title={n.title}
                  data-node={n.id}
                  aria-pressed={selected === n.id}
                  onPointerEnter={() => highlight(n.id)}
                  onPointerLeave={() => highlight(null)}
                  className={`fk-node ${selected === n.id ? 'selected' : ''} ${state?.status ?? ''}`}
                  style={{
                    left: p.x,
                    top: p.y,
                    boxSizing: 'border-box',
                    width: w,
                    height: h,
                    ...(compact ? { padding: '7px 9px' } : {}),
                  }}
                  onClick={() => setSelected(selected === n.id ? null : n.id)}
                >
                  {compact ? (
                    <>
                      <strong>{n.title}</strong>
                      <code>
                        {n.id} · {state?.status ?? (n.when ? '条件触发' : n.kind)}
                      </code>
                    </>
                  ) : (
                    <>
                      <div className="fk-node-top">
                        <span className={`fk-symbol ${n.kind}`}>
                          {n.kind === 'source' ? '↙' : n.kind === 'sink' ? '↗' : 'ƒ'}
                        </span>
                        <span>{n.kind.toUpperCase()}</span>
                        <b>
                          {state?.status === 'succeeded'
                            ? '✓'
                            : state?.status === 'failed'
                              ? '!'
                              : state?.status === 'running'
                                ? '◌'
                                : '·'}
                        </b>
                      </div>
                      <strong>{n.title}</strong>
                      <code>
                        {n.kind === 'source' || n.kind === 'sink'
                          ? ((run?.connections ?? dish.bindings.connections)[n.capability] ??
                            n.capability)
                          : n.capability}
                      </code>
                      <small>
                        {n.when ? '条件执行 · ' : ''}
                        {n.dependsOn.length ? `依赖 ${n.dependsOn.join(', ')}` : '入口节点'}
                        {state ? ` · ${state.status}` : ''}
                      </small>
                    </>
                  )}
                </button>
              );
            })}
          </div>
        )}
        <div className="fk-navigation">
          <button aria-label="缩小画板" onClick={() => zoom(0.8)}>
            −
          </button>
          <span>{Math.round(view.scale * 100)}%</span>
          <button aria-label="放大画板" onClick={() => zoom(1.25)}>
            ＋
          </button>
          <button onClick={fit}>适应画板</button>
          <small>拖动画板平移 · 点击节点检查</small>
        </div>
      </div>
      {dish && (
        <div className="fk-explanation">
          <details>
            <summary>
              编译说明 · {dish.nodes.length} 个节点 /{' '}
              {dish.nodes.reduce((n, v) => n + v.dependsOn.length, 0)} 条依赖
            </summary>
            <p>{dish.explanation}</p>
          </details>
          <div>
            <button onClick={onExtract} disabled={busy}>
              提炼为 Recipe
            </button>
            <button className="fk-primary" onClick={onServe} disabled={busy}>
              {busy ? '处理中…' : 'Serve · 执行'}
            </button>
          </div>
        </div>
      )}
      {node && !onSelectNode && (
        <details className="fk-inspector" open>
          <summary>{node.title} · 输入与输出</summary>
          <button className="fk-close" onClick={() => setSelected(null)} aria-label="关闭节点详情">
            ×
          </button>
          <p>此节点属于当前执行图。运行后展示实际输入、输出和状态。</p>
          <pre>{JSON.stringify(step ?? node, null, 2)}</pre>
        </details>
      )}
    </section>
  );
}

import type { Dish, Run, PlanNode } from '@flow-kitchen/sdk';

export function NodeInspector({
  dish,
  run,
  node,
  select,
}: {
  dish: Dish;
  run: Run | null;
  node: PlanNode;
  select: (id: string | null) => void;
}) {
  const step = run?.steps.find((s) => s.nodeId === node.id);
  const upstream = node.dependsOn.map((id) => dish.nodes.find((n) => n.id === id)!);
  const downstream = dish.nodes.filter((n) => n.dependsOn.includes(node.id));
  const script = node.inputs.body;
  const links = (items: PlanNode[]) =>
    items.length
      ? items.map((n) => (
          <button key={n.id} title={n.title} onClick={() => select(n.id)}>
            {n.id} · {n.title}
          </button>
        ))
      : '无';
  return (
    <>
      <div className="bar inspect-bar">
        <b>{node.title} · 输入与输出</b>
        <small>
          {node.id} · {step?.status ?? '未运行'}
        </small>
        <button aria-label="关闭节点详情" onClick={() => select(null)}>
          返回代码 ×
        </button>
      </div>
      <div className="fk-inspector node-details">
        <div className="dependency incoming">
          <b>上游</b>
          {links(upstream)}
        </div>
        <div className="dependency outgoing">
          <b>下游</b>
          {links(downstream)}
        </div>
        {downstream.length > 1 && (
          <div className="dependency-note">
            此节点的结果供多个下游使用。每个下游都要等自身的全部上游完成。
          </div>
        )}
        {node.when && (
          <div>
            触发条件 ·{' '}
            {node.when.value.kind === 'output'
              ? [node.when.value.node, ...node.when.value.path].join('.')
              : JSON.stringify(node.when.value)}{' '}
            = {JSON.stringify(node.when.equals)}
          </div>
        )}
        {step?.error && <p role="alert">{step.error}</p>}
        {step?.input !== undefined ? (
          <div className="io">
            <section>
              <b>输入</b>
              <pre>{JSON.stringify(step.input, null, 2)}</pre>
            </section>
            <section>
              <b>输出</b>
              <pre>{JSON.stringify(step.output, null, 2) ?? '暂无输出'}</pre>
            </section>
          </div>
        ) : (
          <>
            <b>{script ? '节点代码' : '输入配置'}</b>
            <pre>
              {script?.kind === 'literal'
                ? String(script.value)
                : JSON.stringify(node.inputs, null, 2)}
            </pre>
          </>
        )}
      </div>
    </>
  );
}

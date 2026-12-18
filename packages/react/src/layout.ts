import type { ElkNode, ElkPoint, ELK } from 'elkjs/lib/elk-api.js';
type Vertex = { id: string; dependsOn: string[] };
export type Layout = {
  width: number;
  height: number;
  positions: Map<string, ElkPoint>;
  routes: { from: string; to: string; path: string }[];
};
function rounded(points: ElkPoint[]) {
  const point = (p: ElkPoint) => p.x + ' ' + p.y;
  let path = 'M ' + point(points[0]!);
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i - 1]!,
      b = points[i]!,
      c = points[i + 1]!;
    const len = (p: ElkPoint) => Math.hypot(p.x - b.x, p.y - b.y);
    const r = Math.min(10, len(a) / 2, len(c) / 2);
    if (!r) continue;
    const toward = (p: ElkPoint) =>
      point({ x: b.x + ((p.x - b.x) * r) / len(p), y: b.y + ((p.y - b.y) * r) / len(p) });
    path += ' L ' + toward(a) + ' Q ' + point(b) + ' ' + toward(c);
  }
  return path + ' L ' + point(points.at(-1)!);
}

let engine: Promise<ELK> | undefined;
export async function layout(nodes: Vertex[], width: number, height: number): Promise<Layout> {
  // No engine download for a single step.
  if (nodes.length <= 1)
    return {
      width,
      height,
      positions: new Map(nodes.map((n) => [n.id, { x: 0, y: 0 }])),
      routes: [],
    };
  engine ??= import('elkjs/lib/elk.bundled.js').then((m) => {
    const Constructor = m.default as unknown as new () => ELK;
    return new Constructor();
  });
  const elk = await engine;
  const links = nodes.flatMap((n) => n.dependsOn.map((from) => ({ from, to: n.id })));
  const input: ElkNode = {
    id: 'root:canvas',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'RIGHT',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.layered.mergeEdges': 'false',
      'elk.layered.spacing.nodeNodeBetweenLayers': '46',
      'elk.spacing.nodeNode': '24',
      'elk.spacing.edgeNode': '20',
      'elk.spacing.edgeEdge': '14',
      'elk.layered.spacing.edgeNodeBetweenLayers': '18',
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
    },
    children: nodes.map((n) => ({ id: n.id, width, height })),
    edges: links.map(({ from, to }, i) => ({ id: 'edge:' + i, sources: [from], targets: [to] })),
  };
  const out: ElkNode = await elk.layout(input);
  return {
    width: out.width!,
    height: out.height!,
    positions: new Map(out.children!.map((n) => [n.id, { x: n.x!, y: n.y! }])),
    routes: out.edges!.map((edge) => {
      const s = edge.sections![0]!;
      return {
        from: edge.sources[0]!,
        to: edge.targets[0]!,
        path: rounded([s.startPoint, ...(s.bendPoints ?? []), s.endPoint]),
      };
    }),
  };
}

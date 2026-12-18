import type { Dish } from './model.js';

export function workflowModule(dish: Dish) {
  const { nodes, ...metadata } = dish;
  const js = (x: unknown) => JSON.stringify(x);
  const steps = nodes.map(
    ({ inputs, id, title, kind, capability, dependsOn, timeoutMs, retry, when, map }) => {
      const fields = Object.entries(inputs).map(([name, ref]) => {
        if (name === 'body' && ref.kind === 'literal' && typeof ref.value === 'string') {
          const body = ref.value
            .replaceAll('\\', '\\\\')
            .replaceAll('`', '\\`')
            .replaceAll('${', '\\${');
          return 'body: literal(`' + body + '`)';
        }
        const value =
          ref.kind === 'output'
            ? 'output(' + [ref.node, ...ref.path].map(js).join(', ') + ')'
            : ref.kind === 'parameter'
              ? 'parameter(' + js(ref.key) + ')'
              : 'literal(' + js(ref.value) + ')';
        return js(name) + ': ' + value;
      });
      return `  {
    id: ${js(id)}, title: ${js(title)}, kind: ${js(kind)},
    capability: ${js(capability)}, dependsOn: ${js(dependsOn)},${when ? '\n    when: ' + js(when) + ',' : ''}
    ${map ? 'map: ' + js(map) + ',' : ''}inputs: { ${fields.join(', ')} },
    timeoutMs: ${timeoutMs}, retry: ${retry}
  }`;
    },
  );
  return `// Pass the host runtime with its registered connectors to serve().
import { DishSchema, literal, output, parameter, type KitchenRuntime, type ServeOptions } from '@flow-kitchen/sdk';

const nodes = [
${steps.join(',\n')}
];

export const dish = DishSchema.parse({
  nodes,
${Object.entries(metadata)
  .map(([k, v]) => '  ' + k + ': ' + js(v) + ',')
  .join('\n')}
});

export function serve(runtime: KitchenRuntime, options?: ServeOptions) {
  return runtime.serve(dish, options);
}
`;
}

// Graph data comes from the exact dependency list rendered by KitchenCanvas.
export function workflowGraph(dish: Dish) {
  return {
    version: dish.version,
    nodes: dish.nodes.map(({ id, title, kind, capability, when }) => ({
      id,
      title,
      kind,
      capability:
        kind === 'source' || kind === 'sink'
          ? (dish.bindings.connections[capability] ?? capability)
          : capability,
      when,
    })),
    edges: dish.nodes.flatMap((node) => node.dependsOn.map((from) => ({ from, to: node.id }))),
  };
}

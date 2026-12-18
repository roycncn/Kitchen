import {
  DishSchema,
  type Dish,
  type PlanNode,
  type Ref,
  type Bindings,
  type Recipe,
} from './model.js';
import { z } from 'zod';
import { Registry } from './registry.js';

export function compatible(slot: Recipe['slots'][number], cap: ReturnType<Registry['get']>) {
  return (
    cap.kind === slot.kind &&
    cap.contract === slot.contract &&
    (!slot.transport || (cap.io?.kind === 'source' && cap.io.transport === slot.transport)) &&
    (!slot.effect || (cap.io?.kind === 'sink' && cap.io.effect === slot.effect)) &&
    (slot.contractVersion ?? 1) === (cap.io?.version ?? 1)
  );
}
export function validateBindings(recipe: Recipe, bindings: Bindings, registry: Registry): void {
  for (const p of recipe.parameters) {
    const v = bindings.values[p.key];
    if (v === undefined || v === '') {
      if (p.required) throw new Error(`Missing parameter: ${p.key}`);
      else continue;
    }
    if (p.type === 'number') {
      if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`Invalid number: ${p.key}`);
    } else if (typeof v !== 'string') throw new Error(`Expected text: ${p.key}`);
    if (
      p.type === 'date' &&
      (typeof v !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(v) ||
        !Number.isFinite(Date.parse(v)) ||
        new Date(v).toISOString().slice(0, 10) !== v)
    )
      throw new Error(`Invalid calendar date: ${p.key}`);
    if (
      p.type === 'datetime' &&
      (typeof v !== 'string' || !/(Z|[+-]\d{2}:\d{2})$/.test(v) || !Number.isFinite(Date.parse(v)))
    )
      throw new Error(`Datetime needs a timezone: ${p.key}`);
  }
  for (const slot of recipe.slots) {
    const cap = registry.get(bindings.connections[slot.key] ?? '');
    if (!compatible(slot, cap))
      throw new Error(`Incompatible connection for ${slot.key}: ${cap.id}`);
  }
  for (const key of Object.keys(bindings.values))
    if (!recipe.parameters.some((p) => p.key === key)) throw new Error(`Unknown parameter: ${key}`);
  for (const key of Object.keys(bindings.connections))
    if (!recipe.slots.some((s) => s.key === key)) throw new Error(`Unknown slot: ${key}`);
}
export function refs(node: PlanNode): Ref[] {
  return [
    ...Object.values(node.inputs),
    ...(node.when ? [node.when.value] : []),
    ...(node.map ? [node.map.items] : []),
  ];
}
export function ordered(nodes: PlanNode[]): PlanNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  if (byId.size !== nodes.length) throw new Error('Duplicate node IDs');
  const result: PlanNode[] = [];
  const visiting = new Set<string>();
  const done = new Set<string>();
  const visit = (id: string) => {
    if (done.has(id)) return;
    if (visiting.has(id)) throw new Error('DAG contains a cycle');
    const n = byId.get(id);
    if (!n) throw new Error(`Missing dependency: ${id}`);
    visiting.add(id);
    n.dependsOn.forEach(visit);
    visiting.delete(id);
    done.add(id);
    result.push(n);
  };
  nodes.forEach((n) => visit(n.id));
  return result;
}
export function capabilityFor(node: PlanNode, dish: Dish, registry: Registry) {
  const slot = dish.recipe.slots.find((s) => s.key === node.capability);
  if (node.kind === 'source' || node.kind === 'sink') {
    if (!slot || slot.kind !== node.kind)
      throw new Error(`Source/Sink node must reference a declared slot: ${node.id}`);
    return registry.get(dish.bindings.connections[slot.key] ?? '');
  }
  return registry.get(node.capability);
}
// Unknown JSON and dynamic records are left to runtime validation.
function known(schema: z.ZodType): z.ZodType {
  if (
    schema instanceof z.ZodOptional ||
    schema instanceof z.ZodNullable ||
    schema instanceof z.ZodDefault
  )
    return known(schema.unwrap() as z.ZodType);
  return schema;
}
function field(root: z.ZodType, path: string[], label: string): z.ZodType | undefined {
  let s = root;
  for (const k of path) {
    s = known(s);
    if (s instanceof z.ZodObject) {
      if (!Object.hasOwn(s.shape, k)) {
        if (s.def.catchall && !(s.def.catchall instanceof z.ZodNever)) return undefined;
        throw Error('Missing output path: ' + label + '.' + path.join('.'));
      }
      s = s.shape[k];
    } else if (s instanceof z.ZodArray && /^(0|[1-9]\d*)$/.test(k)) s = s.element as z.ZodType;
    else if (['string', 'number', 'boolean', 'array', 'null', 'literal', 'enum'].includes(s.type))
      throw Error('Missing output path: ' + label + '.' + path.join('.'));
    else return undefined;
  }
  return s;
}
function scalarType(s: z.ZodType) {
  const type = known(s).type;
  return ['string', 'number', 'boolean', 'array', 'object', 'null'].includes(type)
    ? type
    : undefined;
}
export function validateDish(input: unknown, registry: Registry): Dish {
  const dish = DishSchema.parse(input);
  validateBindings(dish.recipe, dish.bindings, registry);
  const sorted = ordered(dish.nodes);
  const outputs = new Map<string, z.ZodType>();
  const ancestors = new Map<string, Set<string>>();
  for (const node of sorted) {
    const deps = new Set<string>();
    for (const d of node.dependsOn) {
      deps.add(d);
      for (const a of ancestors.get(d) ?? []) deps.add(a);
    }
    ancestors.set(node.id, deps);
    const cap = capabilityFor(node, dish, registry);
    if (cap.kind !== (node.kind === 'map' ? 'transform' : node.kind))
      throw new Error(`Capability kind mismatch at ${node.id}`);
    if ((node.kind === 'map') !== Boolean(node.map))
      throw new Error(`Invalid map specification at ${node.id}`);
    if (new Set(node.dependsOn).size !== node.dependsOn.length)
      throw Error('Duplicate dependency at ' + node.id);
    if (cap.io?.kind === 'sink' && node.retry !== 0)
      throw Error('Sink retry must be zero: ' + node.id);
    outputs.set(node.id, node.map ? z.array(cap.output) : cap.output);
    for (const ref of refs(node)) {
      if (ref.kind === 'parameter' && !Object.hasOwn(dish.bindings.values, ref.key))
        throw new Error(`Unbound parameter: ${ref.key}`);
      if (ref.kind === 'output' && !deps.has(ref.node))
        throw new Error(`Output reference must be an ancestor: ${node.id} -> ${ref.node}`);
      if (
        ref.kind === 'output' &&
        ref.path.some((p) => ['__proto__', 'prototype', 'constructor'].includes(p))
      )
        throw new Error('Invalid output path');
      if (ref.kind === 'output') {
        const result = field(outputs.get(ref.node)!, ref.path, ref.node);
        if (result && node.when?.value === ref && !result.safeParse(node.when.equals).success)
          throw Error('Invalid comparison at ' + node.id);
        if (
          result &&
          node.map?.items === ref &&
          scalarType(result) &&
          scalarType(result) !== 'array'
        )
          throw Error('Map requires an array at ' + node.id);
      }
    }
    if (cap.input instanceof z.ZodObject) {
      if (
        node.map &&
        (!Object.hasOwn(cap.input.shape, node.map.itemKey) ||
          Object.hasOwn(node.inputs, node.map.itemKey))
      )
        throw Error('Invalid map item key: ' + node.id);

      const shape = cap.input.shape as Record<string, z.ZodType>;
      for (const [name, schema] of Object.entries(shape)) {
        if (node.map?.itemKey === name) continue;
        if (!Object.hasOwn(node.inputs, name) && !schema.safeParse(undefined).success)
          throw Error('Missing input: ' + node.id + '.' + name);
      }
      for (const [name, ref] of Object.entries(node.inputs)) {
        const input = Object.hasOwn(shape, name)
          ? shape[name]
          : (cap.input.def.catchall as z.ZodType | undefined);
        if (!input || input instanceof z.ZodNever)
          throw Error('Unknown input: ' + node.id + '.' + name);
        if (ref.kind === 'output') {
          const src = field(outputs.get(ref.node)!, ref.path, ref.node);
          if (src && scalarType(src) && scalarType(input) && scalarType(src) !== scalarType(input))
            throw Error('Incompatible output type at ' + node.id + '.' + name);
        } else if (
          !input.safeParse(ref.kind === 'literal' ? ref.value : dish.bindings.values[ref.key])
            .success
        )
          throw Error('Invalid input: ' + node.id + '.' + name);
      }
    }
    if (
      Object.values(node.inputs).every((r) => r.kind === 'literal' || r.kind === 'parameter') &&
      node.kind !== 'map'
    ) {
      cap.input.parse(
        Object.fromEntries(
          Object.entries(node.inputs).map(([k, r]) => [
            k,
            r.kind === 'literal'
              ? r.value
              : r.kind === 'parameter'
                ? dish.bindings.values[r.key]
                : undefined,
          ]),
        ),
      );
    }
  }
  return dish;
}

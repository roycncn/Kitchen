import { workflowModule, workflowGraph } from './workflow.js';
import { z } from 'zod';
import {
  BindingsSchema,
  DishSchema,
  IntentSchema,
  PlanSchema,
  RecipeSchema,
  type Bindings,
  type Compilation,
  type Dish,
  type DishIntent,
  type Question,
  type Recipe,
} from './model.js';
import { Registry } from './registry.js';
import { refs, compatible, validateDish, validateBindings } from './validation.js';

export type ModelTask = 'design' | 'bind' | 'plan' | 'generalize';
export type ModelRequest = {
  task: ModelTask;
  instruction: string;
  context: unknown;
  schema: Record<string, unknown>;
};
export interface StructuredModel {
  readonly name: string;
  readonly mode: 'llm' | 'fixture';
  generate(request: ModelRequest): Promise<unknown>;
}
const instructions: Record<ModelTask, string> = {
  design:
    'Turn the concrete user intent into a reusable Recipe. Define explicit questions as parameters and source/sink capability slots. Never invent business deadlines or silently assume facts. Use only matching registered slot kinds, contracts and contractVersion. Copy transport for sources and effect for sinks. Do not substitute local logging for external delivery. No credentials. Return only the JSON matching the schema.',
  bind: 'Extract concrete bindings already explicitly supplied in the user intent for this Recipe. Use exactly the Recipe parameter keys and slot keys. Preserve supplied dates, timezones and identifiers. Bind only registered capability IDs explicitly named or clearly identified by the user. Never invent deadlines, facts, destinations or choose a capability merely because it is available. Omit missing or ambiguous values and connections so the host can ask only the remaining questions. Return Bindings matching the schema. Do not execute anything.',
  plan: 'Compile this Recipe and confirmed bindings into a runnable DAG. Only use supplied registered capabilities. Source/sink capability fields MUST be slot keys, transforms/llm fields MUST be capability IDs. Inputs are literal/parameter/output references. Every output reference must be an ancestor via dependsOn. Do not generate code. Conditions use when; bounded map uses a registered transform. Use every declared slot and reference each required parameter with a parameter reference, never hardcode it. When there are sources, every sink must consume a source result directly or transitively through inputs or conditions. Never invent a destination. Include all necessary sink nodes and use retry 0 for sinks. If a prior plan failed, correct it using the validation feedback. Respect output schemas. Never execute any capability. Return nodes and explanation matching the schema.',
  generalize:
    'Extract a reusable method from the Dish. Remove specific company names, identifiers, dates, source/sink IDs and binding values; turn them into parameter questions and abstract capability slots. Preserve judgment rules, uncertainty handling and quality rules. Keep source/sink contracts compatible. This is a proposal awaiting user acceptance, not an automatic mutation. Return a Recipe matching the schema.',
};
export class KitchenCompiler {
  constructor(
    readonly model: StructuredModel,
    readonly registry: Registry,
  ) {}
  private async ask<T>(task: ModelTask, context: unknown, schema: z.ZodType<T>): Promise<T> {
    return schema.parse(
      await this.model.generate({
        task,
        instruction: instructions[task],
        context,
        schema: z.toJSONSchema(schema),
      }),
    );
  }
  async prepare(input: Recipe | DishIntent | Dish): Promise<Recipe> {
    if (input.kind === 'recipe') return RecipeSchema.parse(input);
    if (input.kind === 'dish') return DishSchema.parse(input).recipe;
    return this.ask(
      'design',
      { intent: IntentSchema.parse(input), capabilities: this.registry.describe() },
      RecipeSchema,
    );
  }
  questions(recipe: Recipe, bindings: Bindings): Question[] {
    const questions: Question[] = [];
    for (const p of recipe.parameters)
      if (p.required && (bindings.values[p.key] === undefined || bindings.values[p.key] === ''))
        questions.push({ ...p });
    for (const slot of recipe.slots)
      if (!bindings.connections[slot.key])
        questions.push({
          key: slot.key,
          label: slot.kind === 'source' ? '从哪里读取信息？' : '把结果交付到哪里？',
          description: slot.description,
          type: 'connection',
          options: this.registry
            .list()
            .filter((c) => compatible(slot, c))
            .map((c) => ({ value: c.id, label: c.name })),
        });
    return questions;
  }
  async compile(
    input: Recipe | DishIntent | Dish,
    answers: Partial<Bindings> = {},
  ): Promise<Compilation> {
    const recipe = await this.prepare(input);
    const inferred =
      input.kind === 'intent' && this.model.mode === 'llm'
        ? await this.ask(
            'bind',
            { intent: input, recipe, answers, capabilities: this.registry.describe() },
            BindingsSchema,
          )
        : { values: {}, connections: {} };
    const bindings = BindingsSchema.parse({
      values: {
        ...inferred.values,
        ...(input.kind === 'dish' ? input.bindings.values : {}),
        ...answers.values,
      },
      connections: {
        ...inferred.connections,
        ...(input.kind === 'dish' ? input.bindings.connections : {}),
        ...answers.connections,
      },
    });
    for (const slot of recipe.slots) {
      if (!this.registry.list().some((cap) => compatible(slot, cap)))
        throw Error('No compatible ' + slot.kind + ' for ' + slot.key + ' (' + slot.contract + ')');
    }
    for (const slot of recipe.slots) {
      const id = bindings.connections[slot.key];
      if (id && !this.registry.list().some((c) => c.id === id && compatible(slot, c))) {
        if (answers.connections?.[slot.key] || input.kind !== 'intent')
          throw Error('Incompatible connection for ' + slot.key + ': ' + id);
        delete bindings.connections[slot.key];
      }
    }
    const questions = this.questions(recipe, bindings);
    if (questions.length) return { status: 'questions', recipe, bindings, questions };
    validateBindings(recipe, bindings, this.registry);
    const selected = new Set(Object.values(bindings.connections));
    const capabilities = this.registry
      .describe()
      .filter((c) => !['source', 'sink'].includes(c.kind) || selected.has(c.id));
    let feedback: { error: string; previous: unknown } | undefined;
    for (let attempt = 0; ; attempt++) {
      const raw = await this.model.generate({
        task: 'plan',
        instruction: instructions.plan,
        context: { recipe, bindings, capabilities, ...(feedback ? { feedback } : {}) },
        schema: z.toJSONSchema(PlanSchema),
      });
      try {
        const plan = PlanSchema.parse(raw);
        const dish = validateDish(
          {
            kind: 'dish',
            schemaVersion: 1,
            id: crypto.randomUUID(),
            version: input.kind === 'dish' ? input.version + 1 : 1,
            recipe,
            bindings,
            ...plan,
            compiledAt: new Date().toISOString(),
            compiledWith: { provider: this.model.name, mode: this.model.mode },
          },
          this.registry,
        );
        for (const slot of recipe.slots) {
          if (!dish.nodes.some((n) => n.capability === slot.key && n.kind === slot.kind))
            throw Error('Unused ' + slot.kind + ' slot: ' + slot.key);
        }
        if (this.model.mode === 'llm') {
          const used = new Set(
            dish.nodes.flatMap(refs).flatMap((r) => (r.kind === 'parameter' ? [r.key] : [])),
          );
          for (const p of recipe.parameters)
            if (p.required && !used.has(p.key)) throw Error('Unused required parameter: ' + p.key);
          const byId = new Map(dish.nodes.map((n) => [n.id, n]));
          const seen = new Map<string, boolean>();
          function readsSource(id: string): boolean {
            if (seen.has(id)) return seen.get(id)!;
            const node = byId.get(id)!;
            const found =
              node.kind === 'source' ||
              refs(node).some((r) => r.kind === 'output' && readsSource(r.node));
            seen.set(id, found);
            return found;
          }
          if (recipe.slots.some((s) => s.kind === 'source'))
            for (const n of dish.nodes)
              if (n.kind === 'sink' && !readsSource(n.id))
                throw Error('Sink disconnected from source: ' + n.id);
        }
        return { status: 'ready', dish };
      } catch (e) {
        if (attempt || this.model.mode !== 'llm') throw e;
        feedback = { error: String(e).slice(0, 1000), previous: raw };
      }
    }
  }
  /** Cook a concrete request or Recipe without reading any Source or executing any Sink. */
  async cook(input: Recipe | DishIntent | Dish | string, answers: Partial<Bindings> = {}) {
    const result = await this.compile(
      typeof input === 'string'
        ? { kind: 'intent', title: input.trim().slice(0, 80), intent: input.trim() }
        : input,
      answers,
    );
    if (result.status === 'questions') return result;
    return { ...result, graph: workflowGraph(result.dish), code: workflowModule(result.dish) };
  }
  async extract(dish: Dish): Promise<{ status: 'proposal'; recipe: Recipe; fromDish: string }> {
    validateDish(dish, this.registry);
    const recipe = await this.ask(
      'generalize',
      { dish, capabilities: this.registry.describe() },
      RecipeSchema,
    );
    return { status: 'proposal', recipe, fromDish: dish.id };
  }
}

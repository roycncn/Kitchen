import { test, expect } from '@playwright/test';
import { KitchenRuntime, Registry, literal, output, validateDish } from '@flow-kitchen/sdk';
import { registerPrograms, programStore, checkCode } from '../apps/demo/server/program.js';
test('状态按流程隔离，创新高触发，失败回滚', async () => {
  const store = programStore(':memory:');
  async function run(value: number, fail = false, id = 'a') {
    return store.run(id, async (scope) => {
      const reg = registerPrograms(new Registry(), scope);
      const dish = validateDish(
        {
          kind: 'dish',
          id,
          schemaVersion: 1,
          version: 1,
          title: 'record',
          explanation: 'test',
          compiledAt: new Date().toISOString(),
          compiledWith: { mode: 'llm', provider: 'test' },
          recipe: {
            kind: 'recipe',
            id: 'r',
            version: 1,
            title: 'record',
            method: 'record',
            slots: [{ key: 'draw', kind: 'source', contract: 'json', description: 'number' }],
            parameters: [],
          },
          bindings: { connections: { draw: 'generate' }, values: {} },
          nodes: [
            {
              id: 'draw',
              kind: 'source',
              capability: 'draw',
              title: 'input',
              dependsOn: [],
              inputs: { body: literal('return ' + value) },
            },
            {
              id: 'record',
              kind: 'transform',
              capability: 'code',
              title: 'record',
              dependsOn: ['draw'],
              inputs: {
                ref_draw: output('draw'),
                body: literal(
                  'const high=state.max==null||inputs.draw>state.max;if(high){state.max=inputs.draw;emit("C")}return high;',
                ),
              },
            },
            {
              id: 'end',
              kind: 'transform',
              capability: 'code',
              title: 'end',
              dependsOn: ['record'],
              when: { value: output('record'), equals: true },
              inputs: {
                body: literal(fail ? 'throw Error("rollback")' : 'return typeof process;'),
              },
            },
          ],
        },
        reg,
      );
      return new KitchenRuntime(reg).serve(dish);
    });
  }
  expect(await run(10)).toMatchObject({
    events: ['C'],
    state: { max: 10 },
    outputs: { end: 'undefined' },
  });
  expect(await run(10)).toMatchObject({ events: [] });
  expect(await run(5)).toMatchObject({ state: { max: 10 }, events: [] });
  expect((await run(30, true)).status).toBe('failed');
  expect(await run(20)).toMatchObject({ state: { max: 20 }, events: ['C'] });
  expect(await run(5, false, 'b')).toMatchObject({ state: { max: 5 }, events: ['C'] });
  await expect(checkCode('return ; } invalid')).rejects.toThrow();
});

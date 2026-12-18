import { getQuickJS, shouldInterruptAfterDeadline } from 'quickjs-emscripten';
import { DatabaseSync } from 'node:sqlite';
import { randomInt } from 'node:crypto';
import { defineSink, z, type Json, type Registry, type Run } from '@flow-kitchen/sdk';

const programInput = z.object({ body: z.string().min(1).max(24000) }).catchall(z.json());
const snapshot = z.record(z.string(), z.json());
const result = z.strictObject({
  value: z.json(),
  state: snapshot,
  events: z.array(z.json()).max(256),
});
type Snapshot = z.infer<typeof snapshot>;
type Execution = { state: Snapshot; events: Json[] };
export function execution(state: Snapshot = {}): Execution {
  return { state, events: [] };
}

async function evaluate(source: string) {
  const engine = await getQuickJS();
  try {
    return engine.evalCode(source, {
      memoryLimitBytes: 32 * 1024 * 1024,
      shouldInterrupt: shouldInterruptAfterDeadline(Date.now() + 300),
    });
  } catch (e) {
    const message = e && typeof e === 'object' && 'message' in e ? String(e.message) : String(e);
    throw Error(
      'JavaScript: ' +
        (message === 'interrupted' ? '节点运行超时（300 ms）' : message.slice(0, 500)),
    );
  }
}
export async function checkCode(body: string) {
  await evaluate(
    `void new Function("inputs","state","emit",${JSON.stringify('"use strict";\n' + body)})`,
  );
}
export function registerPrograms(reg: Registry, scope: Execution) {
  reg.register(
    defineSink({
      id: 'recordEvent',
      name: '记录本地事件',
      description: '在当前流程成功后写入 SQLite，不发送外部通知',
      contract: 'event/v1',
      io: {
        version: 1,
        effect: 'local',
        dedupe: 'run',
        example: { action: 'review', payload: { value: true } },
      },
      input: z.strictObject({ action: z.string().trim().min(1).max(100), payload: z.json() }),
      output: z.strictObject({ staged: z.literal(true), receipt: z.string() }),
      key: (input) => input.action,
      execute: ({ action, payload }, ctx) => {
        const entry = { action, payload, receipt: ctx.idempotencyKey };
        if (JSON.stringify(entry).length > 128000) throw Error('事件超过 128 KB，请先精简交付内容');
        scope.events.push(entry);
        return { staged: true as const, receipt: ctx.idempotencyKey };
      },
    }),
  );
  for (const kind of ['source', 'transform'] as const) {
    reg.register({
      id: kind === 'source' ? 'generate' : 'code',
      name: 'JavaScript',
      kind,
      contract: 'json',
      description: 'LLM 编写的 JavaScript 节点',
      input: programInput,
      output: z.json(),
      async execute({ body, ...args }) {
        const inputs = Object.fromEntries(Object.entries(args).map(([k, v]) => [k.slice(4), v]));
        const data = JSON.stringify({ inputs, state: scope.state });
        if (data.length > 2000000) throw Error('节点输入超过 2 MB');
        // Only JSON crosses the WASM boundary. No host objects, module loader or credentials.
        const raw = await evaluate(`(()=>{
 const {inputs,state}=JSON.parse(${JSON.stringify(data)});
 const events=[];
 let seed=${randomInt(1, 4294967296)};
 Math.random=()=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return (seed>>>0)/4294967296};
 const fn=new Function("inputs","state","emit",${JSON.stringify('"use strict";\n' + body)});
 const value=fn(inputs,state,(event)=>{events.push(event);return event});
 if(value===undefined || value instanceof Promise)throw Error("节点需要同步 return JSON 值");
 return JSON.stringify({value,state,events},(_,v)=>{if(typeof v==="number"&&!Number.isFinite(v))throw Error("非有限数值");return v});
 })()`);
        if (typeof raw !== 'string' || raw.length > 2000000) throw Error('节点输出超过 2 MB');
        const next = result.parse(JSON.parse(raw));
        if (JSON.stringify(next.state).length > 128000) throw Error('持久状态超过 128 KB');
        scope.state = next.state;
        scope.events.push(...next.events);
        return next.value;
      },
    });
  }
  return reg;
}

export function programStore(file: string) {
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE IF NOT EXISTS workflows(id TEXT PRIMARY KEY, session TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS snapshots(id TEXT PRIMARY KEY, state TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS actions(run TEXT PRIMARY KEY, workflow TEXT NOT NULL, at TEXT NOT NULL, events TEXT NOT NULL)`);
  const active = new Set<string>();
  return {
    save(id: string, value: unknown) {
      db.prepare(
        'INSERT INTO workflows VALUES (?,?) ON CONFLICT(id) DO UPDATE SET session=excluded.session',
      ).run(id, JSON.stringify(value));
    },
    load(id: string) {
      const row = db.prepare('SELECT session FROM workflows WHERE id=?').get(id);
      return row ? JSON.parse(String(row.session)) : null;
    },
    async run(id: string, serve: (scope: Execution) => Promise<Run>) {
      if (active.has(id)) throw Error('本流程已有一次运行正在进行');
      active.add(id);
      try {
        const old = db.prepare('SELECT state FROM snapshots WHERE id=?').get(id);
        const scope = execution(old ? JSON.parse(String(old.state)) : {});
        const run = await serve(scope);
        if (run.status !== 'succeeded') return run;
        db.exec('BEGIN IMMEDIATE');
        try {
          db.prepare('INSERT OR REPLACE INTO snapshots VALUES (?,?)').run(
            id,
            JSON.stringify(scope.state),
          );
          if (scope.events.length)
            db.prepare('INSERT INTO actions VALUES (?,?,?,?)').run(
              run.id,
              id,
              run.startedAt,
              JSON.stringify(scope.events),
            );
          db.exec('COMMIT');
        } catch (e) {
          db.exec('ROLLBACK');
          throw e;
        }
        return { ...run, state: scope.state, events: scope.events };
      } finally {
        active.delete(id);
      }
    },
  };
}

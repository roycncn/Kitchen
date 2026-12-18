import { Router, type Request } from 'express';
import { z, digest, type RunStore } from '@flow-kitchen/sdk';
import type { HttpStructuredModel } from '@flow-kitchen/sdk/node';
import type { SourceClient } from '@flow-kitchen/sources';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { observe } from '../../../scripts/nvda-monitor/observe.mjs';
import { windowFor, anomalyEvents, deliver } from '../../../scripts/nvda-monitor/core.mjs';

const rules = z.object({
  onePct: z.number().positive().max(100),
  fivePct: z.number().positive().max(100),
  volumeRatio: z.number().min(1).max(100),
  volumeFloor: z.number().int().nonnegative(),
});
const config = z.object({
  date: z.iso.date(),
  zone: z.enum(['America/New_York', 'America/Los_Angeles']),
  targetPeriod: z.iso.date(),
  thresholds: rules,
  enabled: z.array(z.number().int().min(0).max(2)).min(1).max(3),
});
type Data = Awaited<ReturnType<typeof observe>>;
type Saved = Data & {
  id: string;
  parent?: string;
  settings: z.infer<typeof config>;
  delivery?: string;
};
export function workbench(
  dir: string,
  client: SourceClient,
  modelFor: (req: Request) => HttpStructuredModel | null,
  store: RunStore,
) {
  const router = Router(),
    db = new DatabaseSync(join(dir, 'observations.sqlite'));
  db.exec('CREATE TABLE IF NOT EXISTS observations(id TEXT PRIMARY KEY, body TEXT NOT NULL)');
  const get = (id: unknown): Saved => {
    const row = db.prepare('SELECT body FROM observations WHERE id=?').get(z.uuid().parse(id));
    if (!row) throw Error('未找到保存的观察');
    return JSON.parse(String(row.body));
  };
  const save = (row: Saved) => {
    db.prepare('INSERT OR REPLACE INTO observations VALUES (?,?)').run(row.id, JSON.stringify(row));
    return row;
  };
  const view = ({ bars, ...row }: Saved) => {
    const { start, end } = windowFor(row.settings.date, row.settings.zone);
    return {
      ...row,
      bars: bars
        .filter((b: { at: number }) => b.at >= start && b.at < end)
        .map((b: { at: number; close: number }) => [b.at, b.close]),
    };
  };
  router.get('/history', (_, res) =>
    res.json(
      db
        .prepare(
          "SELECT id,json_extract(body,'$.report.observedAt') AS at,json_extract(body,'$.settings.date') AS date,json_extract(body,'$.parent') AS parent FROM observations ORDER BY rowid DESC LIMIT 50",
        )
        .all(),
    ),
  );
  router.get('/history/:id', (req, res) => res.json(view(get(req.params.id))));
  router.post('/observe', async (req, res) => {
    const settings = config.parse(req.body);
    const { date, zone } = settings;
    const bounds = windowFor(date, zone);
    if (bounds.start > Date.now()) throw Error('观察日期尚未开始');
    const data = await observe({ ...settings, bounds, client, stop: new AbortController() });
    res.json(view(save({ ...data, id: crypto.randomUUID(), settings })));
  });
  router.post('/trial', (req, res) => {
    const prior = get(req.body.id),
      thresholds = rules.parse(req.body.thresholds);
    const events = prior.report.events.filter((e: { type: string }) => e.type !== 'market_anomaly');
    if (req.body.demote) {
      const id = z.string().parse(req.body.demote);
      const index = events.findIndex((e: { id: string }) => e.id === id);
      const event = events[index];
      if (!event || !['official_announcement', 'sec_filing'].includes(event.type))
        throw Error('只能将原始披露降为线索');
      events[index] = {
        ...event,
        classification: 'user_flagged_lead',
        originalClassification: event.classification ?? event.type,
      };
    }
    events.push(
      ...anomalyEvents(prior.bars, {
        ...windowFor(prior.settings.date, prior.settings.zone),
        ...thresholds,
      }),
    );
    res.json(
      view(
        save({
          id: crypto.randomUUID(),
          parent: prior.id,
          settings: { ...prior.settings, thresholds },
          bars: prior.bars,
          report: { ...prior.report, thresholds, events },
        }),
      ),
    );
  });
  router.post('/ask', async (req, res) => {
    const llm = modelFor(req);
    if (!llm) throw Error('服务端未配置模型');
    const { id, text, selected, settings } = z
      .object({
        id: z.uuid().optional(),
        text: z.string().min(1).max(3000),
        selected: z.string().optional(),
        settings: config,
      })
      .parse(req.body);
    const row = id ? get(id) : null;
    const schema = z
      .object({
        answer: z.string(),
        suggestions: z.array(z.enum(['newsroom', 'sec', 'fmp'])),
        thresholds: rules.nullable(),
        date: z.iso.date().nullable(),
        zone: config.shape.zone.nullable(),
        targetPeriod: z.iso.date().nullable(),
      })
      .strict();
    const result = await llm.generate({
      task: 'design',
      instruction:
        '你是 Kitchen 的 NVIDIA 观察助手。用中文简短回答。依据真实事件与用户选中证据解释，区分第三方、延迟和缺失。仅建议来源和参数，不声称已经执行、监控或发送。只有明确要求改阈值时返回完整 thresholds，否则 null。仅返回用户明确指定的日期、时区和目标期间，否则字段为 null。其他任务提示进入通用 SDK 工作台。',
      schema: z.toJSONSchema(schema),
      context: {
        text,
        settings,
        selected,
        report: row
          ? {
              ...row.report,
              events: row.report.events
                .filter(
                  (e: { id: string }) =>
                    !selected ||
                    selected === e.id ||
                    !row.report.events.some((item: { id: string }) => item.id === selected),
                )
                .slice(0, 30),
            }
          : null,
      },
    });
    res.json(schema.parse(result));
  });
  router.get('/delivery', (_, res) => res.json({ configured: !!process.env.WEBHOOK_URL }));
  router.post('/delivery', async (req, res) => {
    const url = process.env.WEBHOOK_URL;
    if (!url) throw Error('请先在服务端配置 WEBHOOK_URL');
    const row = get(req.body.id);
    if (row.parent) throw Error('试跑不可发送通知');
    const deliveryId = await digest({ task: 'nvda', id: row.id });
    const receipt = await store.reserve(deliveryId);
    if (receipt.state !== 'new') {
      res.json({ delivery: receipt.state === 'done' ? '已送达' : '送达待核实' });
      return;
    }
    row.delivery = '送达待核实';
    save(row);
    try {
      const options = {
        secret: process.env.WEBHOOK_SECRET,
        headers: JSON.parse(process.env.WEBHOOK_HEADERS_JSON || '{}'),
      };
      await deliver(url, { deliveryId, ...row.report }, options);
      await store.complete(deliveryId, { sent: true });
      row.delivery = '已送达';
      save(row);
    } catch {
      /* Delivery may have succeeded before the response was lost. */
    }
    res.json({ delivery: row.delivery });
  });
  return router;
}

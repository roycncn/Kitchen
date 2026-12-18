import { z, type Capability, snapshotSource, type Snapshot } from '@flow-kitchen/sdk';
import { Input, Feed, Assessment, NT_URL, type FilingFeed } from './model.js';

export function secSource(options: {
  userAgent: string;
  fetch?: typeof fetch;
  onSnapshot?: (snapshot: Snapshot<z.infer<typeof Input>, FilingFeed>) => void;
}): Capability {
  return {
    id: 'sec-live',
    name: 'SEC EDGAR · 实时',
    kind: 'source',
    contract: 'filing-feed/v1',
    description: 'SEC 官方 submissions；识别 10-Q 与目标期间的延期通知。',
    sourceMode: 'live',
    input: Input,
    output: Feed,
    async execute(input, ctx) {
      const sourceUrl = `https://data.sec.gov/submissions/CIK${input.cik}.json`;
      const observedAt = new Date().toISOString();
      const failure = (error: string): FilingFeed => ({
        available: false,
        complete: false,
        observedAt,
        sourceUrl,
        synthetic: false,
        records: [],
        error,
      });
      if (!options.userAgent)
        return failure('Configure SEC_USER_AGENT with an application name and contact address');
      try {
        const get = async (url: string) => {
          const response = await (options.fetch ?? fetch)(url, {
            headers: { 'User-Agent': options.userAgent, Accept: 'application/json,text/html' },
            signal: ctx.signal,
          });
          if (!response.ok) throw new Error(`SEC HTTP ${response.status}`);
          return response;
        };
        const response = await get(sourceUrl);
        const json: any = await response.json();
        const recent = json.filings?.recent;
        if (
          !recent ||
          !Array.isArray(recent.form) ||
          !Array.isArray(recent.filingDate) ||
          recent.form.length !== recent.filingDate.length
        )
          throw new Error('SEC returned an incomplete submissions structure');
        const records: FilingFeed['records'] = [];
        let complete = recent.filingDate.some((d: string) => d <= input.period);
        for (let i = 0; i < recent.form.length; i++) {
          const form = recent.form[i];
          if (form !== '10-Q' && form !== 'NT 10-Q') continue;
          const filingDate = recent.filingDate[i];
          if (filingDate < input.period) continue;
          const accession = recent.accessionNumber[i];
          const document = recent.primaryDocument[i];
          if (
            typeof accession !== 'string' ||
            !/^\d{10}-\d{2}-\d{6}$/.test(accession) ||
            typeof document !== 'string' ||
            !/^[-\w.]+$/.test(document)
          ) {
            complete = false;
            continue;
          }
          const url = `https://www.sec.gov/Archives/edgar/data/${Number(input.cik)}/${accession.replaceAll('-', '')}/${document}`;
          let period = recent.reportDate[i];
          if (form === 'NT 10-Q') {
            // The NT's submissions.reportDate can be its notification date, not the report period.
            try {
              const html = await (await get(url)).text();
              const plain = html
                .replace(/<[^>]+>/g, ' ')
                .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
                .replace(/&nbsp;/g, ' ')
                .replace(/\s+/g, ' ');
              const match =
                /For\s+(?:the\s+)?Period\s+Ended\s*:?\s*([A-Za-z]+\s+\d{1,2},?\s+\d{4})/i.exec(
                  plain,
                );
              if (!match) {
                complete = false;
                continue;
              }
              const date = new Date(match[1] + ' UTC');
              if (!Number.isFinite(date.getTime())) {
                complete = false;
                continue;
              }
              period = date.toISOString().slice(0, 10);
            } catch {
              complete = false;
              continue;
            }
          }
          if (period !== input.period) continue;
          const rawTime = recent.acceptanceDateTime[i];
          if (typeof rawTime !== 'string' || !/(Z|[+-]\d{2}:\d{2})$/.test(rawTime)) {
            complete = false;
            continue;
          }
          records.push({
            form,
            period,
            filingDate,
            acceptedAt: new Date(rawTime).toISOString(),
            accession,
            url,
          });
        }
        const feed = Feed.parse({
          available: true,
          complete,
          observedAt,
          sourceUrl,
          synthetic: false,
          records,
        });
        options.onSnapshot?.({ at: observedAt, input, output: feed });
        return feed;
      } catch (error) {
        if (ctx.signal.aborted) throw error;
        return failure(error instanceof Error ? error.message : 'Source unavailable');
      }
    },
  };
}
export const assess: Capability = {
  id: 'assess-deadline',
  name: '期限与证据判断',
  kind: 'transform',
  contract: 'assessment/v1',
  description: '匹配目标期间；检查可用性、完整性和时效；区分等待、延期、补交、逾期与未知。',
  input: z.object({
    feed: Feed,
    company: z.string(),
    cik: z.string(),
    period: z.iso.date(),
    originalDeadline: z.iso.datetime({ offset: true }),
    deadline: z.iso.datetime({ offset: true }),
    deadlineBasis: z.string(),
  }),
  output: Assessment,
  execute(input, ctx) {
    if (Date.parse(input.deadline) < Date.parse(input.originalDeadline))
      throw new Error('Monitoring deadline cannot precede the original deadline');
    const feed = input.feed as FilingFeed;
    const asOf = Date.parse(ctx.asOf);
    const visible = feed.records.filter(
      (f) => f.period === input.period && Date.parse(f.acceptedAt) <= asOf,
    );
    const filing = visible
      .filter((f) => f.form === '10-Q')
      .sort((a, b) => Date.parse(a.acceptedAt) - Date.parse(b.acceptedAt))[0];
    const extension = visible.find((f) => f.form === 'NT 10-Q');
    let status: z.infer<typeof Assessment>['status'];
    let message: string;
    const age = asOf - Date.parse(feed.observedAt);
    if (!feed.available || !feed.complete || age < 0 || age > 5 * 60_000) {
      status = 'unable_to_determine';
      message = feed.error ?? '证据不完整、超出 5 分钟时效或来自未来，不能据此判断未提交。';
    } else if (filing) {
      status =
        filing.filingDate <= input.originalDeadline.slice(0, 10) ? 'filed_on_time' : 'filed_late';
      message =
        status === 'filed_on_time'
          ? '找到目标期间的正式 10-Q，SEC filingDate 在原期限日期内。'
          : '找到目标期间的正式 10-Q；相对原期限属于补交。';
    } else if (asOf > Date.parse(input.deadline)) {
      status = 'overdue';
      message = '已超过确认的监测期限；本次完整官方查询仍未找到目标期间的 10-Q。';
    } else if (extension) {
      status = 'extension_declared';
      message = '已找到本期延期通知，尚未找到 10-Q；监测期限未到，不能预测会不会再次延期。';
    } else {
      status = 'waiting';
      message = '尚未到达监测期限，当前未找到本期 10-Q。';
    }
    return {
      status,
      message,
      company: input.company,
      cik: input.cik,
      period: input.period,
      deadline: input.deadline,
      deadlineBasis: input.deadlineBasis,
      asOf: ctx.asOf,
      observedAt: feed.observedAt,
      synthetic: feed.synthetic,
      sourceUrl: feed.sourceUrl,
      accession: filing?.accession ?? null,
      filingDate: filing?.filingDate ?? null,
      evidence: visible,
    };
  },
};
export function evidenceSink(
  onRecord: (record: z.infer<typeof Assessment>) => void = () => {},
): Capability {
  return {
    id: 'evidence-log',
    name: 'Evidence · 运行记录',
    kind: 'sink',
    contract: 'assessment/v1',
    description: '保存判断与证据。相同对象、期间、状态与 accession 去重；状态变化产生新交付。',
    input: z.object({ record: Assessment }),
    output: z.object({ delivered: z.boolean(), key: z.string() }),
    idempotencyKey: (input) => {
      const r = input.record as z.infer<typeof Assessment>;
      return {
        company: r.company,
        cik: r.cik,
        period: r.period,
        deadline: r.deadline,
        status: r.status,
        accession: r.accession,
        synthetic: r.synthetic,
      };
    },
    execute({ record }, ctx) {
      onRecord(record);
      return { delivered: true, key: ctx.idempotencyKey };
    },
  };
}
export function historySource(snapshots: Snapshot<z.infer<typeof Input>, FilingFeed>[]) {
  return snapshotSource({
    id: 'sec-history',
    name: 'SEC · 已保存历史快照',
    contract: 'filing-feed/v1',
    input: Input,
    output: Feed,
    snapshots,
  });
}
export function scenarioSource(
  scenario: 'on_time' | 'late' | 'missing' | 'unavailable' | 'extension' = 'extension',
): Capability {
  return {
    id: 'scenario-source',
    name: '合成场景 · 明确标注',
    kind: 'source',
    contract: 'filing-feed/v1',
    description: '只用于功能演示与测试，不代表 NVIDIA 的真实申报状态。',
    sourceMode: 'either',
    input: Input,
    output: Feed,
    execute(input, ctx) {
      const records: FilingFeed['records'] = [];
      if (scenario === 'extension')
        records.push({
          form: 'NT 10-Q',
          period: input.period,
          filingDate: '2026-12-04',
          acceptedAt: '2026-12-04T21:45:13Z',
          accession: 'SYNTHETIC-NT',
          url: NT_URL,
        });
      if (scenario === 'on_time' || scenario === 'late') {
        const date = scenario === 'on_time' ? '2026-12-03' : '2026-12-09';
        records.push({
          form: '10-Q',
          period: input.period,
          filingDate: date,
          acceptedAt: date + 'T01:00:00Z',
          accession: 'SYNTHETIC-' + scenario,
          url: 'https://www.sec.gov/',
        });
      }
      return {
        available: scenario !== 'unavailable',
        complete: scenario !== 'unavailable',
        observedAt: ctx.asOf,
        sourceUrl: 'https://www.sec.gov/',
        synthetic: true,
        records,
        ...(scenario === 'unavailable' ? { error: '合成：模拟上游查询失败' } : {}),
      };
    },
  };
}

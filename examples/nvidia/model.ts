import { z, type Recipe } from '@flow-kitchen/sdk';
export const NT_URL =
  'https://www.sec.gov/Archives/edgar/data/1045810/000104581026000095/q3fy27nt10-q.htm';
export const SUBMISSIONS_URL = 'https://data.sec.gov/submissions/CIK0001045810.json';
export const Input = z.object({ cik: z.string().regex(/^\d{10}$/), period: z.iso.date() }).strict();
export const Filing = z.object({
  form: z.enum(['10-Q', 'NT 10-Q']),
  period: z.string(),
  filingDate: z.iso.date(),
  acceptedAt: z.iso.datetime(),
  accession: z.string(),
  url: z.url(),
});
export const Feed = z.object({
  available: z.boolean(),
  complete: z.boolean(),
  observedAt: z.iso.datetime(),
  sourceUrl: z.url(),
  synthetic: z.boolean(),
  records: z.array(Filing),
  error: z.string().optional(),
});
export type FilingFeed = z.infer<typeof Feed>;
export const Assessment = z.object({
  status: z.enum([
    'waiting',
    'extension_declared',
    'filed_on_time',
    'filed_late',
    'overdue',
    'unable_to_determine',
  ]),
  message: z.string(),
  company: z.string(),
  cik: z.string(),
  period: z.string(),
  deadline: z.string(),
  deadlineBasis: z.string(),
  asOf: z.string(),
  observedAt: z.string(),
  synthetic: z.boolean(),
  sourceUrl: z.string(),
  accession: z.string().nullable(),
  filingDate: z.string().nullable(),
  evidence: z.array(Filing),
});
export const recipe: Recipe = {
  kind: 'recipe',
  id: 'deadline-monitor',
  version: 1,
  title: '预期事件是否按时发生',
  method:
    '明确对象、目标期间、原期限和本次监测期限，读取可信记录。只接受匹配对象与期间的完成事件；辨认延期通知。期限未到保留等待状态，到期仍无记录则标记逾期；后来完成则更新为补交。来源失败、不完整或过期时无法判断，不把未知当作未发生。将结论和证据交付到用户绑定的目标。',
  parameters: [
    {
      key: 'company',
      label: '监测哪个对象？',
      description: '公司或事件的名称。',
      type: 'text',
      required: true,
    },
    {
      key: 'cik',
      label: '对象的 SEC CIK 是什么？',
      description: '10 位 SEC 公司标识；换到其他领域时由该领域 Recipe 定义标识。',
      type: 'text',
      required: true,
    },
    {
      key: 'period',
      label: '目标报告期间是哪一天结束？',
      description: '明确本期；不能用最近找到的旧报告代替。',
      type: 'date',
      required: true,
    },
    {
      key: 'originalDeadline',
      label: '原始期限是什么？',
      description: '包含时区偏移的 ISO 时间，区分按期和补交。',
      type: 'datetime',
      required: true,
    },
    {
      key: 'deadline',
      label: '本次检查采用哪个截止时间？',
      description: '如有延期，可绑定新的明确监测期限。需要确认，LLM 不推算法律期限。',
      type: 'datetime',
      required: true,
    },
    {
      key: 'deadlineBasis',
      label: '期限依据是什么？',
      description: '记录公告、规则或业务约定，以及使用者确认的解释。',
      type: 'text',
      required: true,
    },
  ],
  slots: [
    {
      key: 'filings',
      kind: 'source',
      contract: 'filing-feed/v1',
      description: '提供可追溯的申报记录。可以绑定实时 SEC 或历史快照。',
    },
    {
      key: 'delivery',
      kind: 'sink',
      contract: 'assessment/v1',
      description: '接收结论和证据；宿主可以实现数据库、通知或业务系统。',
    },
  ],
  examples: ['账款未到账不是付款失败的证明；先检查数据完整性。'],
  qualityRules: [
    '证据不足时输出无法判断',
    '历史运行只使用当时已知的数据',
    '披露时间异常不等同于公司财务异常',
  ],
};
export const todayValues = {
  company: 'NVIDIA',
  cik: '0001045810',
  period: '2026-10-25',
  originalDeadline: '2026-12-04T17:30:00-05:00',
  deadline: '2026-12-09T17:30:00-05:00',
  deadlineBasis:
    'Demo 监测约定，需用户确认：2026-12-04 Form 12b-25 声明拟在延期窗口内提交；采用 12 月 9 日 17:30 America/New_York 为检查截止。依据：' +
    NT_URL,
};
export const statusLabels: Record<string, string> = {
  waiting: '等待提交',
  extension_declared: '已声明延期 · 等待补交',
  filed_on_time: '已按期提交',
  filed_late: '已补交',
  overdue: '超过监测期限仍未找到',
  unable_to_determine: '证据不足，无法判断',
};

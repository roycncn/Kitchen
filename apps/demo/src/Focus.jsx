import { Logout } from './Logout.js';
import './focus.css';
import React from 'react';
/* ===================== 模拟数据（与 UI 分离） ===================== */
const KM = {
  prompt:
    '监控 12 月 9 日当地时间 NVIDIA 是否发声明或补交信息，同时看 NVIDIA 的分钟线有没有异动，有变化发一个 webhook。',
  webhook: 'https://hooks.example.com/kitchen-demo/nvda',
  closes: [
    140.52, 140.6, 140.48, 140.55, 140.71, 140.66, 140.8, 140.74, 140.69, 140.83, 140.9, 140.95,
    140.86, 141.2, 141.65, 141.88, 142.1, 144.09, 143.7, 143.95, 143.62, 143.8, 143.55, 143.71,
    143.6, 143.48, 143.66, 143.52, 143.58, 143.44, 143.5,
  ],
  vols: [
    318, 342, 301, 355, 377, 340, 362, 331, 349, 388, 402, 371, 366, 410, 452, 498, 521, 1284, 962,
    811, 744, 702, 655, 630, 598, 571, 560, 545, 532, 520, 515,
  ],
  aIdx: 17,
  steps: [
    ['16:30:01', 'run_started', '回看 09:30–16:30 ET，之后持续观察'],
    ['16:30:04', 'action_finished', '官方新闻室 · 无新声明'],
    ['16:30:07', 'artifact_updated', 'SEC EDGAR · 8-K（16:05 ET）'],
    ['16:30:10', 'artifact_updated', 'FMP · 390 根分钟线'],
    ['16:30:12', 'source_added', '新增 Example Wire · 09:12 报道'],
    ['16:30:13', 'artifact_updated', '异动规则 · 14:37 ET 命中'],
  ],
};
const SRC = [
  {
    id: 'newsroom',
    name: '官方新闻室',
    meta: '公司声明 · 每 60 秒检查',
    why: '判断公司是否发了声明',
  },
  { id: 'sec', name: 'SEC EDGAR', meta: '官方申报 · 实时', why: '判断 10-Q 是否补交' },
  { id: 'fmp', name: 'FMP 分钟行情', meta: '行情 · 延迟 15 分钟', why: '识别分钟线异动' },
  { id: 'ir', name: '公司 IR 镜像', meta: '申报备用 · 延迟约 5 分钟', why: 'SEC 失败时顶上' },
  {
    id: 'wire',
    name: 'Example Wire',
    meta: '第三方新闻 · 只能作线索',
    why: '帮助发现线索，不能当公司声明',
  },
  { id: 'alt', name: '备用行情源', meta: '行情备用 · 量能口径不同', why: 'FMP 中断时顶上' },
];
const srcOf = (id) => SRC.find((x) => x.id === id) || SRC[0];
const TONE = {
  ok: { bg: '#E6F0E9', fg: '#24573E' },
  warn: { bg: '#FBF0D9', fg: '#7A4E00' },
  bad: { bg: '#F8E4DF', fg: '#9A3324' },
  info: { bg: '#E4ECF5', fg: '#284F7A' },
  idle: { bg: '#EEEFEB', fg: '#4A4F49' },
};
function st(t, label) {
  return { t: t, label: label, bg: TONE[t].bg, fg: TONE[t].fg };
}
function card(kind, p) {
  return { who: 'card', kind: kind, p: p || '' };
}

function presetState(scn) {
  const base = {
    scenario: scn,
    tz: null,
    r: 0,
    running: false,
    webhookInput: '',
    webhook: '',
    enabled: false,
    src: { newsroom: true, sec: true, fmp: true, ir: false, wire: false, alt: false },
    wireDecision: null,
    dl: { move: 'idle', disc: 'idle', q: 'idle' },
    clock: '16:30',
    has10q: false,
    view: 'result',
    sel: null,
    fb: null,
    scope: 'dish',
    runB: false,
    ver: 'v1',
    sec: 'ok',
    fmp: 'ok',
    draft: '',
    pop: null,
    mention: false,
    mq: '',
    zoom: 1,
    t1: 1.0,
    t5: 2.0,
    tv: 3,
    runC: null,
    counter: false,
    evalRun: false,
    recipeSaved: false,
    extra: [],
    messages: [
      { who: 'user', text: KM.prompt },
      {
        who: 'agent',
        text: '明白。我会盯公司声明、10-Q 补交和分钟线异动，有变化就通知你。\n数据源我选了下面三个，可以用 @ 增减。',
      },
      card('start'),
    ],
  };
  const doneMsgs = [
    { who: 'user', text: KM.prompt },
    { who: 'agent', text: '已按纽约时间开始。结果在左边。' },
    card('wire'),
    card('done'),
  ];
  const done = { tz: 'ET', r: 6, messages: doneMsgs };
  if (scn === 'correct')
    return Object.assign(base, done, {
      sel: 'news',
      messages: doneMsgs.concat([card('item', 'news')]),
    });
  if (scn === 'failure')
    return Object.assign(base, done, {
      webhook: KM.webhook,
      webhookInput: KM.webhook,
      enabled: true,
      sec: 'failed',
      fmp: 'stale',
      wireDecision: 'keep',
      dl: { move: 'sent', disc: 'failed', q: 'idle' },
      extra: [
        ['16:20:14', 'source_failed', 'SEC EDGAR · HTTP 503'],
        ['16:30:10', 'source_stale', 'FMP · 最后有效分钟 15:48'],
        ['16:31:02', 'delivery_sent', '行情异动 → 200'],
        ['16:31:03', 'delivery_failed', '披露观察 → 502'],
      ],
      messages: doneMsgs.concat([card('fail', 'sec')]),
    });
  if (scn === 'expert')
    return Object.assign(base, done, {
      webhook: KM.webhook,
      webhookInput: KM.webhook,
      enabled: true,
      runB: true,
      ver: 'v2',
      fb: 'accepted',
      scope: 'recipe',
      view: 'flow',
      sel: 'move',
      wireDecision: 'keep',
      dl: { move: 'sent', disc: 'sent', q: 'idle' },
      extra: [['16:41:02', 'run_finished', '修正试跑 · 09:12 报道 → 第三方']],
      messages: doneMsgs.concat([
        { who: 'user', text: '这不是公司自己的声明。', ctx: '09:12 报道' },
        card('fix'),
        card('tune'),
      ]),
    });
  return base;
}

export default class Focus extends React.Component {
  constructor(props) {
    super(props);
    this.state = presetState((props && props.startScenario) || 'intake');
    this.timer = null;
    this.t2 = null;
    this.chatEl = null;
    this.lastLen = 0;
  }
  componentWillUnmount() {
    if (this.timer) clearInterval(this.timer);
    if (this.t2) clearTimeout(this.t2);
  }
  componentDidUpdate() {
    try {
      const n = this.state.messages.length;
      if (this.chatEl && n !== this.lastLen) {
        this.chatEl.scrollTop = this.chatEl.scrollHeight;
        this.lastLen = n;
      }
    } catch (e) {}
  }
  say(list, extra) {
    this.setState(Object.assign({ messages: this.state.messages.concat(list) }, extra || {}));
  }
  log(type, text) {
    return this.state.extra.concat([
      [this.state.clock + ':5' + (this.state.extra.length % 10), type, text],
    ]);
  }
  load(scn) {
    if (this.timer) clearInterval(this.timer);
    if (this.t2) clearTimeout(this.t2);
    this.setState(presetState(scn));
  }
  open(kind, p, extra, pre) {
    const ms = this.state.messages;
    const last = ms[ms.length - 1];
    const same = last && last.who === 'card' && last.kind === kind && last.p === (p || '');
    this.setState(
      Object.assign(
        {
          messages: ms.concat((pre || []).concat(same ? [] : [card(kind, p)])),
          pop: null,
          mention: false,
        },
        extra || {},
      ),
    );
  }
  hasSrc(id) {
    const s = this.state;
    if (id === 'wire') return s.src.wire || (s.r >= 5 && s.wireDecision !== 'drop');
    return !!s.src[id];
  }

  toggleSrc(id, on) {
    const src = Object.assign({}, this.state.src);
    src[id] = on;
    const patch = { src: src };
    if (id === 'wire') patch.wireDecision = on ? 'keep' : 'drop';
    this.setState(patch);
  }
  pickMention(id) {
    const s = this.state;
    const src = Object.assign({}, s.src);
    src[id] = true;
    this.setState({
      draft: s.draft.replace(/@([^\s@]*)$/, '@' + srcOf(id).name + ' '),
      mention: false,
      mq: '',
      src: src,
      wireDecision: id === 'wire' ? 'keep' : s.wireDecision,
    });
  }
  startRun() {
    const s = this.state;
    if (!s.tz || s.running || s.r > 0) return;
    const v = (s.webhookInput || '').trim();
    const patch = { running: true, r: 1 };
    if (v.indexOf('https://') === 0) patch.webhook = v;
    this.say([{ who: 'agent', text: '开始了。结果会陆续出现在左边。' }], patch);
    this.timer = setInterval(() => {
      const r = this.state.r + 1;
      if (r === 5) {
        this.say([card('wire')], { r: r });
        return;
      }
      if (r >= 6) {
        clearInterval(this.timer);
        this.timer = null;
        this.say([card('done')].concat(this.state.webhook ? [card('send')] : []), {
          r: 6,
          running: false,
        });
      } else this.setState({ r: r });
    }, 700);
  }
  saveWebhook() {
    const v = (this.state.webhookInput || '').trim();
    if (v.indexOf('https://') !== 0) {
      this.say([{ who: 'agent', text: '需要一个 https 地址。可以点“用示例”。' }]);
      return;
    }
    this.open('send', '', { webhook: v });
  }
  enableDelivery() {
    const s = this.state;
    const dl = { move: 'sent', disc: 'sent', q: s.has10q ? 'sent' : 'idle' };
    this.say([{ who: 'agent', text: '已发送。之后有新变化会自动通知；重新分析不会重复发送。' }], {
      enabled: true,
      dl: dl,
      extra: this.log('delivery_sent', '2 条通知 → 200'),
    });
  }
  advanceClock() {
    const s = this.state;
    const dl = Object.assign({}, s.dl);
    if (s.enabled) dl.q = 'sent';
    this.say(
      [
        {
          who: 'agent',
          text:
            '17:42 ET，目标季度的 10-Q 出现了。' +
            (s.enabled ? '已通知你。' : '通知先保留，等你配置 webhook。'),
        },
      ],
      {
        clock: '17:45',
        has10q: true,
        dl: dl,
        sel: '10q',
        view: 'result',
        extra: s.extra.concat([['17:44:30', 'artifact_updated', 'SEC EDGAR · 10-Q（17:42 ET）']]),
      },
    );
  }
  complain() {
    this.open('fix', '', { fb: 'located', sel: 'news', view: 'result' }, [
      { who: 'user', text: '这不是公司自己的声明。', ctx: '09:12 报道' },
    ]);
  }
  rerunB() {
    this.setState({ fb: 'rerunning' });
    this.t2 = setTimeout(() => {
      this.say([{ who: 'agent', text: '试跑完成：09:12 的报道改判为第三方线索，其他结果不变。' }], {
        fb: 'compared',
        runB: true,
        pop: 'compare',
        extra: this.log('run_finished', '修正试跑 · 09:12 报道 → 第三方'),
      });
    }, 1200);
  }
  acceptB() {
    const s = this.state;
    this.say(
      [
        {
          who: 'agent',
          text:
            '已采用，左边的结果已更新。' +
            (s.scope === 'recipe'
              ? '同时已向通用方法提交建议，专家审阅后才会影响其他任务。'
              : '只改了这一次任务。') +
            (s.dl.disc === 'sent' ? '\n之前发出的那条通知不会自动重发。' : ''),
        },
      ],
      { fb: 'accepted', ver: 'v2', pop: null, view: 'result' },
    );
  }
  recover(src, how) {
    const s = this.state;
    const patch = {};
    const text = {
      retry:
        src === 'sec'
          ? '重试成功：16:20 之后没有新申报，缺口补上了。'
          : '重试成功：缺的分钟线补齐了，没有新异动。',
      switch:
        src === 'sec'
          ? '已换用 @公司 IR 镜像 继续观察。'
          : '已换用 @备用行情源。它的量能口径不同，异动判断可能略有差别。',
      snapshot:
        src === 'sec'
          ? '好，先按 16:20 之前的数据。之后那段仍标为“无法判断”。'
          : '好，先按 15:48 之前的数据。之后那段仍标为“无法判断”。',
    }[how];
    patch[src] = how === 'retry' ? 'ok' : how === 'switch' ? 'switched' : 'snapshot';
    if (how === 'switch') {
      const sr = Object.assign({}, s.src);
      sr[src === 'sec' ? 'ir' : 'alt'] = true;
      patch.src = sr;
    }
    patch.extra = this.log(
      how === 'switch' ? 'source_switched' : 'action_' + how,
      src === 'sec' ? 'SEC EDGAR' : 'FMP',
    );
    this.say([{ who: 'agent', text: text }], patch);
  }
  setDl(id, v, msg, type) {
    const dl = Object.assign({}, this.state.dl);
    dl[id] = v;
    this.say([{ who: 'agent', text: msg }], { dl: dl, extra: this.log(type, '披露观察') });
  }
  triggered() {
    const s = this.state;
    return (1.4 >= s.t1 || 2.29 >= s.t5) && 3.41 >= s.tv;
  }
  runDebug() {
    const trig = this.triggered();
    this.say(
      [
        {
          who: 'agent',
          text:
            '试跑完成：按新规则，14:37 ' + (trig ? '仍然触发。' : '不再触发。') + '原结果没有动。',
        },
      ],
      {
        runC: { trig: trig, ver: this.state.ver },
        extra: this.log('run_finished', '规则试跑 · 14:37 ' + (trig ? '触发' : '不触发')),
      },
    );
  }

  route(raw) {
    const s = this.state;
    const text = (raw || '').trim();
    if (!text) return;
    const ids = SRC.filter((x) => text.indexOf('@' + x.name) >= 0).map((x) => x.id);
    const um = { who: 'user', text: text };
    const clear = { draft: '', mention: false };
    if (ids.length) {
      const src = Object.assign({}, s.src);
      ids.forEach((id) => {
        src[id] = true;
      });
      this.say(
        [
          um,
          {
            who: 'agent',
            text:
              '已加入 ' +
              ids.map((id) => srcOf(id).name).join('、') +
              '。' +
              (s.r >= 6 ? '从下一次检查开始使用。' : '') +
              (ids.indexOf('wire') >= 0 ? '\n第三方新闻只作线索，不会当作公司声明。' : ''),
          },
        ],
        Object.assign({}, clear, {
          src: src,
          wireDecision: ids.indexOf('wire') >= 0 ? 'keep' : s.wireDecision,
        }),
      );
      return;
    }
    if (text.indexOf('找') >= 0 && text.indexOf('数据') >= 0) {
      this.open('find', '', clear, [um]);
      return;
    }
    if (text.indexOf('为什么') >= 0 || text.indexOf('异动') >= 0) {
      if (s.r < 6) {
        this.say([um, { who: 'agent', text: '还没有识别到异动。' }], clear);
        return;
      }
      this.open('move', '', Object.assign({}, clear, { sel: 'move', view: 'result' }), [um]);
      return;
    }
    if (text.indexOf('不是') >= 0 || text.indexOf('不对') >= 0) {
      if (s.r < 5) {
        this.say([um, { who: 'agent', text: '还没有可以指认的结果。' }], clear);
        return;
      }
      if (s.ver === 'v2') {
        this.say(
          [
            um,
            {
              who: 'agent',
              text: '09:12 那条已经改判为第三方线索。别处不对的话，在左边点那一条。',
            },
          ],
          clear,
        );
        return;
      }
      this.setState(clear);
      this.complain();
      return;
    }
    this.say(
      [
        um,
        {
          who: 'agent',
          text: '（演示未接入模型）可以试试：在左边点任意一条结果，或输入 @ 添加数据源。',
        },
      ],
      clear,
    );
  }

  pendingList() {
    const s = this.state;
    const out = [];
    const done = s.r >= 6;
    if (!s.tz) out.push({ text: '确认时间口径', go: () => this.open('start') });
    if (s.fb === 'located') out.push({ text: '确认修正并试跑', go: () => this.open('fix') });
    if (s.fb === 'compared')
      out.push({ text: '决定是否采用修正', go: () => this.setState({ pop: 'compare' }) });
    if (s.sec === 'failed')
      out.push({ text: 'SEC 查询失败，选择怎么处理', go: () => this.open('fail', 'sec') });
    if (s.fmp === 'stale')
      out.push({ text: '行情数据中断，选择怎么处理', go: () => this.open('fail', 'fmp') });
    if (s.dl.disc === 'failed')
      out.push({ text: '一条通知发送失败', go: () => this.open('dl', 'disc') });
    if (s.dl.disc === 'unknown')
      out.push({ text: '一条通知是否送达待核实', go: () => this.open('dl', 'disc') });
    if (done && s.wireDecision === null && !s.src.wire)
      out.push({ text: '确认 AI 新增的数据源', go: () => this.open('wire') });
    if (done && !s.webhook)
      out.push({ text: '补上 webhook，结果已保留', go: () => this.open('webhook') });
    if (done && s.webhook && !s.enabled)
      out.push({ text: '预览并发送通知', go: () => this.open('send') });
    return out;
  }
  srcState(id) {
    const s = this.state,
      R = s.r;
    if (id === 'wire')
      return s.wireDecision === 'drop' ? st('idle', '下次不用') : st('ok', '1 条线索');
    const need = { newsroom: 2, sec: 3, fmp: 4, ir: 0, alt: 0 }[id];
    if (R < need || R === 0) return st('idle', '待读取');
    if (id === 'newsroom') return st('ok', '无新声明');
    if (id === 'sec')
      return s.sec === 'failed'
        ? st('bad', '16:20 起失败')
        : s.sec === 'switched'
          ? st('idle', '已停用')
          : s.sec === 'snapshot'
            ? st('warn', '只到 16:20')
            : st('ok', s.has10q ? '10-Q 已出现' : '1 份 8-K');
    if (id === 'fmp')
      return s.fmp === 'stale'
        ? st('warn', '停在 15:48')
        : s.fmp === 'switched'
          ? st('idle', '已停用')
          : s.fmp === 'snapshot'
            ? st('warn', '只到 15:48')
            : st('ok', '延迟 15 分钟');
    return st('ok', '备用 · 使用中');
  }
  dlState() {
    const s = this.state;
    const v = [s.dl.move, s.dl.disc].concat(s.has10q ? [s.dl.q] : []);
    if (!s.webhook) return st('idle', '未配置');
    if (!s.enabled) return st('warn', '待发送');
    if (v.indexOf('failed') >= 0) return st('bad', '1 条失败');
    if (v.indexOf('unknown') >= 0) return st('warn', '待核实');
    if (v.indexOf('idle') >= 0) return st('warn', '1 条待发送');
    return st('ok', '已发送 ' + v.length + ' 条');
  }
  openDl() {
    const s = this.state;
    if (!s.webhook) this.open('webhook');
    else if (s.dl.disc === 'failed' || s.dl.disc === 'unknown') this.open('dl', 'disc');
    else this.open('send');
  }
  headline() {
    const s = this.state;
    if (s.r === 0) return '还没有结果。在右边确认时间口径后开始。';
    if (s.running) return '正在读取…';
    if (s.has10q) return '17:42 ET，目标季度的 10-Q 已补交。';
    if (s.sec === 'failed')
      return '16:20 ET 之后 SEC 查询失败，这段时间是否补交无法判断——不等于没有发生。';
    if (s.ver === 'v2')
      return '目标 10-Q 还没出现。官方渠道只有一份 8-K；09:12 的报道来自第三方，只作线索。';
    return '目标 10-Q 还没出现：16:05 的 8-K 不是它。另有一条 09:12 的公司声明称将延期。';
  }

  buildCard(m) {
    const s = this.state,
      R = s.r,
      v2 = s.ver === 'v2';
    const accent = this.props.accent ?? '#2F6B4F';
    const B = (label, go, primary, disabled) => ({
      label: label,
      go: go,
      disabled: !!disabled,
      bg: primary ? accent : '#FFFFFF',
      fg: primary ? '#FFFFFF' : '#1B1D1A',
      border: primary ? accent : '#C9CBC3',
      weight: primary ? '600' : '400',
    });
    const CH = (label, desc, go, on) => ({
      label: label,
      desc: desc,
      go: go,
      pressed: on ? 'true' : 'false',
      border: on ? '#1B1D1A' : '#C9CBC3',
      bg: on ? '#F3F6F1' : '#FFFFFF',
    });
    const L = (text, t) => ({
      text: text,
      bg: t === '-' ? '#F8E4DF' : t === '+' ? '#E6F0E9' : '#FFFFFF',
      fg: t === '-' ? '#7E2A1D' : t === '+' ? '#1D4A33' : '#1B1D1A',
    });
    const c = {
      title: '',
      s: null,
      border: '#E2E3DD',
      text: '',
      note: '',
      lines: [],
      rules: [],
      choices: [],
      buttons: [],
      pre: '',
      input: false,
    };
    const k = m.kind,
      p = m.p;

    if (k === 'start') {
      const started = R > 0;
      c.title = '“当地时间”按哪个时区？';
      c.border = s.tz ? '#E2E3DD' : '#E8D9B0';
      c.text = '两者相差 3 小时，会改变哪些记录算 12 月 9 日。';
      c.choices = [
        CH('纽约交易所时间', '和行情时间一致', () => this.setState({ tz: 'ET' }), s.tz === 'ET'),
        CH('加州总部时间', '和公司发布习惯一致', () => this.setState({ tz: 'PT' }), s.tz === 'PT'),
      ];
      c.input = !started;
      if (started) c.s = st('ok', '已开始');
      else c.buttons = [B('开始', () => this.startRun(), true, !s.tz)];
    } else if (k === 'find') {
      c.title = '我建议的数据源';
      c.text = '按你的三个目标来选。点一下可以启用或停用。';
      c.choices = SRC.map((x) => {
        const on = this.hasSrc(x.id);
        return CH((on ? '✓ ' : '+ ') + x.name, x.why, () => this.toggleSrc(x.id, !on), on);
      });
    } else if (k === 'wire') {
      c.title = '我在运行中多用了一个数据源';
      c.s =
        s.wireDecision === 'keep'
          ? st('ok', '保留')
          : s.wireDecision === 'drop'
            ? st('idle', '下次不用')
            : null;
      c.border = s.wireDecision === null ? '#E8D9B0' : '#E2E3DD';
      c.text =
        '为了核对“延期”的说法，我读了 Example Wire（第三方新闻）。它不在你开始时的数据源里。';
      if (s.wireDecision === null)
        c.buttons = [
          B('保留', () => this.setState({ wireDecision: 'keep' }), true),
          B('以后不用', () => this.setState({ wireDecision: 'drop' })),
        ];
    } else if (k === 'source') {
      const x = srcOf(p);
      const on = this.hasSrc(p);
      const ss = on ? this.srcState(p) : st('idle', '未启用');
      c.title = '@' + x.name;
      c.s = ss;
      c.text = x.meta + '。用来' + x.why + '。';
      if (p === 'sec' && s.sec === 'failed')
        c.buttons = [B('处理失败', () => this.open('fail', 'sec'), true)];
      else if (p === 'fmp' && s.fmp === 'stale')
        c.buttons = [B('处理中断', () => this.open('fail', 'fmp'), true)];
      else c.buttons = [B(on ? '停用' : '启用', () => this.toggleSrc(p, !on))];
    } else if (k === 'done') {
      c.title = '第一轮结果';
      c.text =
        this.headline() +
        (R >= 6 && s.sec !== 'failed' ? '\n14:37 分钟线有一次异动。' : '') +
        '\n我会继续观察到 23:59 ET。';
      if (!s.webhook) c.buttons.push(B('补上 webhook', () => this.open('webhook'), true));
      if (!s.has10q && s.sec !== 'failed')
        c.buttons.push(B('演示：快进到 17:45', () => this.advanceClock()));
    } else if (k === 'item') {
      if (p === 'news') {
        c.title = '09:12 · Example Wire 报道';
        c.s = v2 ? st('idle', '第三方 · 线索') : st('info', '公司声明');
        c.text =
          '“NVIDIA 表示将延期提交季度报告”\n' +
          (v2
            ? '来源不是公司渠道，所以只作线索。'
            : '我把它算作公司声明，因为标题里有“NVIDIA 表示”。') +
          '\nhttps://news.example.com/demo/nvda-1209';
        if (!v2) c.buttons = [B('这不是公司自己的声明', () => this.complain())];
      } else if (p === '8k') {
        c.title = '16:05 · SEC 8-K';
        c.s = st('info', '不是目标 10-Q');
        c.text =
          '8-K 是临时报告，不是季度报告，也不含目标季度（截至 2026-10-25）的报表，所以不算补交。\nhttps://sec.example.gov/demo/nvda-8k-1209';
      } else {
        c.title = '17:42 · SEC 10-Q';
        c.s = st('ok', '已补交');
        c.text =
          '表单是 10-Q，报告期间截至 2026-10-25，申报人是 NVIDIA——三项都对上了。\nhttps://sec.example.gov/demo/nvda-10q-1209';
      }
    } else if (k === 'move') {
      c.title = '14:37 为什么算异动';
      c.lines = [
        L('1 分钟  142.10 → 144.09   +1.40%   阈值 1%'),
        L('5 分钟  140.86 → 144.09   +2.29%   阈值 2%'),
        L('成交量  128.4 万 ÷ 前 20 分钟均量 37.7 万 = 3.41 倍   阈值 3 倍'),
      ];
      c.text = '涨幅和量能同时达标才触发。它比 16:05 的 8-K 早 88 分钟，我只记录时间，不推断因果。';
      c.buttons = [B('调整规则', () => this.open('tune'))];
    } else if (k === 'tune') {
      const mk = (key, vals, lab, unit) => ({
        label: lab,
        opts: vals.map((v) => ({
          label: unit === '%' ? v.toFixed(1) + '%' : v + ' 倍',
          pressed: s[key] === v ? 'true' : 'false',
          bg: s[key] === v ? '#1B1D1A' : '#FFFFFF',
          fg: s[key] === v ? '#FFFFFF' : '#1B1D1A',
          border: s[key] === v ? '#1B1D1A' : '#C9CBC3',
          go: () => {
            const o = {};
            o[key] = v;
            this.setState(o);
          },
        })),
      });
      const trig = this.triggered();
      c.title = '调整异动规则';
      c.rules = [
        mk('t1', [1.0, 1.5], '1 分钟涨跌', '%'),
        mk('t5', [2.0, 2.5], '5 分钟涨跌', '%'),
        mk('tv', [3, 4], '量能倍数', 'x'),
      ];
      c.text = '按这组规则，14:37 ' + (trig ? '仍然触发。' : '不再触发，那条通知也不会产生。');
      c.buttons = [B('用原数据试跑', () => this.runDebug(), true)];
      if (s.runC)
        c.buttons = c.buttons.concat([
          B('比较结果', () => this.setState({ pop: 'compare' })),
          B('整理为可复用方法', () => this.setState({ pop: 'recipe' })),
        ]);
      c.note = '试跑用 16:30 保存的数据：不重新抓取，不发通知，原结果保留。';
    } else if (k === 'fix') {
      const fb = s.fb;
      c.title = '问题出在“来源分类”这条规则';
      c.s =
        fb === 'rerunning'
          ? st('info', '试跑中…')
          : fb === 'compared'
            ? st('warn', '待你决定')
            : fb === 'accepted'
              ? st('ok', '已采用')
              : fb === 'discarded'
                ? st('idle', '未采用')
                : null;
      c.border = fb === 'located' || fb === 'compared' ? '#E8D9B0' : '#E2E3DD';
      c.lines = [
        L('- 标题里有“NVIDIA 表示” → 公司声明', '-'),
        L('+ 只有公司新闻室、IR、公司本人的 SEC 记录 → 公司声明', '+'),
        L('+ 其他来源 → 只作线索', '+'),
      ];
      c.text = '会改变：09:12 报道的判断，以及披露结论。';
      if (fb === 'located') {
        c.choices = [
          CH(
            '只改这次任务',
            '不影响别的任务',
            () => this.setState({ scope: 'dish' }),
            s.scope === 'dish',
          ),
          CH(
            '同时建议修改通用方法',
            '专家审阅后才生效',
            () => this.setState({ scope: 'recipe' }),
            s.scope === 'recipe',
          ),
        ];
        c.buttons = [B('用原数据试跑', () => this.rerunB(), true)];
        c.note = '试跑不重新抓取，不发通知，原结果保留。';
      }
      if (fb === 'compared')
        c.buttons = [B('看前后对比', () => this.setState({ pop: 'compare' }), true)];
      if (fb === 'accepted')
        c.buttons = [B('整理为可复用方法', () => this.setState({ pop: 'recipe' }))];
    } else if (k === 'fail') {
      const isSec = p === 'sec';
      const cur = isSec ? s.sec : s.fmp;
      const open = cur === 'failed' || cur === 'stale';
      c.title = isSec ? 'SEC 从 16:20 起查询失败' : '行情数据停在 15:48';
      c.s = open ? null : st('ok', '已处理');
      c.border = open ? '#E9C3B9' : '#E2E3DD';
      c.text = isSec
        ? '之后是否补交：无法判断，不是“没有发生”。16:20 之前的结果和其他数据源不受影响。'
        : '之后有没有异动：无法判断。14:37 的异动和披露结果不受影响。';
      if (open)
        c.choices = [
          CH('重试', '再读一次', () => this.recover(p, 'retry'), false),
          CH(
            '换数据源',
            isSec ? '@公司 IR 镜像' : '@备用行情源',
            () => this.recover(p, 'switch'),
            false,
          ),
          CH('先按已有数据', '缺口保持“无法判断”', () => this.recover(p, 'snapshot'), false),
        ];
    } else if (k === 'webhook') {
      c.title = '通知发到哪里？';
      if (s.webhook) {
        c.s = st('ok', '已保存');
        c.text = s.webhook;
      } else {
        c.text = '结果已经保留，填好后先给你预览再发送。';
        c.input = true;
        c.buttons = [B('保存', () => this.saveWebhook(), true)];
      }
    } else if (k === 'send') {
      c.title = '发送前预览';
      c.s = s.enabled ? st('ok', '已发送') : null;
      c.pre =
        'POST ' +
        (s.webhook || KM.webhook) +
        '\n\n1. 行情异动 · 14:37 ET · 5 分钟 +2.29%，量 3.41 倍\n2. 披露观察 · ' +
        (v2
          ? '8-K 不是目标 10-Q；09:12 第三方报道仅作线索'
          : '公司声明将延期（09:12）；8-K 不是目标 10-Q') +
        (s.has10q ? '\n3. 10-Q 已补交 · 17:42 ET' : '');
      if (!s.enabled) c.buttons = [B('确认发送', () => this.enableDelivery(), true, !s.webhook)];
    } else if (k === 'dl') {
      const v = s.dl[p];
      c.title = '通知“披露观察”';
      c.s =
        v === 'failed'
          ? st('bad', '发送失败')
          : v === 'unknown'
            ? st('warn', '送达待核实')
            : st('ok', '已送达');
      c.border = v === 'sent' ? '#E2E3DD' : '#E9C3B9';
      if (v === 'failed') {
        c.text = '对方返回 502。分析结果不受影响，另一条通知已送达。';
        c.buttons = [
          B(
            '重试',
            () =>
              this.setDl(
                p,
                'unknown',
                '重试超时了，对方可能已经收到。为避免重复通知，我不会自动再试。',
                'delivery_unknown',
              ),
            true,
          ),
        ];
      } else if (v === 'unknown') {
        c.text = '重试超时，对方可能已经收到。为避免重复通知，不会自动再试。';
        c.buttons = [
          B(
            '核实是否送达',
            () =>
              this.setDl(
                p,
                'sent',
                '核实过了：对方在重试那次已经收到，不再重发。',
                'delivery_confirmed',
              ),
            true,
          ),
        ];
      } else c.text = '已确认送达。';
    }
    return Object.assign(c, {
      hasS: !!c.s,
      s: c.s || st('idle', ''),
      hasText: !!c.text,
      hasNote: !!c.note,
      hasLines: c.lines.length > 0,
      hasRules: c.rules.length > 0,
      hasChoices: c.choices.length > 0,
      hasButtons: c.buttons.length > 0,
      hasPre: !!c.pre,
      hasInput: c.input,
    });
  }

  flow() {
    const s = this.state,
      R = s.r;
    const W = 160,
      H = 60;
    const N = [];
    const addSrc = (id, y, dashed) => {
      const x = srcOf(id);
      N.push({ id: 'src:' + id, name: x.name, x: 0, y: y, s: this.srcState(id), dashed: !!dashed });
    };
    addSrc('newsroom', 30);
    addSrc(s.sec === 'switched' ? 'ir' : 'sec', 110);
    if (this.hasSrc('wire')) addSrc('wire', 190, !s.src.wire);
    addSrc(s.fmp === 'switched' ? 'alt' : 'fmp', 270);
    const disc =
      R < 3
        ? st('idle', '待判断')
        : s.sec === 'failed'
          ? st('bad', '部分无法判断')
          : s.has10q
            ? st('ok', '10-Q 已补交')
            : st('info', '10-Q 待核实');
    const move = R < 6 ? st('idle', '待判断') : st('info', '14:37 命中');
    N.push({ id: 'disc', name: '披露判断', x: 255, y: 110, s: disc });
    N.push({ id: 'move', name: '异动规则', x: 255, y: 270, s: move });
    N.push({ id: 'sink', name: 'webhook', x: 510, y: 190, s: this.dlState() });
    const E = [];
    N.forEach((n) => {
      if (n.id.indexOf('src:') === 0)
        E.push([n, n.id === 'src:fmp' || n.id === 'src:alt' ? 'move' : 'disc']);
    });
    const by = {};
    N.forEach((n) => {
      by[n.id] = n;
    });
    E.push([by.disc, 'sink']);
    E.push([by.move, 'sink']);
    const segs = [];
    E.forEach((e) => {
      const a = e[0],
        b = by[e[1]];
      const t = a.s.t;
      const col =
        t === 'bad' ? '#C0533F' : t === 'warn' ? '#C9973A' : t === 'idle' ? '#D6D8D1' : '#3E423C';
      const x1 = a.x + W,
        y1 = a.y + H / 2,
        x2 = b.x,
        y2 = b.y + H / 2,
        mx = Math.round((x1 + x2) / 2);
      segs.push({ x: x1, y: y1 - 1, w: mx - x1, h: 2, c: col });
      segs.push({ x: mx - 1, y: Math.min(y1, y2) - 1, w: 2, h: Math.abs(y2 - y1) + 2, c: col });
      segs.push({ x: mx, y: y2 - 1, w: x2 - mx, h: 2, c: col });
    });
    const nodes = N.map((n) => {
      const sel = s.sel === n.id;
      const go = () => {
        if (n.id.indexOf('src:') === 0) this.open('source', n.id.slice(4), { sel: n.id });
        else if (n.id === 'disc') this.open('done', '', { sel: n.id });
        else if (n.id === 'move') this.open(R >= 6 ? 'move' : 'tune', '', { sel: n.id });
        else {
          this.setState({ sel: n.id });
          this.openDl();
        }
      };
      return {
        name: n.name,
        x: n.x,
        y: n.y,
        label: n.s.label,
        fg: n.s.fg,
        go: go,
        bw: sel ? 2 : 1,
        bs: n.dashed ? 'dashed' : 'solid',
        bc: sel ? '#1B1D1A' : n.s.t === 'bad' ? '#C0533F' : '#C9CBC3',
      };
    });
    return { nodes: nodes, segs: segs };
  }

  renderVals() {
    const s = this.state;
    const R = s.r;
    const v2 = s.ver === 'v2';
    const done = R >= 6;
    const accent = this.props.accent ?? '#2F6B4F';
    const pend = this.pendingList();
    const tabs = [
      ['result', '结果'],
      ['flow', '流程画布'],
      ['trace', '执行记录'],
    ].map((d) => ({
      label: d[1],
      pressed: s.view === d[0] ? 'true' : 'false',
      go: () => this.setState({ view: d[0] }),
      weight: s.view === d[0] ? '600' : '400',
      line: s.view === d[0] ? accent : 'transparent',
    }));
    let overall = st('idle', '未开始');
    if (s.running) overall = st('info', '读取中');
    if (done) overall = st('info', '观察中 · ' + s.clock + ' ET');

    const items = [];
    const add = (id, time, title, ss, go) =>
      items.push({ id: id, time: time, title: title, s: ss, go: go });
    if (R >= 5)
      add(
        'news',
        '09:12',
        'Example Wire：NVIDIA 称将延期提交季报',
        v2 ? st('idle', '第三方 · 线索') : st('info', '公司声明'),
        () => this.open('item', 'news', { sel: 'news' }),
      );
    if (R >= 6)
      add('move', '14:37', '分钟线异动：5 分钟 +2.29%，量 3.41 倍', st('warn', '触发规则'), () =>
        this.open('move', '', { sel: 'move' }),
      );
    if (s.fmp === 'stale' || s.fmp === 'snapshot')
      add(
        'gapf',
        '15:48 起',
        '行情数据中断',
        st(s.fmp === 'stale' ? 'bad' : 'warn', '无法判断'),
        () => this.open('fail', 'fmp', { sel: 'gapf' }),
      );
    if (R >= 3)
      add('8k', '16:05', 'SEC：NVIDIA 提交 8-K', st('info', '不是目标 10-Q'), () =>
        this.open('item', '8k', { sel: '8k' }),
      );
    if (s.sec === 'failed' || s.sec === 'snapshot')
      add(
        'gaps',
        '16:20 起',
        'SEC 查询失败',
        st(s.sec === 'failed' ? 'bad' : 'warn', '无法判断'),
        () => this.open('fail', 'sec', { sel: 'gaps' }),
      );
    if (s.has10q)
      add('10q', '17:42', 'SEC：NVIDIA 提交目标季度的 10-Q', st('ok', '已补交'), () =>
        this.open('item', '10q', { sel: '10q' }),
      );
    if (done)
      add('sink', '通知', 'webhook', this.dlState(), () => {
        this.setState({ sel: 'sink' });
        this.openDl();
      });
    items.forEach((it) => {
      it.bg = s.sel === it.id ? '#F3F6F1' : '#FFFFFF';
      it.border = s.sel === it.id ? '#1B1D1A' : it.s.t === 'bad' ? '#E9C3B9' : '#E2E3DD';
    });

    const minutes = KM.closes.map((cl, i) => {
      const a = i === KM.aIdx;
      return {
        pricePct: Math.round(((cl - 140.3) / 4.0) * 1000) / 10,
        volPct: Math.round((KM.vols[i] / 1300) * 1000) / 10,
        dot: a ? '#B3541E' : '#1B1D1A',
        volColor: a ? '#B3541E' : '#B7BCB2',
        colBg: a ? '#FBEFE6' : 'transparent',
      };
    });
    const evColors = {
      source_failed: '#9A3324',
      delivery_failed: '#9A3324',
      source_stale: '#7A4E00',
      delivery_unknown: '#7A4E00',
      source_added: '#284F7A',
      source_switched: '#284F7A',
      delivery_sent: '#24573E',
      delivery_confirmed: '#24573E',
      run_finished: '#24573E',
      artifact_updated: '#284F7A',
    };
    const eventLog = KM.steps
      .slice(0, R)
      .concat(s.extra)
      .map((e) => ({ t: e[0], type: e[1], text: e[2], color: evColors[e[1]] || '#3E423C' }));
    const fl = this.flow();

    const srcChips = SRC.filter((x) => this.hasSrc(x.id)).map((x) => {
      const ss = this.srcState(x.id);
      const bad = R > 0 && (ss.t === 'bad' || ss.t === 'warn');
      return {
        label: x.name,
        bs: x.id === 'wire' && !s.src.wire ? 'dashed' : 'solid',
        bc: bad ? '#E9C3B9' : '#B9CFC0',
        bg: bad ? '#FBF3F0' : '#F3F6F1',
        fg: bad ? '#9A3324' : '#24573E',
        go: () => this.open('source', x.id),
      };
    });
    const q = (s.mq || '').toLowerCase();
    const mlist = SRC.filter((x) => !q || x.name.toLowerCase().indexOf(q) >= 0);
    const mentionItems = mlist.map((x, i) => ({
      name: x.name,
      meta: x.meta,
      tag: this.hasSrc(x.id) ? '已在用' : '',
      first: i === 0 ? 'true' : 'false',
      bg: i === 0 ? '#F3F6F1' : '#FFFFFF',
      go: () => this.pickMention(x.id),
    }));

    const rc = s.runC;
    const hi = '#FBEFE6';
    const sent = s.dl.move === 'sent';
    const newsOf = (v) => (v === 'v2' ? '第三方 · 线索' : '公司声明');
    const discOf = (v) => (v === 'v2' ? '无公司声明，10-Q 待核实' : '公司已声明延期');
    const cmp = [
      [
        '09:12 报道',
        newsOf('v1'),
        s.runB ? newsOf('v2') : '—',
        rc ? newsOf(rc.ver) : '—',
        s.runB,
        rc && rc.ver === 'v2',
      ],
      [
        '披露结论',
        discOf('v1'),
        s.runB ? discOf('v2') : '—',
        rc ? discOf(rc.ver) : '—',
        s.runB,
        rc && rc.ver === 'v2',
      ],
      [
        '14:37 异动',
        '触发',
        s.runB ? '触发' : '—',
        rc ? (rc.trig ? '触发' : '不触发') : '—',
        false,
        rc && !rc.trig,
      ],
      [
        '对外通知',
        sent ? '已发送' : '未发送',
        s.runB ? '不发送（试跑）' : '—',
        rc ? '不发送（试跑）' : '—',
        false,
        false,
      ],
    ];
    const cmpRows = cmp.map((r) => ({
      k: r[0],
      a: r[1],
      b: r[2],
      c: r[3],
      bBg: r[4] ? hi : '#FFFFFF',
      cBg: r[5] ? hi : '#FFFFFF',
    }));
    const recipeRules = [
      {
        text: '只有公司新闻室、IR 和公司本人提交的 SEC 记录算公司声明，其他来源只作线索。',
        from: '这次修正 · 09:12 报道',
        fg: '#1B1D1A',
      },
      {
        text: '表单类型和报告期间都对上才算补交；8-K 不等于 10-Q。',
        from: '16:05 的 8-K',
        fg: '#1B1D1A',
      },
      { text: '延期通知不算完成；到期仍无记录标为逾期。', from: '原方法', fg: '#1B1D1A' },
      {
        text: '来源失败或数据过期时标为“无法判断”，不当作没发生。',
        from: 'SEC 503 故障',
        fg: '#1B1D1A',
      },
      {
        text: '未解决：公司新闻室转载第三方全文时，算谁的声明？',
        from: s.counter ? '反例' : '还没有案例',
        fg: '#7A4E00',
      },
    ];
    const ne = { label: '—', fg: '#5B6058' },
      okv = { label: '✓ 对', fg: '#24573E' },
      nov = { label: '✕ 错', fg: '#9A3324' };
    const cases = [
      {
        name: '12-09 第三方报道',
        expect: '不是公司声明',
        v3: s.evalRun ? nov : ne,
        v4: s.evalRun ? okv : ne,
      },
      {
        name: '8-K 与 10-Q 同日出现',
        expect: '8-K 不算补交',
        v3: s.evalRun ? nov : ne,
        v4: s.evalRun ? okv : ne,
      },
      {
        name: '延期通知 NT 10-Q',
        expect: '延期，不算完成',
        v3: s.evalRun ? okv : ne,
        v4: s.evalRun ? okv : ne,
      },
      {
        name: 'SEC 返回 503',
        expect: '无法判断',
        v3: s.evalRun ? okv : ne,
        v4: s.evalRun ? okv : ne,
      },
    ];
    if (s.counter)
      cases.push({
        name: '反例：新闻室转载第三方全文',
        expect: '第三方报道',
        v3: s.evalRun ? nov : ne,
        v4: s.evalRun ? nov : ne,
      });
    const evalSummary = !s.evalRun
      ? '对象、日期、webhook 属于这次任务，不写进方法。'
      : s.counter
        ? '旧版 2 / 5，草稿 4 / 5。反例没过，对应上面那条未解决的问题。'
        : '旧版 2 / 4，草稿 4 / 4。案例很少，建议先加一个反例。';

    const messages = s.messages.map((m, i) => {
      if (m.who === 'card')
        return {
          isText: false,
          isCard: true,
          i: i,
          c: this.buildCard(m),
          text: '',
          hasCtx: false,
          ctx: '',
          align: 'flex-start',
          bg: '#FFFFFF',
          border: '#E2E3DD',
        };
      return {
        isText: true,
        isCard: false,
        i: i,
        c: {},
        text: m.text,
        hasCtx: !!m.ctx,
        ctx: m.ctx || '',
        align: m.who === 'user' ? 'flex-end' : 'flex-start',
        bg: m.who === 'user' ? '#E6F0E9' : '#FFFFFF',
        border: m.who === 'user' ? '#CFE0D4' : '#E2E3DD',
      };
    });
    const zc = (z) => Math.max(0.5, Math.min(1.4, Math.round(z * 10) / 10));

    return {
      accent: accent,
      scenario: s.scenario,
      onScenario: (e) => this.load(e.target.value),
      reset: () => this.load(s.scenario),
      tabs: tabs,
      overall: overall,
      viewResult: s.view === 'result',
      viewFlow: s.view === 'flow',
      viewTrace: s.view === 'trace',
      headline: this.headline(),
      items: items,
      hasItems: items.length > 0,
      showChart: R >= 4,
      chartSource: s.fmp === 'switched' ? '备用行情源' : 'FMP，延迟 15 分钟',
      minutes: minutes,
      nodes: fl.nodes,
      segs: fl.segs,
      zoom: s.zoom,
      zoomLabel: Math.round(s.zoom * 100) + '%',
      cw: Math.round(680 * s.zoom),
      ch: Math.round(350 * s.zoom),
      zoomIn: () => this.setState({ zoom: zc(s.zoom + 0.1) }),
      zoomOut: () => this.setState({ zoom: zc(s.zoom - 0.1) }),
      zoomFit: () => this.setState({ zoom: 1 }),
      eventLog: eventLog,
      noLog: eventLog.length === 0,
      hasNext: pend.length > 0,
      next: pend[0] || { text: '', go: () => {} },
      nextMore: pend.length > 1 ? '（另有 ' + (pend.length - 1) + ' 项）' : '',
      hasPop: !!s.pop,
      popTitle: s.pop === 'compare' ? '前后对比' : '可复用方法 · 披露监测',
      closePop: () => this.setState({ pop: null }),
      popCompare: s.pop === 'compare',
      popRecipe: s.pop === 'recipe',
      cmpRows: cmpRows,
      canAccept: s.fb === 'compared',
      acceptB: () => this.acceptB(),
      discardB: () =>
        this.say([{ who: 'agent', text: '好，保持原样。这次试跑留在记录里。' }], {
          fb: 'discarded',
          pop: null,
        }),
      recipeRules: recipeRules,
      cases: cases,
      evalSummary: evalSummary,
      addCounter: () => this.setState({ counter: true, evalRun: false }),
      counterAdded: s.counter,
      runEval: () => this.setState({ evalRun: true }),
      saveRecipe: () => {
        localStorage.setItem(
          'kitchen.demo.recipe',
          JSON.stringify({ recipeRules, cases, evalSummary }),
        );
        this.setState({ recipeSaved: true });
      },
      recipeSaved: s.recipeSaved,
      recipeSaveNote: s.recipeSaved
        ? '已保存，仅自己可见。发布给别人是另一步（演示未实现）。'
        : '保存不等于发布。',
      messages: messages,
      webhookInput: s.webhookInput,
      onWebhookInput: (e) => this.setState({ webhookInput: e.target.value }),
      fillExample: () => this.setState({ webhookInput: KM.webhook }),
      srcChips: srcChips,
      mentionOpen: s.mention,
      mentionItems: mentionItems,
      askFind: () => this.open('find', '', { draft: '' }),
      chatRef: (el) => {
        this.chatEl = el;
      },
      draft: s.draft,
      onDraft: (e) => {
        const v = e.target.value;
        const mm = v.match(/@([^\s@]*)$/);
        this.setState({ draft: v, mention: !!mm, mq: mm ? mm[1] : '' });
      },
      onDraftKey: (e) => {
        if (e.key === 'Escape') {
          this.setState({ mention: false });
          return;
        }
        if (e.key === 'Enter') {
          if (this.state.mention && mlist.length) {
            e.preventDefault();
            this.pickMention(mlist[0].id);
            return;
          }
          this.route(this.state.draft);
        }
      },
      send: () => this.route(s.draft),
    };
  }

  render() {
    const {
      acceptB,
      addCounter,
      askFind,
      canAccept,
      cases,
      ch,
      chartSource,
      chatRef,
      closePop,
      cmpRows,
      counterAdded,
      cw,
      discardB,
      draft,
      evalSummary,
      eventLog,
      fillExample,
      hasItems,
      hasNext,
      hasPop,
      headline,
      items,
      mentionItems,
      mentionOpen,
      messages,
      minutes,
      next,
      nextMore,
      noLog,
      nodes,
      onDraft,
      onDraftKey,
      onScenario,
      onWebhookInput,
      overall,
      popCompare,
      popRecipe,
      popTitle,
      recipeRules,
      recipeSaveNote,
      recipeSaved,
      reset,
      runEval,
      saveRecipe,
      scenario,
      segs,
      send,
      showChart,
      srcChips,
      tabs,
      viewFlow,
      viewResult,
      viewTrace,
      webhookInput,
      zoom,
      zoomFit,
      zoomIn,
      zoomLabel,
      zoomOut,
    } = this.renderVals();
    return (
      <div
        className={'shell'}
        style={{
          height: '100vh',
          minHeight: '720px',
          display: 'flex',
          flexDirection: 'column',
          background: '#F6F6F2',
          color: '#1B1D1A',
          fontFamily: "Inter, 'Noto Sans SC', system-ui, sans-serif",
          fontSize: '14px',
          lineHeight: '1.5',
        }}
      >
        <header
          style={{
            flex: '0 0 auto',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: '8px 14px',
            padding: '8px 20px',
            background: '#FFFFFF',
            borderBottom: '1px solid #E2E3DD',
          }}
        >
          <strong style={{ fontSize: '15px' }}>Kitchen</strong>
          <a href="/">返回真实工作台</a>
          <Logout />
          <span style={{ fontSize: '12px', color: '#6B5200' }}>演示数据 · 2026-12-09</span>
          <div style={{ flex: '1 1 auto' }}></div>
          <label htmlFor={'scnF'} style={{ fontSize: '12px', color: '#5B6058' }}>
            场景
          </label>
          <select
            id={'scnF'}
            value={scenario}
            onChange={onScenario}
            style={{
              height: '30px',
              padding: '0 8px',
              border: '1px solid #C9CBC3',
              borderRadius: '6px',
              background: '#FFFFFF',
              fontSize: '12px',
            }}
          >
            <option value={'intake'}>① 一句话开始</option>
            <option value={'correct'}>② 指出错误</option>
            <option value={'failure'}>③ 出错恢复</option>
            <option value={'expert'}>④ 专家调试</option>
          </select>
          <button
            type={'button'}
            onClick={reset}
            style={{
              height: '30px',
              padding: '0 10px',
              borderRadius: '6px',
              fontSize: '12px',
              cursor: 'pointer',
              border: '1px solid #C9CBC3',
              background: '#FFFFFF',
            }}
          >
            重置
          </button>
        </header>

        <div
          style={{
            flex: '1 1 0',
            minHeight: '0',
            display: 'flex',
            flexWrap: 'wrap',
            gap: '14px',
            padding: '14px 20px',
          }}
        >
          <main
            className={'col'}
            aria-label={'任务产物'}
            style={{
              flex: '1 1 560px',
              minWidth: '0',
              alignSelf: 'stretch',
              maxHeight: '100%',
              display: 'flex',
              flexDirection: 'column',
              background: '#FFFFFF',
              border: '1px solid #E2E3DD',
              borderRadius: '10px',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                flex: '0 0 auto',
                padding: '14px 16px 0',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px',
                borderBottom: '1px solid #EDEEE9',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  gap: '12px',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <h1 style={{ margin: '0', fontSize: '17px', fontWeight: '600' }}>
                  NVIDIA 12-09 披露与行情监测
                </h1>
                <span
                  style={{
                    flex: '0 0 auto',
                    padding: '2px 10px',
                    borderRadius: '999px',
                    fontSize: '12px',
                    fontWeight: '600',
                    background: overall.bg,
                    color: overall.fg,
                  }}
                >
                  {overall.label}
                </span>
              </div>
              <div role={'tablist'} aria-label={'产物视图'} style={{ display: 'flex', gap: '2px' }}>
                {tabs.map((tb, index) => (
                  <React.Fragment key={index}>
                    <button
                      type={'button'}
                      role={'tab'}
                      aria-selected={tb.pressed}
                      onClick={tb.go}
                      style={{
                        height: '34px',
                        padding: '0 14px',
                        border: '0',
                        background: 'transparent',
                        cursor: 'pointer',
                        fontSize: '13px',
                        fontWeight: tb.weight,
                        color: '#1B1D1A',
                        borderBottom: `2px solid ${tb.line}`,
                      }}
                    >
                      {tb.label}
                    </button>
                  </React.Fragment>
                ))}
              </div>
            </div>

            {viewResult && (
              <>
                <div
                  style={{
                    flex: '1 1 auto',
                    minHeight: '0',
                    overflowY: 'auto',
                    padding: '20px 16px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '22px',
                  }}
                >
                  <p
                    style={{
                      margin: '0',
                      fontSize: '17px',
                      lineHeight: '1.6',
                      fontWeight: '500',
                      textWrap: 'pretty',
                    }}
                  >
                    {headline}
                  </p>

                  {hasItems && (
                    <>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                        {items.map((it, index) => (
                          <React.Fragment key={index}>
                            <button
                              type={'button'}
                              onClick={it.go}
                              style={{
                                display: 'flex',
                                gap: '12px',
                                alignItems: 'center',
                                textAlign: 'left',
                                minHeight: '48px',
                                padding: '8px 12px',
                                borderRadius: '8px',
                                cursor: 'pointer',
                                border: `1px solid ${it.border}`,
                                background: it.bg,
                                color: '#1B1D1A',
                              }}
                            >
                              <span
                                className={'mono'}
                                style={{
                                  flex: '0 0 auto',
                                  width: '70px',
                                  fontSize: '12px',
                                  color: '#5B6058',
                                }}
                              >
                                {it.time}
                              </span>
                              <span style={{ flex: '1 1 auto', minWidth: '0', fontSize: '14px' }}>
                                {it.title}
                              </span>
                              <span
                                style={{
                                  flex: '0 0 auto',
                                  padding: '2px 9px',
                                  borderRadius: '999px',
                                  fontSize: '12px',
                                  fontWeight: '600',
                                  background: it.s.bg,
                                  color: it.s.fg,
                                }}
                              >
                                {it.s.label}
                              </span>
                            </button>
                          </React.Fragment>
                        ))}
                      </div>
                    </>
                  )}

                  {showChart && (
                    <>
                      <section
                        aria-label={'分钟行情'}
                        style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}
                      >
                        <span style={{ fontSize: '12px', color: '#5B6058' }}>
                          NVDA 分钟线 · 14:20–14:50 ET · {chartSource}
                        </span>
                        <div
                          style={{
                            display: 'flex',
                            gap: '2px',
                            height: '120px',
                            borderBottom: '1px solid #E2E3DD',
                          }}
                        >
                          {minutes.map((m, index) => (
                            <React.Fragment key={index}>
                              <div
                                style={{
                                  flex: '1 1 0',
                                  position: 'relative',
                                  background: m.colBg,
                                  borderRadius: '2px',
                                }}
                              >
                                <div
                                  style={{
                                    position: 'absolute',
                                    left: '50%',
                                    bottom: `${m.pricePct}%`,
                                    width: '6px',
                                    height: '6px',
                                    marginLeft: '-3px',
                                    marginBottom: '-3px',
                                    borderRadius: '50%',
                                    background: m.dot,
                                  }}
                                ></div>
                              </div>
                            </React.Fragment>
                          ))}
                        </div>
                        <div
                          style={{
                            display: 'flex',
                            gap: '2px',
                            height: '36px',
                            alignItems: 'flex-end',
                          }}
                        >
                          {minutes.map((m, index) => (
                            <React.Fragment key={index}>
                              <div
                                style={{
                                  flex: '1 1 0',
                                  height: `${m.volPct}%`,
                                  background: m.volColor,
                                  borderRadius: '2px 2px 0 0',
                                }}
                              ></div>
                            </React.Fragment>
                          ))}
                        </div>
                      </section>
                    </>
                  )}
                </div>
              </>
            )}

            {viewFlow && (
              <>
                <div
                  style={{
                    flex: '1 1 auto',
                    minHeight: '0',
                    display: 'flex',
                    flexDirection: 'column',
                  }}
                >
                  <div
                    style={{
                      flex: '0 0 auto',
                      display: 'flex',
                      gap: '12px',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '8px 16px',
                      fontSize: '12px',
                      color: '#5B6058',
                    }}
                  >
                    <span>实际走过的路径。点节点，在对话里检查或修改。</span>
                    <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                      <button
                        type={'button'}
                        onClick={zoomOut}
                        aria-label={'缩小'}
                        style={{
                          width: '28px',
                          height: '28px',
                          border: '1px solid #C9CBC3',
                          borderRadius: '6px',
                          background: '#FFFFFF',
                          cursor: 'pointer',
                        }}
                      >
                        −
                      </button>
                      <button
                        type={'button'}
                        onClick={zoomFit}
                        className={'mono'}
                        style={{
                          width: '48px',
                          height: '28px',
                          border: '1px solid #C9CBC3',
                          borderRadius: '6px',
                          background: '#FFFFFF',
                          cursor: 'pointer',
                          fontSize: '11px',
                        }}
                      >
                        {zoomLabel}
                      </button>
                      <button
                        type={'button'}
                        onClick={zoomIn}
                        aria-label={'放大'}
                        style={{
                          width: '28px',
                          height: '28px',
                          border: '1px solid #C9CBC3',
                          borderRadius: '6px',
                          background: '#FFFFFF',
                          cursor: 'pointer',
                        }}
                      >
                        +
                      </button>
                    </div>
                  </div>
                  <div
                    style={{
                      flex: '1 1 auto',
                      minHeight: '0',
                      overflow: 'auto',
                      backgroundColor: '#FBFBF8',
                      backgroundImage: 'radial-gradient(#DCDDD6 1px, transparent 1px)',
                      backgroundSize: '16px 16px',
                      borderTop: '1px solid #EDEEE9',
                    }}
                  >
                    <div
                      style={{
                        position: 'relative',
                        width: `${cw}px`,
                        height: `${ch}px`,
                        margin: '20px',
                      }}
                    >
                      <div
                        style={{
                          position: 'absolute',
                          left: '0',
                          top: '0',
                          width: '680px',
                          height: '350px',
                          transform: `scale(${zoom})`,
                          transformOrigin: '0 0',
                        }}
                      >
                        <span
                          style={{
                            position: 'absolute',
                            left: '0',
                            top: '0',
                            fontSize: '12px',
                            fontWeight: '600',
                            color: '#5B6058',
                          }}
                        >
                          数据源
                        </span>
                        <span
                          style={{
                            position: 'absolute',
                            left: '255px',
                            top: '0',
                            fontSize: '12px',
                            fontWeight: '600',
                            color: '#5B6058',
                          }}
                        >
                          判断
                        </span>
                        <span
                          style={{
                            position: 'absolute',
                            left: '510px',
                            top: '0',
                            fontSize: '12px',
                            fontWeight: '600',
                            color: '#5B6058',
                          }}
                        >
                          通知
                        </span>
                        {segs.map((sg, index) => (
                          <React.Fragment key={index}>
                            <div
                              aria-hidden={'true'}
                              style={{
                                position: 'absolute',
                                left: `${sg.x}px`,
                                top: `${sg.y}px`,
                                width: `${sg.w}px`,
                                height: `${sg.h}px`,
                                background: sg.c,
                              }}
                            ></div>
                          </React.Fragment>
                        ))}
                        {nodes.map((n, index) => (
                          <React.Fragment key={index}>
                            <button
                              type={'button'}
                              onClick={n.go}
                              style={{
                                position: 'absolute',
                                left: `${n.x}px`,
                                top: `${n.y}px`,
                                width: '160px',
                                height: '60px',
                                boxSizing: 'border-box',
                                padding: '8px 10px',
                                borderRadius: '8px',
                                cursor: 'pointer',
                                textAlign: 'left',
                                border: `${n.bw}px ${n.bs} ${n.bc}`,
                                background: '#FFFFFF',
                                display: 'flex',
                                flexDirection: 'column',
                                justifyContent: 'space-between',
                                color: '#1B1D1A',
                              }}
                            >
                              <span
                                style={{
                                  fontSize: '13px',
                                  fontWeight: '600',
                                  whiteSpace: 'nowrap',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  maxWidth: '100%',
                                }}
                              >
                                {n.name}
                              </span>
                              <span
                                style={{
                                  fontSize: '11px',
                                  fontWeight: '600',
                                  color: n.fg,
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {n.label}
                              </span>
                            </button>
                          </React.Fragment>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </>
            )}

            {viewTrace && (
              <>
                <div
                  style={{ flex: '1 1 auto', minHeight: '0', overflowY: 'auto', padding: '16px' }}
                >
                  {noLog && (
                    <>
                      <span style={{ fontSize: '13px', color: '#5B6058' }}>还没有运行。</span>
                    </>
                  )}
                  <div className={'mono'} style={{ fontSize: '12px', lineHeight: '2' }}>
                    {eventLog.map((e, index) => (
                      <React.Fragment key={index}>
                        <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                          <span style={{ color: '#5B6058' }}>{e.t}</span>
                          <span style={{ color: e.color, minWidth: '130px' }}>{e.type}</span>
                          <span>{e.text}</span>
                        </div>
                      </React.Fragment>
                    ))}
                  </div>
                </div>
              </>
            )}
          </main>

          <aside
            className={'col'}
            aria-label={'对话'}
            style={{
              flex: '1 1 500px',
              minWidth: '0',
              alignSelf: 'stretch',
              maxHeight: '100%',
              position: 'relative',
              display: 'flex',
              flexDirection: 'column',
              background: '#FFFFFF',
              border: '1px solid #E2E3DD',
              borderRadius: '10px',
              overflow: 'hidden',
            }}
          >
            <div
              ref={chatRef}
              style={{
                flex: '1 1 auto',
                minHeight: '0',
                overflowY: 'auto',
                padding: '16px',
                display: 'flex',
                flexDirection: 'column',
                gap: '12px',
                background: '#FBFBF8',
              }}
            >
              {messages.map((msg, index) => (
                <React.Fragment key={index}>
                  <div style={{ display: 'flex', flexDirection: 'column' }}>
                    {msg.isText && (
                      <>
                        <div style={{ display: 'flex', justifyContent: msg.align }}>
                          <div
                            style={{
                              maxWidth: '86%',
                              padding: '9px 13px',
                              borderRadius: '10px',
                              background: msg.bg,
                              border: `1px solid ${msg.border}`,
                              fontSize: '14px',
                              lineHeight: '1.6',
                              whiteSpace: 'pre-line',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: '4px',
                            }}
                          >
                            {msg.hasCtx && (
                              <>
                                <span
                                  style={{
                                    alignSelf: 'flex-start',
                                    fontSize: '11px',
                                    padding: '1px 7px',
                                    borderRadius: '4px',
                                    background: '#FFFFFF',
                                    color: '#3E423C',
                                  }}
                                >
                                  ↳ {msg.ctx}
                                </span>
                              </>
                            )}
                            <span>{msg.text}</span>
                          </div>
                        </div>
                      </>
                    )}

                    {msg.isCard && (
                      <>
                        <div
                          style={{
                            border: `1px solid ${msg.c.border}`,
                            borderRadius: '10px',
                            background: '#FFFFFF',
                            padding: '14px',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '10px',
                            fontSize: '14px',
                          }}
                        >
                          <div
                            style={{
                              display: 'flex',
                              gap: '10px',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                            }}
                          >
                            <strong style={{ fontSize: '14px' }}>{msg.c.title}</strong>
                            {msg.c.hasS && (
                              <>
                                <span
                                  style={{
                                    flex: '0 0 auto',
                                    padding: '1px 9px',
                                    borderRadius: '999px',
                                    fontSize: '12px',
                                    fontWeight: '600',
                                    background: msg.c.s.bg,
                                    color: msg.c.s.fg,
                                  }}
                                >
                                  {msg.c.s.label}
                                </span>
                              </>
                            )}
                          </div>
                          {msg.c.hasText && (
                            <>
                              <div
                                style={{
                                  whiteSpace: 'pre-line',
                                  lineHeight: '1.6',
                                  color: '#3E423C',
                                }}
                              >
                                {msg.c.text}
                              </div>
                            </>
                          )}
                          {msg.c.hasLines && (
                            <>
                              <div
                                className={'mono'}
                                style={{
                                  fontSize: '12px',
                                  border: '1px solid #E2E3DD',
                                  borderRadius: '6px',
                                  overflow: 'hidden',
                                }}
                              >
                                {msg.c.lines.map((ml, index) => (
                                  <React.Fragment key={index}>
                                    <div
                                      style={{
                                        padding: '6px 10px',
                                        background: ml.bg,
                                        color: ml.fg,
                                        whiteSpace: 'pre-wrap',
                                      }}
                                    >
                                      {ml.text}
                                    </div>
                                  </React.Fragment>
                                ))}
                              </div>
                            </>
                          )}
                          {msg.c.hasRules && (
                            <>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                                {msg.c.rules.map((rr, index) => (
                                  <React.Fragment key={index}>
                                    <div
                                      style={{ display: 'flex', gap: '6px', alignItems: 'center' }}
                                    >
                                      <span style={{ fontSize: '13px', width: '96px' }}>
                                        {rr.label}
                                      </span>
                                      {rr.opts.map((ro, index) => (
                                        <React.Fragment key={index}>
                                          <button
                                            type={'button'}
                                            onClick={ro.go}
                                            aria-pressed={ro.pressed}
                                            className={'mono'}
                                            style={{
                                              height: '30px',
                                              padding: '0 12px',
                                              borderRadius: '6px',
                                              cursor: 'pointer',
                                              fontSize: '12px',
                                              border: `1px solid ${ro.border}`,
                                              background: ro.bg,
                                              color: ro.fg,
                                            }}
                                          >
                                            {ro.label}
                                          </button>
                                        </React.Fragment>
                                      ))}
                                    </div>
                                  </React.Fragment>
                                ))}
                              </div>
                            </>
                          )}
                          {msg.c.hasChoices && (
                            <>
                              <div
                                style={{
                                  display: 'grid',
                                  gridTemplateColumns:
                                    'repeat(auto-fit, minmax(min(200px, 100%), 1fr))',
                                  gap: '6px',
                                }}
                              >
                                {msg.c.choices.map((o, index) => (
                                  <React.Fragment key={index}>
                                    <button
                                      type={'button'}
                                      onClick={o.go}
                                      aria-pressed={o.pressed}
                                      style={{
                                        textAlign: 'left',
                                        minHeight: '50px',
                                        padding: '8px 11px',
                                        borderRadius: '8px',
                                        cursor: 'pointer',
                                        border: `1px solid ${o.border}`,
                                        background: o.bg,
                                        display: 'flex',
                                        flexDirection: 'column',
                                        gap: '2px',
                                        color: '#1B1D1A',
                                      }}
                                    >
                                      <strong style={{ fontSize: '13px' }}>{o.label}</strong>
                                      <span style={{ fontSize: '12px', color: '#5B6058' }}>
                                        {o.desc}
                                      </span>
                                    </button>
                                  </React.Fragment>
                                ))}
                              </div>
                            </>
                          )}
                          {msg.c.hasInput && (
                            <>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                <label
                                  htmlFor={`whf-${msg.i}`}
                                  style={{ fontSize: '12px', color: '#5B6058' }}
                                >
                                  webhook 地址 · 可以稍后再填
                                </label>
                                <div style={{ display: 'flex', gap: '6px' }}>
                                  <input
                                    id={`whf-${msg.i}`}
                                    type={'url'}
                                    value={webhookInput}
                                    onChange={onWebhookInput}
                                    placeholder={'https://hooks.example.com/…'}
                                    style={{
                                      flex: '1 1 auto',
                                      minWidth: '0',
                                      height: '36px',
                                      padding: '0 10px',
                                      border: '1px solid #C9CBC3',
                                      borderRadius: '6px',
                                      fontSize: '13px',
                                      fontFamily: 'inherit',
                                    }}
                                  />
                                  <button
                                    type={'button'}
                                    onClick={fillExample}
                                    style={{
                                      height: '36px',
                                      padding: '0 10px',
                                      border: '1px solid #C9CBC3',
                                      borderRadius: '6px',
                                      background: '#FFFFFF',
                                      cursor: 'pointer',
                                      fontSize: '12px',
                                    }}
                                  >
                                    用示例
                                  </button>
                                </div>
                              </div>
                            </>
                          )}
                          {msg.c.hasPre && (
                            <>
                              <pre
                                className={'mono'}
                                style={{
                                  margin: '0',
                                  padding: '10px 12px',
                                  borderRadius: '8px',
                                  background: '#1F2320',
                                  color: '#E8EAE4',
                                  fontSize: '12px',
                                  lineHeight: '1.6',
                                  overflowX: 'auto',
                                  whiteSpace: 'pre',
                                }}
                              >
                                {msg.c.pre}
                              </pre>
                            </>
                          )}
                          {msg.c.hasButtons && (
                            <>
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                                {msg.c.buttons.map((b, index) => (
                                  <React.Fragment key={index}>
                                    <button
                                      type={'button'}
                                      onClick={b.go}
                                      disabled={b.disabled}
                                      style={{
                                        minHeight: '34px',
                                        padding: '4px 14px',
                                        borderRadius: '6px',
                                        cursor: 'pointer',
                                        fontSize: '13px',
                                        fontWeight: b.weight,
                                        border: `1px solid ${b.border}`,
                                        background: b.bg,
                                        color: b.fg,
                                      }}
                                    >
                                      {b.label}
                                    </button>
                                  </React.Fragment>
                                ))}
                              </div>
                            </>
                          )}
                          {msg.c.hasNote && (
                            <>
                              <div
                                style={{
                                  fontSize: '12px',
                                  color: '#5B6058',
                                  whiteSpace: 'pre-line',
                                }}
                              >
                                {msg.c.note}
                              </div>
                            </>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                </React.Fragment>
              ))}
            </div>

            {hasNext && (
              <>
                <div
                  style={{
                    flex: '0 0 auto',
                    display: 'flex',
                    gap: '10px',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '8px 14px',
                    background: '#FBF0D9',
                    borderTop: '1px solid #E8D9B0',
                    fontSize: '13px',
                    color: '#6B4400',
                  }}
                >
                  <span>
                    需要你：{next.text}
                    <span style={{ color: '#7A4E00' }}>{nextMore}</span>
                  </span>
                  <button
                    type={'button'}
                    onClick={next.go}
                    style={{
                      flex: '0 0 auto',
                      height: '30px',
                      padding: '0 12px',
                      border: '1px solid #C9A85A',
                      borderRadius: '6px',
                      background: '#FFFFFF',
                      cursor: 'pointer',
                      fontSize: '12px',
                      color: '#1B1D1A',
                    }}
                  >
                    去处理
                  </button>
                </div>
              </>
            )}

            <div
              style={{
                flex: '0 0 auto',
                position: 'relative',
                padding: '10px 14px 12px',
                borderTop: '1px solid #EDEEE9',
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
              }}
            >
              {mentionOpen && (
                <>
                  <div
                    role={'listbox'}
                    aria-label={'选择数据源'}
                    style={{
                      position: 'absolute',
                      left: '14px',
                      right: '14px',
                      bottom: '100%',
                      marginBottom: '6px',
                      background: '#FFFFFF',
                      border: '1px solid #C9CBC3',
                      borderRadius: '10px',
                      boxShadow: '0 8px 24px rgba(0,0,0,.12)',
                      padding: '6px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '2px',
                      maxHeight: '300px',
                      overflowY: 'auto',
                    }}
                  >
                    {mentionItems.map((mi, index) => (
                      <React.Fragment key={index}>
                        <button
                          type={'button'}
                          role={'option'}
                          aria-selected={mi.first}
                          onClick={mi.go}
                          style={{
                            display: 'flex',
                            gap: '10px',
                            alignItems: 'center',
                            textAlign: 'left',
                            minHeight: '44px',
                            padding: '6px 10px',
                            border: '0',
                            borderRadius: '6px',
                            cursor: 'pointer',
                            background: mi.bg,
                            color: '#1B1D1A',
                          }}
                        >
                          <span
                            style={{
                              flex: '1 1 auto',
                              minWidth: '0',
                              display: 'flex',
                              flexDirection: 'column',
                            }}
                          >
                            <span style={{ fontSize: '13px', fontWeight: '500' }}>{mi.name}</span>
                            <span style={{ fontSize: '12px', color: '#5B6058' }}>{mi.meta}</span>
                          </span>
                          <span style={{ flex: '0 0 auto', fontSize: '12px', color: '#24573E' }}>
                            {mi.tag}
                          </span>
                        </button>
                      </React.Fragment>
                    ))}
                    <button
                      type={'button'}
                      onClick={askFind}
                      style={{
                        textAlign: 'left',
                        minHeight: '40px',
                        padding: '6px 10px',
                        border: '0',
                        borderTop: '1px solid #EDEEE9',
                        borderRadius: '0',
                        cursor: 'pointer',
                        background: '#FFFFFF',
                        fontSize: '13px',
                        color: '#2F6B4F',
                      }}
                    >
                      让 Kitchen 自己找合适的数据源
                    </button>
                  </div>
                </>
              )}

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
                {srcChips.map((sc, index) => (
                  <React.Fragment key={index}>
                    <button
                      type={'button'}
                      onClick={sc.go}
                      style={{
                        height: '26px',
                        padding: '0 10px',
                        borderRadius: '999px',
                        cursor: 'pointer',
                        fontSize: '12px',
                        border: `1px ${sc.bs} ${sc.bc}`,
                        background: sc.bg,
                        color: sc.fg,
                      }}
                    >
                      @{sc.label}
                    </button>
                  </React.Fragment>
                ))}
                <button
                  type={'button'}
                  onClick={askFind}
                  style={{
                    height: '26px',
                    padding: '0 8px',
                    border: '0',
                    background: 'transparent',
                    cursor: 'pointer',
                    fontSize: '12px',
                    color: '#2F6B4F',
                    textDecoration: 'underline',
                  }}
                >
                  让 AI 找
                </button>
              </div>

              <div style={{ display: 'flex', gap: '8px' }}>
                <label
                  htmlFor={'composerF'}
                  style={{
                    position: 'absolute',
                    width: '1px',
                    height: '1px',
                    overflow: 'hidden',
                    clip: 'rect(0 0 0 0)',
                  }}
                >
                  给 Kitchen 发消息，输入 @ 选择数据源
                </label>
                <input
                  id={'composerF'}
                  type={'text'}
                  autoComplete={'off'}
                  value={draft}
                  onChange={onDraft}
                  onKeyDown={onDraftKey}
                  placeholder={'直接说哪里不对；输入 @ 添加数据源'}
                  style={{
                    flex: '1 1 auto',
                    minWidth: '0',
                    height: '42px',
                    padding: '0 12px',
                    border: '1px solid #C9CBC3',
                    borderRadius: '8px',
                    fontSize: '14px',
                    fontFamily: 'inherit',
                  }}
                />
                <button
                  type={'button'}
                  onClick={send}
                  style={{
                    height: '42px',
                    padding: '0 18px',
                    border: '0',
                    borderRadius: '8px',
                    background: `{{accent}}`,
                    color: '#FFFFFF',
                    cursor: 'pointer',
                    fontSize: '14px',
                    fontWeight: '600',
                  }}
                >
                  发送
                </button>
              </div>
            </div>

            {hasPop && (
              <>
                <div
                  style={{
                    position: 'absolute',
                    inset: '0',
                    background: 'rgba(27, 29, 26, 0.28)',
                    display: 'flex',
                    padding: '12px',
                  }}
                >
                  <div
                    role={'dialog'}
                    aria-label={popTitle}
                    style={{
                      flex: '1 1 auto',
                      minWidth: '0',
                      background: '#FFFFFF',
                      borderRadius: '10px',
                      boxShadow: '0 8px 28px rgba(0,0,0,.18)',
                      display: 'flex',
                      flexDirection: 'column',
                      overflow: 'hidden',
                    }}
                  >
                    <div
                      style={{
                        flex: '0 0 auto',
                        padding: '12px 16px',
                        borderBottom: '1px solid #EDEEE9',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '8px',
                      }}
                    >
                      <strong style={{ fontSize: '15px' }}>{popTitle}</strong>
                      <button
                        type={'button'}
                        onClick={closePop}
                        aria-label={'关闭'}
                        style={{
                          width: '32px',
                          height: '32px',
                          border: '1px solid #C9CBC3',
                          borderRadius: '6px',
                          background: '#FFFFFF',
                          cursor: 'pointer',
                        }}
                      >
                        ×
                      </button>
                    </div>
                    <div
                      style={{
                        flex: '1 1 auto',
                        minHeight: '0',
                        overflowY: 'auto',
                        padding: '16px',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '14px',
                        fontSize: '13px',
                      }}
                    >
                      {popCompare && (
                        <>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                            <span style={{ color: '#3E423C' }}>
                              三次都用 16:30 保存的同一份数据。底色标出与原结果不同的地方。
                            </span>
                            <div
                              style={{
                                overflowX: 'auto',
                                border: '1px solid #E2E3DD',
                                borderRadius: '8px',
                              }}
                            >
                              <table className={'kt'} style={{ minWidth: '520px' }}>
                                <thead>
                                  <tr>
                                    <th scope={'col'} style={{ width: '19%' }}>
                                      <br />
                                    </th>
                                    <th scope={'col'} style={{ width: '27%' }}>
                                      原结果
                                    </th>
                                    <th scope={'col'} style={{ width: '27%' }}>
                                      修正后
                                    </th>
                                    <th scope={'col'} style={{ width: '27%' }}>
                                      规则试跑
                                    </th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {cmpRows.map((cr, index) => (
                                    <React.Fragment key={index}>
                                      <tr>
                                        <th
                                          scope={'row'}
                                          style={{
                                            fontWeight: '500',
                                            background: '#FFFFFF',
                                            color: '#1B1D1A',
                                            borderBottom: '1px solid #EDEEE9',
                                          }}
                                        >
                                          {cr.k}
                                        </th>
                                        <td>{cr.a}</td>
                                        <td style={{ background: cr.bBg }}>{cr.b}</td>
                                        <td style={{ background: cr.cBg }}>{cr.c}</td>
                                      </tr>
                                    </React.Fragment>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                            {canAccept && (
                              <>
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                                  <button
                                    type={'button'}
                                    onClick={acceptB}
                                    style={{
                                      height: '38px',
                                      padding: '0 16px',
                                      border: '0',
                                      borderRadius: '8px',
                                      background: `{{accent}}`,
                                      color: '#FFFFFF',
                                      cursor: 'pointer',
                                      fontSize: '13px',
                                      fontWeight: '600',
                                    }}
                                  >
                                    采用修正
                                  </button>
                                  <button
                                    type={'button'}
                                    onClick={discardB}
                                    style={{
                                      height: '38px',
                                      padding: '0 16px',
                                      border: '1px solid #C9CBC3',
                                      borderRadius: '8px',
                                      background: '#FFFFFF',
                                      cursor: 'pointer',
                                      fontSize: '13px',
                                    }}
                                  >
                                    保持原样
                                  </button>
                                </div>
                              </>
                            )}
                          </div>
                        </>
                      )}

                      {popRecipe && (
                        <>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                            <span
                              style={{
                                alignSelf: 'flex-start',
                                padding: '2px 10px',
                                borderRadius: '999px',
                                fontSize: '12px',
                                fontWeight: '600',
                                background: '#FBF0D9',
                                color: '#7A4E00',
                              }}
                            >
                              草稿 · 尚未经过领域专家验证
                            </span>
                            <div
                              style={{
                                overflowX: 'auto',
                                border: '1px solid #E2E3DD',
                                borderRadius: '8px',
                              }}
                            >
                              <table className={'kt'} style={{ minWidth: '480px' }}>
                                <thead>
                                  <tr>
                                    <th scope={'col'} style={{ width: '68%' }}>
                                      规则
                                    </th>
                                    <th scope={'col'} style={{ width: '32%' }}>
                                      来自
                                    </th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {recipeRules.map((ru, index) => (
                                    <React.Fragment key={index}>
                                      <tr>
                                        <td style={{ color: ru.fg }}>{ru.text}</td>
                                        <td style={{ fontSize: '12px', color: '#3E423C' }}>
                                          {ru.from}
                                        </td>
                                      </tr>
                                    </React.Fragment>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                            <div
                              style={{
                                display: 'flex',
                                flexWrap: 'wrap',
                                gap: '8px',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                              }}
                            >
                              <strong style={{ fontSize: '13px' }}>在案例上验证</strong>
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                                <button
                                  type={'button'}
                                  onClick={addCounter}
                                  disabled={counterAdded}
                                  style={{
                                    height: '32px',
                                    padding: '0 12px',
                                    border: '1px solid #C9CBC3',
                                    borderRadius: '6px',
                                    background: '#FFFFFF',
                                    cursor: 'pointer',
                                    fontSize: '12px',
                                  }}
                                >
                                  加一个反例
                                </button>
                                <button
                                  type={'button'}
                                  onClick={runEval}
                                  style={{
                                    height: '32px',
                                    padding: '0 12px',
                                    border: '1px solid #C9CBC3',
                                    borderRadius: '6px',
                                    background: '#FFFFFF',
                                    cursor: 'pointer',
                                    fontSize: '12px',
                                  }}
                                >
                                  对比新旧版本
                                </button>
                              </div>
                            </div>
                            <div
                              style={{
                                overflowX: 'auto',
                                border: '1px solid #E2E3DD',
                                borderRadius: '8px',
                              }}
                            >
                              <table className={'kt'} style={{ minWidth: '480px' }}>
                                <thead>
                                  <tr>
                                    <th scope={'col'} style={{ width: '44%' }}>
                                      案例
                                    </th>
                                    <th scope={'col'} style={{ width: '28%' }}>
                                      应该判为
                                    </th>
                                    <th scope={'col'} style={{ width: '14%' }}>
                                      旧版
                                    </th>
                                    <th scope={'col'} style={{ width: '14%' }}>
                                      草稿
                                    </th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {cases.map((cs, index) => (
                                    <React.Fragment key={index}>
                                      <tr>
                                        <td>{cs.name}</td>
                                        <td>{cs.expect}</td>
                                        <td style={{ fontWeight: '600', color: cs.v3.fg }}>
                                          {cs.v3.label}
                                        </td>
                                        <td style={{ fontWeight: '600', color: cs.v4.fg }}>
                                          {cs.v4.label}
                                        </td>
                                      </tr>
                                    </React.Fragment>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                            <span style={{ color: '#3E423C' }}>{evalSummary}</span>
                            <div
                              style={{
                                display: 'flex',
                                flexWrap: 'wrap',
                                gap: '10px',
                                alignItems: 'center',
                              }}
                            >
                              <button
                                type={'button'}
                                onClick={saveRecipe}
                                disabled={recipeSaved}
                                style={{
                                  height: '38px',
                                  padding: '0 16px',
                                  border: '0',
                                  borderRadius: '8px',
                                  background: `{{accent}}`,
                                  color: '#FFFFFF',
                                  cursor: 'pointer',
                                  fontSize: '13px',
                                  fontWeight: '600',
                                }}
                              >
                                保存草稿
                              </button>
                              <span style={{ fontSize: '12px', color: '#5B6058' }}>
                                {recipeSaveNote}
                              </span>
                            </div>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              </>
            )}
          </aside>
        </div>
      </div>
    );
  }
}

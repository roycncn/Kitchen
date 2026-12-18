import { z } from '@flow-kitchen/sdk';
export const streamArgs = z.strictObject({
  symbol: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^(?:[A-Z][A-Z0-9.-]{0,14}|O:[A-Z0-9.]{1,12}\d{6}[CP]\d{8})$/),
  channel: z.enum(['T', 'Q', 'AM']).default('T'),
});
type Waiter = { finish: (value?: Record<string, unknown>) => void };
const subscribers = new Map<string, Set<Waiter>>();
let socket: WebSocket | undefined;
function send(action: string, params: string) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ action, params }));
}
function connect() {
  const url = new URL(process.env.MASSIVE_WS_URL!);
  url.searchParams.set('key', process.env.MASSIVE_API_KEY!);
  const ws = new WebSocket(url);
  socket = ws;
  ws.onopen = () => {
    if (socket === ws) send('subscribe', [...subscribers.keys()].join(','));
  };
  ws.onmessage = (event) => {
    if (socket !== ws) return;
    let data;
    try {
      data = JSON.parse(String(event.data));
    } catch {
      return;
    }
    for (const item of Array.isArray(data) ? data : [data]) {
      if (!item || typeof item !== 'object') continue;
      if (item.status === 'error' || item.status === 'auth_failed') {
        ws.close();
        return;
      }
      const id = item.ev + '.' + item.sym;
      for (const waiter of subscribers.get(id) ?? []) waiter.finish(item);
    }
  };
  ws.onerror = () => ws.close();
  ws.onclose = () => {
    if (socket !== ws) return;
    socket = undefined;
    for (const group of subscribers.values()) for (const waiter of group) waiter.finish();
  };
}
export async function nextEvent(input: unknown) {
  const { channel, symbol } = streamArgs.parse(input);
  const id = channel + '.' + symbol;
  if (!subscribers.has(id) && subscribers.size >= 100) throw Error('Massive 订阅上限为 100');
  if (!socket) connect();
  const fresh = !subscribers.has(id);
  const group = subscribers.get(id) ?? new Set<Waiter>();
  subscribers.set(id, group);
  return new Promise((resolve, reject) => {
    const waiter: Waiter = {
      finish(data) {
        clearTimeout(timer);
        group.delete(waiter);
        if (!group.size) {
          subscribers.delete(id);
          send('unsubscribe', id);
        }
        if (!subscribers.size && socket) {
          socket.close();
          socket = undefined;
        }
        if (data) resolve({ source: 'Massive WebSocket', symbol, channel, rows: [data] });
        else reject(Error('Massive 连接中断或 35 秒内无匹配事件，无法判断。'));
      },
    };
    const timer = setTimeout(() => waiter.finish(), 35000);
    group.add(waiter);
    if (fresh) send('subscribe', id);
  });
}

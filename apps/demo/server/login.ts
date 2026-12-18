import express from 'express';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const lifetime = 12 * 60 * 60 * 1000;
const cookie = '__Host-kitchen';
const options = { secure: true, httpOnly: true, sameSite: 'lax' as const, path: '/' };
function target(view: unknown) {
  return view === 'focus' || view === 'studio' ? '/?view=' + view : '/';
}
function page(view: unknown, error = '') {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>登录 · Kitchen</title>
<style>
*{box-sizing:border-box}body{margin:0;min-height:100dvh;display:grid;place-items:center;background:#f6f6f2;color:#202720;font:15px/1.6 system-ui,sans-serif}
main{width:min(400px,92vw);background:white;border:1px solid #dedfd9;padding:36px;border-radius:18px;box-shadow:0 12px 40px #263f2910}
strong{color:#28533c;font:bold 30px Georgia}h1{font-size:21px;margin:28px 0 18px}
label{font-size:14px}input,button{font:inherit;display:block;width:100%;border-radius:9px;padding:11px 14px}
input{border:1px solid #bdc7be;margin-top:7px}input:focus{outline:2px solid #388257}button{border:0;background:#2f6b4f;color:white;font-weight:600;margin-top:20px;cursor:pointer}button:hover{background:#23543d}
p{color:#a23222;margin:8px 0 0;font-size:14px}small{display:block;margin-top:16px;color:#626b61}
</style></head><body><main><strong>Kitchen</strong><h1>登录工作台</h1>
<form method="post" action="/login${target(view).slice(1)}">
<label>访问密码<input type="password" name="password" required autofocus autocomplete="current-password" maxlength="256"></label>
${error ? '<p role="alert">' + error + '</p>' : ''}<button>登录</button></form>
<small>登录有效期为 12 小时。共用设备请在使用后退出。</small></main></body></html>`;
}

export function webLogin(hash: string) {
  if (!/^[a-f0-9]{32}:[a-f0-9]{128}$/.test(hash))
    throw Error('Invalid Kitchen login configuration');
  const salt = Buffer.from(hash.slice(0, 32), 'hex'),
    expected = Buffer.from(hash.slice(33), 'hex');
  const router = express.Router();
  const sessions = new Map<string, number>();
  const attempts = new Map<string, { until: number; count: number }>();
  let pending = 0;
  router.use((req, res, next) => {
    res.set({
      'Cache-Control': 'private, no-store',
      'X-Frame-Options': 'DENY',
      'X-Content-Type-Options': 'nosniff',
    });
    const origin = req.get('origin');
    const host = req.get('host');
    const localOrigin = /^localhost(:[0-9]+)?$/.test(host ?? '') && origin === 'http://' + host;
    if (
      req.method !== 'GET' &&
      req.method !== 'HEAD' &&
      origin &&
      !localOrigin &&
      origin !== 'https://' + host
    ) {
      res.status(403).json({ error: '请求来源不匹配' });
      return;
    }
    next();
  });
  router.post('/login', express.urlencoded({ extended: false, limit: '2kb' }), async (req, res) => {
    const now = Date.now();
    for (const [id, a] of attempts) if (a.until <= now) attempts.delete(id);
    const ip =
      req.get('x-forwarded-for')?.split(',').at(-1)?.trim() ||
      req.socket.remoteAddress ||
      'unknown';
    const a = attempts.get(ip) ?? { until: now + 60000, count: 0 };
    if (a.count >= 8 || pending >= 4) {
      res.status(429).send(page(req.query.view, '尝试次数过多，请稍后再试。'));
      return;
    }
    a.count++;
    attempts.set(ip, a);
    pending++;
    try {
      const value = req.body?.password;
      if (
        typeof value !== 'string' ||
        value.length > 256 ||
        !timingSafeEqual((await derive(value, salt, 64)) as Buffer, expected)
      ) {
        res.status(401).send(page(req.query.view, '密码不正确，请重新输入。'));
        return;
      }
      attempts.delete(ip);
      for (const [id, end] of sessions) if (end <= now) sessions.delete(id);
      const token = randomBytes(32).toString('hex');
      sessions.set(token, now + lifetime);
      res
        .cookie(cookie, token, { ...options, maxAge: lifetime })
        .redirect(303, target(req.query.view));
    } finally {
      pending--;
    }
  });
  router.use((req, res, next) => {
    const id =
      req.headers.cookie
        ?.split(';')
        .map((s) => s.trim())
        .find((s) => s.startsWith(cookie + '='))
        ?.slice(cookie.length + 1) ?? '';
    if (req.method === 'POST' && req.path === '/logout') {
      sessions.delete(id);
      res.clearCookie(cookie, options).redirect(303, '/');
      return;
    }
    if ((sessions.get(id) ?? 0) > Date.now()) {
      next();
      return;
    }
    sessions.delete(id);
    if (req.method === 'GET' && ['/', '/index.html', '/login'].includes(req.path)) {
      res
        .set(
          'Content-Security-Policy',
          "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
        )
        .send(page(req.query.view));
      return;
    }
    res.status(401).json({ error: '请重新登录 Kitchen' });
  });
  router.get('/login', (_, res) => res.redirect('/'));
  return router;
}

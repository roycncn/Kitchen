// Store transport metadata only. Request headers, authentication and raw responses stay server-side.
export type Call = {
  startedAt: string;
  endpoint: string;
  model: string;
  requestBytes: number;
  status?: number;
  headersMs?: number;
  durationMs?: number;
  requestId?: string;
  responseId?: string;
  responseModel?: string;
  inputTokens?: number;
  outputTokens?: number;
  finish?: string;
  error?: string;
};
const clean = (s: unknown) =>
  typeof s === 'string'
    ? s.slice(0, 160).replace(/(?:sk-|apikey_)[\w-]+/gi, '[redacted]')
    : undefined;
export function instrument(calls: Call[]): typeof fetch {
  return async (input, init) => {
    const url = new URL(String(input));
    const body = typeof init?.body === 'string' ? init.body : '{}';
    const start = Date.now();
    const call: Call = {
      startedAt: new Date(start).toISOString(),
      endpoint: url.origin + url.pathname,
      model: JSON.parse(body).model,
      requestBytes: Buffer.byteLength(body),
    };
    calls.push(call);
    try {
      const r = await fetch(input, init);
      call.status = r.status;
      call.headersMs = Date.now() - start;
      call.requestId = clean(r.headers.get('x-request-id') ?? r.headers.get('x-oneapi-request-id'));
      if (!r.ok) {
        call.error = 'HTTP ' + r.status;
        return r;
      }
      try {
        const data = await r.clone().json();
        call.responseId = clean(data.id);
        call.responseModel = clean(data.model);
        call.finish = clean(data.choices?.[0]?.finish_reason ?? data.stop_reason);
        const prompt = data.usage?.prompt_tokens ?? data.usage?.input_tokens;
        const completion = data.usage?.completion_tokens ?? data.usage?.output_tokens;
        if (Number.isFinite(prompt)) call.inputTokens = prompt;
        if (Number.isFinite(completion)) call.outputTokens = completion;
      } catch {
        call.error = '无法解析响应';
      }
      return r;
    } catch (e) {
      call.error = e instanceof Error ? e.name : '连接失败';
      throw e;
    } finally {
      call.durationMs = Date.now() - start;
    }
  };
}

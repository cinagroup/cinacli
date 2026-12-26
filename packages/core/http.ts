import { setTimeout as wait } from 'node:timers/promises';
import { CliError, type Details, mismatch } from './errors.js';
export type HttpRequest = {
  url: URL;
  method: string;
  headers?: Record<string, string>;
  body?: string;
  deadline?: number;
  onStream?: (body: ReadableStream<Uint8Array>) => Promise<void>;
  retry?: boolean;
  maxBytes?: number;
  effectful?: boolean;
};
export type Received = { status: number; body: unknown; json: boolean; headers: Headers };
export interface Transport {
  request(request: HttpRequest, signal: AbortSignal): Promise<Received>;
}
export async function readBytes(response: Response, limit: number) {
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array();
  try {
    if (Number(response.headers.get('content-length')) > limit) mismatch();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) mismatch();
      chunks.push(value);
    }
    return Buffer.concat(chunks);
  } finally {
    await reader.cancel().catch(() => {});
  }
}
export function parseRetryAfter(raw: string | null) {
  if (!raw) return undefined;
  const seconds = /^\d+$/.test(raw) ? Number(raw) : Math.ceil((Date.parse(raw) - Date.now()) / 1000);
  return Number.isSafeInteger(seconds) ? Math.max(seconds, 0) : undefined;
}
export function httpError(status: number, headers: Headers, extra: Details = {}): CliError {
  const details = { httpStatus: status, ...extra };
  if (status === 401) return new CliError('AUTH_REQUIRED', '请使用当前服务的有效凭据', details);
  if (status === 403) return new CliError('PERMISSION_DENIED', '当前账号没有所需权限', details);
  if (status === 404) return new CliError('NOT_FOUND', '资源或接口不存在', details);
  if (status === 409 || status === 412)
    return new CliError('CONFLICT', '对象状态已变化，请重新核对', details);
  if (status === 429)
    return new CliError('RATE_LIMITED', '请求受限，请稍后重试', {
      ...details,
      retryAfterSeconds: parseRetryAfter(headers.get('retry-after')),
    });
  if (status === 408) return new CliError('TIMEOUT', '服务端超时', details);
  if (status >= 400 && status < 500)
    return new CliError('BUSINESS_REJECTED', '请求被拒绝，请核对参数和资源范围', details);
  return new CliError('UPSTREAM', '上游服务不可用或地址发生重定向', details);
}
export function checkHttp(r: Received) {
  if (r.status < 200 || r.status >= 300) throw httpError(r.status, r.headers);
  if (!r.json) mismatch();
  return r.body;
}
export function unknownOutcome() {
  return new CliError('OUTCOME_UNKNOWN', '服务可能已受理，请先核对回执，切勿直接重发', {
    outcomeUnknown: true,
  });
}
export function aborted(signal: AbortSignal, dispatched = false) {
  if (signal.reason?.name === 'TimeoutError')
    return dispatched ? unknownOutcome() : new CliError('TIMEOUT', '请求超过时间限制');
  return new CliError('INTERRUPTED', '操作已中断', dispatched ? { outcomeUnknown: true } : {});
}
const retryStatuses = new Set([408, 429, 502, 503, 504]);
export function createTransport(fetchFn: typeof fetch = globalThis.fetch): Transport {
  return {
    async request(req, signal) {
      const attempts = req.method === 'GET' && req.retry && !req.effectful ? 3 : 1;
      for (let i = 1; ; i++) {
        let delay = Math.round((100 + Math.random() * 100) * 2 ** (i - 1));
        if (signal.aborted) throw aborted(signal);
        try {
          const response = await fetchFn(req.url, {
            method: req.method,
            headers: { Accept: 'application/json', ...req.headers },
            body: req.body,
            credentials: 'omit',
            cache: 'no-store',
            redirect: 'manual',
            signal,
          });
          const { status, headers } = response;
          if (req.effectful && (status >= 500 || status === 408)) {
            await response.body?.cancel();
            throw unknownOutcome();
          }
          if (
            req.onStream &&
            response.ok &&
            response.body &&
            /^text\/event-stream(?:;|$)/i.test(headers.get('content-type') ?? '')
          ) {
            await req.onStream(response.body);
            return { status, headers, body: undefined, json: false };
          }
          const retryAfter = parseRetryAfter(headers.get('retry-after'));
          if (
            i < attempts &&
            retryStatuses.has(status) &&
            Date.now() + Math.max(delay, (retryAfter ?? 0) * 1000) < (req.deadline ?? Date.now() + 5001)
          ) {
            await response.body?.cancel();
            delay = Math.max(delay, (retryAfter ?? 0) * 1000);
          } else {
            const bytes = await readBytes(response, req.maxBytes ?? 8 * 1024 * 1024);
            let body: unknown;
            let json = false;
            if (
              status === 404 &&
              bytes.length < 128 &&
              new TextDecoder().decode(bytes) === 'Cloudflare Access is disabled.'
            )
              body = 'Cloudflare Access is disabled.';
            if (/^application\/(?:[\w.+-]+\+)?json(?:;|$)/i.test(headers.get('content-type') ?? '')) {
              try {
                body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
                json = true;
              } catch {
                /* handle by status below */
              }
            }
            if (req.effectful && response.ok && !json) throw unknownOutcome();
            return { body, status, headers, json };
          }
        } catch (e) {
          if (e instanceof CliError && e.code === 'PARTIAL_RESULT') throw e;
          if (signal.aborted) throw aborted(signal, req.effectful);
          if (req.effectful && e instanceof CliError && e.code === 'CONTRACT_MISMATCH')
            throw unknownOutcome();
          if (e instanceof CliError) throw e;
          if (req.effectful) throw unknownOutcome();
          if (i === attempts)
            throw new CliError('NETWORK', '网络连接失败，请检查服务地址与网络状态', {
              retryable: !!req.retry,
            });
        }
        await wait(delay, undefined, { signal }).catch(() => {
          throw aborted(signal);
        });
      }
    },
  };
}

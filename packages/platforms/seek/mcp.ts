import catalog from '../../_generated/commands.json' with { type: 'json' };
import type { Context } from '../../contracts/types.js';
import { CliError, invalid, mismatch } from '../../core/errors.js';
import { boundCredential } from '../../core/execute.js';
import { aborted, httpError, readBytes, unknownOutcome } from '../../core/http.js';

const codes = {
  ACCESS_DENIED: 'PERMISSION_DENIED',
  STALE_BASE: 'STALE_BASE',
  INVALID_EDIT: 'BUSINESS_REJECTED',
  IDEMPOTENCY_CONFLICT: 'CONFLICT',
  LIMIT_EXCEEDED: 'BUSINESS_REJECTED',
  RATE_LIMITED: 'RATE_LIMITED',
  FILE_NOT_READABLE: 'BUSINESS_REJECTED',
  NOT_FOUND: 'NOT_FOUND',
  UNAVAILABLE: 'UPSTREAM',
} as const;
const max = 128 * 1024;
export function sizeCheck(name: string, args: Record<string, unknown>) {
  if (
    Buffer.byteLength(
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    ) > max
  )
    invalid('MCP 请求超过 128 KiB');
}
function error(text: string | undefined) {
  const key =
    typeof text === 'string' && Object.hasOwn(codes, text) ? (text as keyof typeof codes) : undefined;
  if (!key) return new CliError('UPSTREAM', '工具执行失败');
  return new CliError(
    codes[key],
    key === 'STALE_BASE' ? '基线已变更，请重新列出文件后核对' : '工作区工具拒绝请求',
    { serviceCode: key },
  );
}
export async function invoke(c: Context, args: Record<string, unknown>) {
  const name = String(c.op.source).split(' ')[2]!;
  const write = c.op.effect === 'proposal';
  sizeCheck(name, args);
  const key = await boundCredential(c, 'seek-mcp');
  if (!key.clientId || !key.expires || key.expires <= Date.now())
    throw new CliError('AUTH_EXPIRED', 'Seek 授权已过期，请重新登录');
  if (!c.op.requiredScopes?.every((s) => key.scopes?.includes(s)))
    throw new CliError('PERMISSION_DENIED', '当前连接缺少所需的工作区授权');
  const { Client, StreamableHTTPClientTransport } = await import('@modelcontextprotocol/client');
  const client = new Client(
    { name: 'cinacli', version: catalog.version },
    { capabilities: {}, versionNegotiation: { mode: 'legacy' } },
  );
  const target = new URL('/mcp', c.origin);
  let dispatched = false;
  let failure: CliError | undefined;
  const transport = new StreamableHTTPClientTransport(target, {
    reconnectionOptions: {
      maxRetries: 0,
      initialReconnectionDelay: 0,
      maxReconnectionDelay: 0,
      reconnectionDelayGrowFactor: 1,
    },
    fetch: async (url, init) => {
      try {
        if (String(url) !== target.href) mismatch();
        if (init?.method === 'GET') return new Response(null, { status: 405 });
        if (init?.method !== 'POST' || typeof init.body !== 'string') mismatch();
        if (Buffer.byteLength(init.body) > max) invalid('MCP 请求超过 128 KiB');
        const req = JSON.parse(init.body);
        if (!['initialize', 'notifications/initialized', 'tools/list', 'tools/call'].includes(req.method))
          mismatch();
        if (req.method === 'tools/call') {
          if (req.params?.name !== name || dispatched) mismatch();
          dispatched = true;
        }
        const headers = new Headers(init.headers);
        headers.set('Authorization', 'Bearer ' + key.token);
        const response = await (c.fetchImpl ?? fetch)(target, {
          ...init,
          headers,
          credentials: 'omit',
          redirect: 'manual',
          cache: 'no-store',
          signal: c.signal,
        });
        if (!response.ok) {
          await response.body?.cancel();
          if (write && dispatched && response.status >= 500) throw unknownOutcome();
          throw httpError(response.status, response.headers);
        }
        const bytes = await readBytes(response, 1024 * 1024);
        return new Response(bytes.byteLength ? new Uint8Array(bytes) : null, {
          status: response.status,
          headers: response.headers,
        });
      } catch (e) {
        failure =
          e instanceof CliError
            ? e
            : write && dispatched
              ? unknownOutcome()
              : new CliError('NETWORK', '无法连接工作区');
        throw failure;
      }
    },
  });
  const signal = c.signal;
  try {
    await client.connect(transport, { signal });
    const listed = await client.listTools({}, { signal });
    const available = listed.tools.filter((t) => t.name === name);
    if (available.length !== 1 || (!write && available[0]?.annotations?.readOnlyHint === false))
      throw new CliError('CAPABILITY_UNAVAILABLE', '此连接未开放指定工具');
    const result = await client.callTool({ name, arguments: args }, { signal });
    if (result.isError) {
      const first = result.content[0];
      throw error(first?.type === 'text' ? first.text : undefined);
    }
    if (!result.structuredContent)
      throw write ? unknownOutcome() : new CliError('CONTRACT_MISMATCH', '工作区未返回结构化结果');
    return result.structuredContent;
  } catch (e) {
    if (signal.aborted) throw aborted(signal, write && dispatched);
    if (failure) throw failure;
    if (e instanceof CliError) throw e;
    if (write && dispatched) throw unknownOutcome();
    return mismatch();
  } finally {
    await client.close().catch(() => {});
  }
}

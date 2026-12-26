import { z } from 'zod';
import { empty } from '../../contracts/common.js';
import type { Context, Registry } from '../../contracts/types.js';
import { mismatch } from '../../core/errors.js';
import { checkHttp, httpError, type Received } from '../../core/http.js';
import { checkResource, seekLogin } from './login.js';
import { seekTools } from './tools.js';

function accessStatus(r: Received) {
  if (r.status === 204) return 'accepted';
  if (r.status === 401 || r.status === 403) return 'login-required';
  if (r.status === 404) return r.body === 'Cloudflare Access is disabled.' ? 'disabled' : 'route-missing';
  if (r.status === 503) return 'misconfigured';
  if (r.status >= 300 && r.status < 400) return 'redirect';
  if (r.status === 200 && r.headers.get('content-type')?.includes('text/html')) return 'html';
  if (r.status >= 400) throw httpError(r.status, r.headers);
  return mismatch();
}
async function status(c: Context) {
  const probe = (path: string) =>
    c.transport.request({ url: new URL(path, c.origin), method: 'GET', maxBytes: 256 * 1024 }, c.signal);
  const access = accessStatus(await probe('/api/session'));
  const resource = await probe('/.well-known/oauth-protected-resource/mcp');
  let mcp: string;
  if (resource.status === 404) mcp = 'unavailable';
  else if (resource.status === 401 || resource.status === 403) mcp = 'protected';
  else if (resource.status >= 300 && resource.status < 400) mcp = 'redirect';
  else if (resource.status === 200 && resource.headers.get('content-type')?.includes('text/html'))
    mcp = 'html';
  else {
    checkResource(checkHttp(resource), c.origin);
    mcp = 'advertised';
  }
  return {
    data: {
      access,
      mcp,
      reason: mcp === 'advertised' ? 'metadata-verified' : 'external-access-not-confirmed',
    },
  };
}
export const registry: Registry = {
  ...seekTools,
  'seek.login': seekLogin,
  'seek.status': {
    zh: '诊断站点访问状态和外部 MCP 能力',
    en: 'Check Access and external MCP availability',
    ref: 'packages/workshop-backend/src/access-http.ts',
    keywords: ['工作区', '连接', '诊断'],
    example: 'cina seek status',
    input: empty,
    output: z.object({ access: z.string(), mcp: z.string(), reason: z.string() }),
    columns: ['access', 'mcp', 'reason'],
    manual: true,
    execute: status,
  },
};

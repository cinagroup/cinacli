import { z } from 'zod';
import { checked } from '../../contracts/common.js';
import type { Context, Spec } from '../../contracts/types.js';
import { vault } from '../../core/credentials.js';
import { CliError, mismatch } from '../../core/errors.js';
import { checkHttp } from '../../core/http.js';
import { authorize, interactive, oauthFlow } from '../../core/oauth.js';

const names = ['catalog:read', 'source:read', 'draft:propose'];
const levels = ['catalog', 'source', 'propose'] as const;
export function checkResource(body: unknown, origin: string) {
  return checked(
    z.object({ resource: z.literal(origin + '/mcp'), authorization_servers: z.tuple([z.literal(origin)]) }),
    body,
  );
}
async function get(c: Context, path: string) {
  const r = await c.transport.request(
    { url: new URL(path, c.origin), method: 'GET', maxBytes: 256 * 1024 },
    c.signal,
  );
  if (r.status === 404 || (r.status >= 300 && r.status < 400))
    throw new CliError('CAPABILITY_UNAVAILABLE', '该实例没有开放外部 MCP');
  return checkHttp(r);
}
async function login(c: Context) {
  interactive(c);
  const { origin } = c;
  if (c.args.access === 'propose' && !c.profile.features?.seekProposals)
    throw new CliError('CAPABILITY_UNAVAILABLE', '当前环境未启用 seekProposals');
  const requested = names.slice(0, levels.findIndex((s) => s === c.args.access) + 1);
  const key = vault(c, 'seek-mcp', c.store);
  return key.lock(() =>
    oauthFlow(c, async () => {
      await key.saved();
      const { resource } = checkResource(await get(c, '/.well-known/oauth-protected-resource/mcp'), origin);
      const as = checked(
        z.object({
          issuer: z.literal(origin),
          authorization_response_iss_parameter_supported: z.boolean().optional(),
          registration_endpoint: z.literal(origin + '/oauth/register'),
          authorization_endpoint: z.literal(origin + '/oauth/authorize'),
          token_endpoint: z.literal(origin + '/oauth/token'),
          scopes_supported: z.array(z.string()),
          code_challenge_methods_supported: z.array(z.string()),
          token_endpoint_auth_methods_supported: z.array(z.string()),
        }),
        await get(c, '/.well-known/oauth-authorization-server'),
      );
      if (
        !requested.every((s) => as.scopes_supported.includes(s)) ||
        !as.code_challenge_methods_supported.includes('S256') ||
        !as.token_endpoint_auth_methods_supported.includes('none')
      )
        throw new CliError('CAPABILITY_UNAVAILABLE', '实例未声明所需权限或原生客户端支持');
      const scope = requested.join(' ');
      const { tokens, client } = await authorize(c, async (redirect) => {
        const body = JSON.stringify({
          client_name: 'CinaCLI',
          redirect_uris: [redirect],
          grant_types: ['authorization_code'],
          response_types: ['code'],
          token_endpoint_auth_method: 'none',
          scope,
        });
        const res = await c.transport.request(
          {
            url: new URL(as.registration_endpoint),
            method: 'POST',
            body,
            headers: { 'Content-Type': 'application/json' },
            maxBytes: 65536,
            effectful: true,
          },
          c.signal,
        );
        const client = checked(
          z.object({
            client_id: z.string().min(1).max(256),
            token_endpoint_auth_method: z.literal('none'),
            redirect_uris: z.tuple([z.literal(redirect)]),
          }),
          checkHttp(res),
        );
        return { client: { client_id: client.client_id }, as, scope, resource };
      });
      if (
        !tokens.expires_in ||
        tokens.expires_in > 600 ||
        tokens.refresh_token ||
        !Number.isInteger(tokens.expires_in)
      )
        mismatch();
      const granted = new Set((tokens.scope ?? scope).split(' '));
      const scopes = requested.filter((s) => granted.has(s));
      if (!scopes.includes('catalog:read')) throw new CliError('PERMISSION_DENIED', '未获目录授权');
      const expires = Date.now() + tokens.expires_in * 1000;
      await key.write({ clientId: client.client_id, token: tokens.access_token, scopes, expires });
      return { data: { resource, scopes, expiresAt: new Date(expires).toISOString() } };
    }),
  );
}
export const seekLogin: Spec = {
  zh: '向试点实例单独申请工作区访问权限',
  en: 'Authorize access to a Seek MCP deployment',
  ref: 'packages/workshop-mcp/src/oauth.ts',
  example: 'cina seek login --access source',
  input: z.strictObject({ access: z.enum(levels).default('catalog') }),
  output: z.object({ resource: z.url(), scopes: z.array(z.string()), expiresAt: z.iso.datetime() }),
  manual: true,
  timeoutMs: 300000,
  execute: login,
};

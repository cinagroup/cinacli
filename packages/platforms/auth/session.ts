import * as oauth from 'oauth4webapi';
import { z } from 'zod';
import { checked } from '../../contracts/common.js';
import type { Context, Registry } from '../../contracts/types.js';
import { type Credential, vault } from '../../core/credentials.js';
import { asCliError, CliError, configError, mismatch } from '../../core/errors.js';
import { checkHttp } from '../../core/http.js';
import { authorize, interactive, oauthFlow, options } from '../../core/oauth.js';
import { validateIssuer } from './issuer.js';

const ref = 'packages/oauth-provider/src/metadata.ts';
const subject = z.string().min(1).max(512);
const loggedIn = z.object({
  issuer: z.url(),
  sub: subject,
  scopes: z.array(z.string()),
  expiresAt: z.iso.datetime(),
});
const user = z.object({ sub: subject, name: z.string().nullable().optional(), email: z.string().optional() });
const email = z.boolean().default(false);
const authStore = (c: Context) => vault(c, 'auth-oidc', c.store);
const noAuth = () => new CliError('AUTH_EXPIRED', '当前授权不可用，请使用 cina auth login 重新登录');
async function discovery(c: Context) {
  const client_id = c.profile.auth?.clientId ?? configError('请在 auth.clientId 中配置已登记的公共客户端');
  const data = checkHttp(
    await c.transport.request(
      { url: new URL('/.well-known/openid-configuration', c.origin), method: 'GET', maxBytes: 256 * 1024 },
      c.signal,
    ),
  );
  const as = validateIssuer(data, c.origin);
  return { as, client: { client_id } };
}
type Registration = Awaited<ReturnType<typeof discovery>>;
async function verify(c: Context, { as, client }: Registration, key: Credential) {
  if (!key.subject || !key.scopes?.includes('openid')) throw noAuth();
  const r = await oauth.userInfoRequest(as, client, key.token, options(c, { [as.userinfo_endpoint]: 'GET' }));
  const info = await oauth.processUserInfoResponse(as, client, key.subject, r);
  if (info.sub !== key.subject) mismatch();
  return {
    sub: info.sub,
    name: key.scopes.includes('profile') ? info.name : undefined,
    email: c.args.email && key.scopes.includes('email') ? info.email : undefined,
  };
}
function record(
  tokens: oauth.TokenEndpointResponse,
  sub: string,
  requested: string[],
  clientId: string,
): Credential {
  const scopes = tokens.scope === undefined ? requested : tokens.scope.split(' ').filter(Boolean);
  if (
    !scopes.includes('openid') ||
    !tokens.expires_in ||
    !Number.isSafeInteger(tokens.expires_in) ||
    tokens.expires_in <= 0 ||
    tokens.token_type !== 'bearer'
  )
    mismatch();
  return {
    subject: sub,
    clientId,
    token: tokens.access_token,
    refresh: scopes.includes('offline_access') ? tokens.refresh_token : undefined,
    scopes: scopes.filter((s) => requested.includes(s)),
    expires: Date.now() + tokens.expires_in * 1000,
  };
}
async function login(c: Context) {
  interactive(c);
  const key = authStore(c);
  return key.lock(() =>
    oauthFlow(c, async () => {
      await key.saved();
      const reg = await discovery(c);
      const { as, client } = reg;
      const scopes = [
        'openid',
        'profile',
        ...(c.args.email ? ['email'] : []),
        ...(c.args.offline ? ['offline_access'] : []),
      ];
      if (
        !as.code_challenge_methods_supported?.includes('S256') ||
        !as.token_endpoint_auth_methods_supported?.includes('none') ||
        !as.id_token_signing_alg_values_supported?.some((alg) =>
          ['ES256', 'RS256', 'EdDSA', 'Ed25519', 'PS256'].includes(alg),
        ) ||
        scopes.some((scope) => as.scopes_supported && !as.scopes_supported.includes(scope))
      )
        throw new CliError('CAPABILITY_UNAVAILABLE', '当前发行者未声明所需范围、签名、公共客户端或 PKCE');
      const { claims, tokens } = await authorize(c, async () => ({
        as,
        client,
        scope: scopes.join(' '),
        oidc: true,
      }));
      const sub = checked(subject, claims?.sub);
      const saved = record(tokens, sub, scopes, client.client_id);
      await verify(c, reg, saved);
      const data = checked(loggedIn, {
        issuer: as.issuer,
        sub,
        scopes: saved.scopes,
        expiresAt: new Date(saved.expires!).toISOString(),
      });
      await key.write(saved);
      return { data };
    }),
  );
}
async function whoami(c: Context) {
  const key = authStore(c);
  return key.lock(() =>
    oauthFlow(c, async () => {
      let current = await key.load();
      if (current.clientId !== c.profile.auth?.clientId || !current.subject) throw noAuth();
      const reg = await discovery(c);
      const { as, client } = reg;
      if (!current.expires || current.expires <= Date.now() + 5000) {
        if (
          !current.refresh ||
          !current.scopes?.includes('offline_access') ||
          !as.grant_types_supported?.includes('refresh_token') ||
          !as.token_endpoint_auth_methods_supported?.includes('none')
        )
          throw noAuth();
        const http = options(c, { [as.token_endpoint]: 'POST', [as.jwks_uri]: 'GET' });
        const old = current;
        try {
          const res = await oauth.refreshTokenGrantRequest(as, client, oauth.None(), current.refresh, http);
          const tokens = await oauth.processRefreshTokenResponse(as, client, res);
          if (tokens.id_token) {
            await oauth.validateApplicationLevelSignature(as, res, http);
            if (oauth.getValidatedIdTokenClaims(tokens)?.sub !== old.subject) mismatch();
          }
          current = record(tokens, old.subject!, old.scopes!, client.client_id);
          if (current.scopes?.includes('offline_access')) current.refresh ??= old.refresh;
          const data = await verify(c, reg, current);
          await key.write(current);
          return { data };
        } catch (e) {
          await key.forget();
          throw e;
        }
      }
      return { data: await verify(c, reg, current) };
    }),
  );
}
async function logout(c: Context) {
  const key = authStore(c);
  return key.lock(async () => {
    const existing = await key.saved();
    if (!existing) return { data: { localRemoved: false, remoteRevocation: 'no-session' } };
    let failed: CliError | undefined;
    if (c.args.revoke)
      try {
        await oauthFlow(c, async () => {
          const { as, client } = await discovery(c);
          if (!as.revocation_endpoint || !as.revocation_endpoint_auth_methods_supported?.includes('none'))
            throw new CliError('CAPABILITY_UNAVAILABLE', '未声明支持公共客户端撤销');
          for (const token of [existing.refresh, existing.token]) {
            if (!token) continue;
            const res = await oauth.revocationRequest(
              as,
              client,
              oauth.None(),
              token,
              options(c, { [as.revocation_endpoint]: 'POST' }),
            );
            await oauth.processRevocationResponse(res);
          }
        });
      } catch (e) {
        failed = asCliError(e);
      }
    const localRemoved = await key.forget();
    if (failed)
      throw new CliError(failed.code, '无法确认服务端撤销，请在账号中心核对授权', {
        localRemoved,
        remoteRevocation: 'unconfirmed',
      });
    return { data: { localRemoved, remoteRevocation: c.args.revoke ? 'confirmed' : 'not-requested' } };
  });
}
export const authSessions: Registry = {
  'auth.login': {
    manual: true,
    zh: '使用浏览器和 PKCE 登录身份服务',
    en: 'Sign in via browser and PKCE',
    example: 'cina auth login',
    ref,
    timeoutMs: 300000,
    input: z.strictObject({ email, offline: z.boolean().default(false) }),
    sensitive: ['email'],
    output: loggedIn,
    execute: login,
  },
  'auth.whoami': {
    manual: true,
    zh: '核对当前已授权的用户身份',
    en: 'Verify the authorized subject using UserInfo',
    example: 'cina auth whoami',
    ref,
    input: z.strictObject({ email }),
    sensitive: ['email'],
    output: user,
    execute: whoami,
  },
  'auth.logout': {
    manual: true,
    zh: '退出本地身份服务会话，按需申请撤销',
    en: 'Remove local authorization and optionally revoke it',
    example: 'cina auth logout --revoke',
    ref,
    input: z.strictObject({ revoke: z.boolean().default(false) }),
    output: z.object({
      localRemoved: z.boolean(),
      remoteRevocation: z.enum(['confirmed', 'not-requested', 'no-session']),
    }),
    execute: logout,
  },
};

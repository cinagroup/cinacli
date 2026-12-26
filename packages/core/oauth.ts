import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import * as oauth from 'oauth4webapi';
import type { Context } from '../contracts/types.js';
import { CliError, mismatch } from './errors.js';
import { aborted, readBytes } from './http.js';

export function interactive(c: Context) {
  if (!c.options.interactive) throw new CliError('INTERACTIVE_AUTH_REQUIRED', '请在交互终端中使用浏览器授权');
}
async function openUrl(url: URL) {
  const [command, ...args] =
    process.platform === 'darwin'
      ? ['open', url.href]
      : process.platform === 'win32'
        ? ['rundll32.exe', 'url.dll,FileProtocolHandler', url.href]
        : ['xdg-open', url.href];
  const child = spawn(command!, args, { stdio: 'ignore', windowsHide: true, shell: false });
  try {
    await once(child, 'spawn');
  } catch {
    throw new CliError('INTERACTIVE_AUTH_REQUIRED', '无法启动系统浏览器');
  }
  child.unref();
}
export async function oauthFlow<T>(c: Context, fn: () => Promise<T>) {
  try {
    return await fn();
  } catch (e) {
    if (c.signal.aborted) throw aborted(c.signal);
    if (e instanceof CliError) throw e;
    if (e instanceof oauth.AuthorizationResponseError || e instanceof oauth.ResponseBodyError)
      throw new CliError('AUTH_REQUIRED', '授权被拒绝或凭据已失效，请重新登录');
    throw new CliError('CONTRACT_MISMATCH', '无法验证授权响应，请核对客户端登记、签名和部署配置');
  }
}
export function options(c: Context, endpoints: Record<string, string>) {
  return {
    [oauth.allowInsecureRequests]: c.profile.environment === 'test' && c.origin.startsWith('http://'),
    signal: c.signal,
    [oauth.customFetch]: async (url: string, init: RequestInit) => {
      if (new URL(url).origin !== c.origin || endpoints[url] !== init.method) mismatch();
      let response: Response;
      try {
        response = await (c.fetchImpl ?? fetch)(url, {
          ...init,
          signal: c.signal,
          credentials: 'omit',
          redirect: 'manual',
          cache: 'no-store',
        });
      } catch {
        throw new CliError('NETWORK', '授权服务连接失败');
      }
      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel();
        mismatch();
      }
      const bytes = await readBytes(response, 1024 * 1024);
      return new Response(bytes.byteLength ? new Uint8Array(bytes) : null, {
        status: response.status,
        headers: response.headers,
      });
    },
  };
}
type ClientSetup = {
  client: oauth.Client;
  as: oauth.AuthorizationServer;
  scope: string;
  resource?: string;
  oidc?: boolean;
};
export async function authorize(c: Context, prepare: (uri: string) => Promise<ClientSetup>) {
  interactive(c);
  const state = oauth.generateRandomState();
  const nonce = oauth.generateRandomNonce();
  const verifier = oauth.generateRandomCodeVerifier();
  const challenge = await oauth.calculatePKCECodeChallenge(verifier);
  let redirect: URL | undefined;
  const callback = Promise.withResolvers<URL>();
  const server = createServer({ maxHeaderSize: 16384, requestTimeout: 5000 }, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'text/plain;charset=utf-8');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Connection', 'close');
    const target = redirect && req.url?.startsWith('/oauth/callback?') ? URL.parse(req.url, redirect) : null;
    if (
      !redirect ||
      req.method !== 'GET' ||
      req.headers.host !== redirect.host ||
      target?.origin !== redirect.origin ||
      target.pathname !== redirect.pathname ||
      target.hash ||
      target.searchParams.getAll('state').length !== 1 ||
      target.searchParams.get('state') !== state ||
      target.searchParams.getAll('code').length + target.searchParams.getAll('error').length !== 1
    ) {
      res.writeHead(400);
      res.end('Invalid callback');
      return;
    }
    redirect = undefined;
    res.end('请返回 CinaCLI 查看授权结果。');
    callback.resolve(target);
  });
  const stop = () => callback.reject(aborted(c.signal));
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening', { signal: c.signal });
    const bound = server.address();
    if (!bound || typeof bound === 'string') mismatch();
    const uri = 'http://127.0.0.1:' + bound.port + '/oauth/callback';
    const { client, as, scope, resource, oidc } = await prepare(uri);
    if (!as.authorization_endpoint || !as.token_endpoint || as.issuer !== c.origin) mismatch();
    const browser = new URL(as.authorization_endpoint);
    if (browser.origin !== c.origin || browser.username || browser.password || browser.search || browser.hash)
      mismatch();
    browser.search = new URLSearchParams({
      client_id: client.client_id,
      response_type: 'code',
      redirect_uri: uri,
      state,
      scope,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      ...(oidc ? { nonce } : {}),
      ...(resource ? { resource } : {}),
    }).toString();
    redirect = new URL(uri);
    if (c.signal.aborted) throw aborted(c.signal);
    c.signal.addEventListener('abort', stop, { once: true });
    const [returned] = await Promise.all([callback.promise, (c.openBrowser ?? openUrl)(browser)]);
    server.close();
    const params = oauth.validateAuthResponse(as, client, returned, state);
    const transport = options(c, {
      [as.token_endpoint]: 'POST',
      ...(as.jwks_uri ? { [as.jwks_uri]: 'GET' } : {}),
    });
    const res = await oauth.authorizationCodeGrantRequest(as, client, oauth.None(), params, uri, verifier, {
      ...transport,
      additionalParameters: resource ? { resource } : undefined,
    });
    const tokens = await oauth.processAuthorizationCodeResponse(
      as,
      client,
      res,
      oidc ? { expectedNonce: nonce, requireIdToken: true } : {},
    );
    if (tokens.token_type !== 'bearer' || !tokens.expires_in || tokens.expires_in <= 0) mismatch();
    if (oidc) await oauth.validateApplicationLevelSignature(as, res, transport);
    return { tokens, client, claims: oauth.getValidatedIdTokenClaims(tokens) };
  } finally {
    c.signal.removeEventListener('abort', stop);
    server.close();
    server.closeAllConnections();
  }
}

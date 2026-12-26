import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { vault } from '../../packages/core/credentials.js';
import { origin, response, selection, setup } from '../helpers.js';

const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const meta = {
  issuer: origin,
  authorization_endpoint: origin + '/authorize',
  token_endpoint: origin + '/token',
  jwks_uri: origin + '/jwks',
  userinfo_endpoint: origin + '/userinfo',
  revocation_endpoint: origin + '/revoke',
  code_challenge_methods_supported: ['S256'],
  token_endpoint_auth_methods_supported: ['none'],
  id_token_signing_alg_values_supported: ['ES256'],
  grant_types_supported: ['authorization_code', 'refresh_token'],
  revocation_endpoint_auth_methods_supported: ['none'],
};
const encode = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
function signed(claims: Record<string, unknown>) {
  const data = encode({ alg: 'ES256', kid: 'test' }) + '.' + encode(claims);
  const sig = sign('sha256', Buffer.from(data), { key: privateKey, dsaEncoding: 'ieee-p1363' });
  return data + '.' + sig.toString('base64url');
}
let home: string;
beforeAll(async () => {
  home = await mkdtemp(join(tmpdir(), 'cina-oauth-'));
  for (const k of ['HOME', 'APPDATA', 'XDG_CONFIG_HOME', 'USERPROFILE']) vi.stubEnv(k, home);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await rm(home, { recursive: true, force: true });
});
function fakeIssuer(fail = '') {
  let state: URLSearchParams, callback: URL;
  const fixture = setup(() => response(meta));
  const observations: string[] = [];
  const openBrowser = async (url: URL) => {
    state = url.searchParams;
    callback = new URL(state.get('redirect_uri')!);
    callback.searchParams.set('code', 'test-code');
    callback.searchParams.set('state', 'wrong');
    observations.push('bad-state-' + (await fetch(callback)).status);
    callback.searchParams.set('state', state.get('state')!);
    observations.push('ok-state-' + (await fetch(callback)).status);
  };
  const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
    if (init.redirect !== 'manual') throw Error();
    const path = new URL(url).pathname;
    observations.push(path);
    if (path === '/jwks')
      return Response.json({
        keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'test', alg: 'ES256', use: 'sig' }],
      });
    if (path === '/revoke') return new Response(null, { status: fail === 'revoke' ? 403 : 200 });
    if (path === '/userinfo')
      return Response.json({
        sub: fail === 'userinfo' ? 'other' : 'one',
        email: 'fake@example.test',
        name: 'Test',
        metadata: 'private',
      });
    if (path !== '/token') throw Error();
    const form = new URLSearchParams(String(init.body));
    if (form.get('grant_type') === 'refresh_token')
      return Response.json({
        access_token: 'fresh-secret',
        token_type: 'Bearer',
        expires_in: 300,
        refresh_token: 'rotated',
      });
    const hash = createHash('sha256').update(form.get('code_verifier')!).digest('base64url');
    if (hash !== state.get('code_challenge') || form.get('code') !== 'test-code' || form.has('client_secret'))
      throw Error();
    const now = Math.floor(Date.now() / 1000);
    const claims = {
      iss: origin,
      sub: 'one',
      aud: fail === 'audience' ? 'other' : 'example',
      iat: now,
      exp: now + 300,
      nonce: fail === 'nonce' ? 'wrong' : state.get('nonce'),
    };
    const token = signed(claims);
    return Response.json({
      id_token: fail === 'signature' ? token.slice(0, -6) + 'aaaaaa' : token,
      token_type: 'Bearer',
      access_token: 'access-secret',
      refresh_token: 'refresh-secret',
      expires_in: 300,
      scope: state.get('scope'),
    });
  });
  Object.assign(fixture.runtime, { openBrowser, fetchImpl });
  return { ...fixture, observations, getCallback: () => callback };
}
it('OAuth code, state, PKCE, ES256, subject, scope and explicit revocation', async () => {
  const { run, observations, getCallback, store } = fakeIssuer();
  const loggedIn = await run(
    'auth.login',
    { email: true, offline: true },
    { interactive: true, timeoutMs: 5000 },
  );
  expect(observations).toEqual(['bad-state-400', 'ok-state-200', '/token', '/jwks', '/userinfo']);
  expect(JSON.stringify(loggedIn)).not.toMatch(/secret|private|fake@/);
  await expect(fetch(getCallback())).rejects.toThrow();
  expect(JSON.stringify(await run('auth.whoami'))).not.toContain('fake@');
  expect((await run('auth.whoami', { email: true })).data).toMatchObject({
    sub: 'one',
    email: 'fake@example.test',
  });
  const key = vault(selection, 'auth-oidc', store);
  await key.write({ ...(await key.load()), expires: 1 });
  await Promise.all([run('auth.whoami'), run('auth.whoami')]);
  expect(observations.filter((x) => x === '/token')).toHaveLength(2);
  expect((await key.load()).token).toBe('fresh-secret');
  expect((await run('auth.logout', { revoke: true })).data).toEqual({
    localRemoved: true,
    remoteRevocation: 'confirmed',
  });
  expect(observations.filter((x) => x === '/revoke')).toHaveLength(2);
  expect(await key.saved()).toBeNull();
});
it.each(['nonce', 'signature', 'audience', 'userinfo'])(
  'refuses invalid %s without persisting tokens',
  async (fail) => {
    const { run, store } = fakeIssuer(fail);
    await expect(run('auth.login', {}, { interactive: true, timeoutMs: 5000 })).rejects.toMatchObject({
      code: 'CONTRACT_MISMATCH',
    });
    expect(store.set).not.toHaveBeenCalled();
  },
);
it('requires TTY, omits unrequested email and reports failed revocation', async () => {
  const { run, store, request } = fakeIssuer('revoke');
  await expect(run('auth.login')).rejects.toMatchObject({ code: 'INTERACTIVE_AUTH_REQUIRED' });
  expect(request).not.toHaveBeenCalled();
  await expect(run('auth.whoami')).rejects.toMatchObject({ code: 'AUTH_REQUIRED' });
  await run('auth.login', {}, { interactive: true });
  expect(JSON.stringify(await run('auth.whoami', { email: true }))).not.toContain('fake@');
  await expect(run('auth.logout', { revoke: true })).rejects.toMatchObject({
    details: { localRemoved: true, remoteRevocation: 'unconfirmed' },
  });
  expect(store.remove).toHaveBeenCalledOnce();
});

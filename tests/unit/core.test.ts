import { expect, it, vi } from 'vitest';
import { search, tools } from '../../packages/cli/directory.js';
import { parse } from '../../packages/cli/parse.js';
import { parseProfile } from '../../packages/core/config.js';
import { credentialKey, vault } from '../../packages/core/credentials.js';
import { buildUrl } from '../../packages/core/execute.js';
import { checkHttp, createTransport, parseRetryAfter } from '../../packages/core/http.js';
import { mockStore, origin, profile, selection } from '../helpers.js';

it.each([
  'shop products list --page 1 --page 2',
  'shop products list --unknown',
  'shop products list --page 1x',
  'auth discover --yes',
  'shop products get 23 4',
  'shop products list -p',
  'shop products list --page -2',
  'token catalog list --url https://x',
  'profile use',
  'shop products list --foo.bar 1',
  'shop products list --limit --profile p',
])('reject %s', async (argv) => {
  await expect(parse(argv.split(' '), () => {})).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
});
it('keeps literal IDs and maps numeric parameters', async () => {
  expect(
    await parse(['--profile', 'sandbox', 'shop', 'products', 'get', '007', '--dry-run'], () => {}),
  ).toMatchObject({ values: { id: '007' }, options: { dryRun: true, profile: 'sandbox' } });
  expect(await parse(['shop', 'products', 'list', '--page=3'], () => {})).toMatchObject({
    values: { page: 3 },
  });
});
it('indexes Chinese terms and only exposes public tools', async () => {
  expect((await search('查询公开模型', undefined, false))[0]?.command).toBe('cina token catalog list');
  const list = (await tools(undefined, false)).tools;
  expect(list).toHaveLength(6);
  expect(
    list.every((t) => t.annotations.readOnlyHint && !JSON.stringify(t.inputSchema).includes('profile')),
  ).toBe(true);
});
it.each(['..', '.', '../a', '%2F', '%252f', 'a?x', 'a/b', 'a\\b', ''])('reject unsafe segment %s', (v) =>
  expect(() => buildUrl(origin, '/a/{id}', { id: v })).toThrow(),
);
it.each([
  'http://localhost:1234',
  'https://a:b@a.test',
  'https://x.test/a',
  'https://x.test?x',
  'file:///x',
  'https://x.test/',
  'https://x.test#x',
])('reject bad origin %s', (v) =>
  expect(() => parseProfile({ version: 1, environment: 'production', endpoints: { auth: v } })).toThrow(),
);
it('partitions keychain by origin, profile, client and role', async () => {
  const key = credentialKey(selection, 'auth-oidc');
  for (const other of [
    { ...selection, name: 'other' },
    { ...selection, profile: { ...profile, auth: { clientId: 'x' } } },
    { ...selection, profile: { ...profile, endpoints: { auth: 'https://other.example' } } },
  ])
    expect(credentialKey(other, 'auth-oidc')).not.toBe(key);
  const store = mockStore();
  await vault(selection, 'shop-admin', store).write({ token: 'synthetic' });
  expect(await vault(selection, 'shop-kefu', store).saved()).toBeNull();
  expect(await vault(selection, 'shop-supplier', store).saved()).toBeNull();
});
it('no automatic redirects or credentials, no retry past deadline', async () => {
  const fn = vi.fn(async () => new Response('secret', { status: 429, headers: { 'retry-after': '60' } }));
  const r = await createTransport(fn).request(
    { url: new URL(origin), method: 'GET', retry: true, deadline: Date.now() + 1000 },
    AbortSignal.timeout(1000),
  );
  expect(fn).toHaveBeenCalledExactlyOnceWith(
    new URL(origin),
    expect.objectContaining({ redirect: 'manual', credentials: 'omit' }),
  );
  expect(() => checkHttp(r)).toThrow();
  expect(parseRetryAfter('60')).toBe(60);
});
it('retries anonymous safe reads only', async () => {
  const fn = vi.fn(async () => Response.json([])).mockRejectedValueOnce(new Error('secret'));
  const req = { method: 'GET', url: new URL(origin), retry: true };
  await createTransport(fn).request(req, AbortSignal.timeout(1000));
  expect(fn).toHaveBeenCalledTimes(2);
  const fail = vi.fn(async () => {
    throw Error('secret');
  });
  await expect(
    createTransport(fail).request({ ...req, effectful: true, method: 'POST' }, AbortSignal.timeout(1000)),
  ).rejects.toMatchObject({ code: 'OUTCOME_UNKNOWN' });
  expect(fail).toHaveBeenCalledTimes(1);
});
it('limits bytes and supports cancellation', async () => {
  const req = { method: 'GET', url: new URL(origin), maxBytes: 1 };
  const http = createTransport(async () => Response.json({ bad: 'secret' }));
  await expect(http.request(req, AbortSignal.timeout(1000))).rejects.toMatchObject({
    code: 'CONTRACT_MISMATCH',
  });
  await expect(http.request(req, AbortSignal.abort())).rejects.toMatchObject({ code: 'INTERRUPTED' });
});

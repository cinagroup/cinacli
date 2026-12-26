import { expect, it } from 'vitest';
import { commands, schema } from '../../packages/cli/directory.js';
import type { Args } from '../../packages/contracts/types.js';
import { envelope, origin, response, setup } from '../helpers.js';

const discovery = {
  issuer: origin,
  authorization_endpoint: origin + '/authorize',
  token_endpoint: origin + '/token',
  userinfo_endpoint: origin + '/userinfo',
  jwks_uri: origin + '/jwks',
};
const model = {
  id: 'acme/a',
  slug: 'a',
  vendor: 'acme',
  display_name: null,
  protocols: [],
  route_groups: [],
  inbound: [],
  context_window: null,
  max_tokens: 1024,
};
const catalog = (data: unknown, object = 'list') => ({
  object,
  data,
  billing_currency: 'USD',
  generated_at: '2026-01-01T00:00:00.000Z',
});
const product = { id: 7, price: '20.00', store_name: '工具', secret: 'redact-me' };
const cases: Record<string, [Args, string, unknown]> = {
  'auth.discover': [{}, '/.well-known/openid-configuration', discovery],
  'auth.capabilities': [
    {},
    '/api/auth/capabilities',
    {
      version: 5,
      methods: { emailPassword: true, emailOtp: false, phoneOtp: false, passkey: true },
      oauthProviders: [],
      captcha: { siteKey: 'redact-me' },
    },
  ],
  'token.providers.list': [
    {},
    '/catalog/providers',
    catalog([{ id: 'acme', display_name: 'Acme', model_count: 1, protocols: [], route_groups: [] }]),
  ],
  'token.catalog.list': [
    { 'route-groups': 'one,two' },
    '/catalog/models?route_groups=one%2Ctwo',
    catalog([model]),
  ],
  'token.catalog.get': [{ vendor: 'acme', slug: 'a' }, '/catalog/models/acme/a', catalog(model, 'model')],
  'seek.status': [{}, '/api/session', null],
  'shop.categories.list': [
    {},
    '/api/category',
    envelope([{ id: 2, pid: 0, cate_name: 'test', children: [] }]),
  ],
  'shop.products.list': [
    { keyword: 'redact-me &' },
    '/api/products?keyword=redact-me+%26&page=1&limit=10',
    envelope({ list: [product], count: 12 }),
  ],
  'shop.products.get': [
    { id: '7' },
    '/api/product/detail/7',
    envelope({ storeInfo: product, productValue: { x: { unique: 'abc', price: '11.00' } } }),
  ],
};
it('all M1 commands have fixtures', () =>
  expect(Object.keys(cases).sort()).toEqual(
    commands
      .filter((c) => c.stage === 'M1')
      .map((c) => c.id)
      .sort(),
  ));
for (const [id, [args, path, body]] of Object.entries(cases)) {
  it(id + ' anonymous, limited fields and offline preview', async () => {
    const { run, request, store } = setup((req) => {
      if (req.url.pathname === '/api/session') return response(null, 204);
      if (req.url.pathname.endsWith('/mcp'))
        return response({ resource: origin + '/mcp', authorization_servers: [origin] });
      return response(body);
    });
    expect(await schema(id)).toHaveProperty('successSchema');
    const dry = await run(id, args, { dryRun: true });
    expect(request).not.toHaveBeenCalled();
    const result = await run(id, args);
    expect(request.mock.calls[0]?.[0].url.href).toBe(origin + path);
    for (const [req] of request.mock.calls) {
      expect(req.headers).toBeUndefined();
      expect(req.method).toBe('GET');
    }
    expect(store.get).not.toHaveBeenCalled();
    expect(JSON.stringify([dry, result])).not.toContain('redact-me');
    if (id === 'shop.products.list')
      expect(result).toMatchObject({
        data: [{ price: '20.00', id: '7' }],
        meta: { total: 12, page: 1, limit: 10, hasMore: true },
      });
    if (id === 'auth.capabilities') expect(result.data).not.toHaveProperty('methods.emailOtp');
    if (id === 'seek.status') expect(result.data).toMatchObject({ access: 'accepted', mcp: 'advertised' });
  });
  it(id + ' rejects incompatible responses', async () => {
    const { run } = setup(() => response({}));
    await expect(run(id, args)).rejects.toMatchObject({ code: 'CONTRACT_MISMATCH' });
  });
}
it.each([
  [400, 'BUSINESS_REJECTED'],
  [410000, 'AUTH_REQUIRED'],
  [410001, 'AUTH_EXPIRED'],
  [410002, 'PERMISSION_DENIED'],
  [409, 'CONFLICT'],
])('shop business error %i', async (status, code) => {
  const { run } = setup(() => response(envelope(null, status)));
  await expect(run('shop.products.list')).rejects.toMatchObject({ code, details: { serviceCode: status } });
});
it('rejects other issuers and endpoints', async () => {
  const { run } = setup(() => response({ ...discovery, token_endpoint: 'https://other.example/token' }));
  await expect(run('auth.discover')).rejects.toMatchObject({ code: 'CONTRACT_MISMATCH' });
});
it.each([
  [401, 'login-required'],
  [404, 'disabled'],
  [503, 'misconfigured'],
  [302, 'redirect'],
  [200, 'html'],
])('Access %i is separate from MCP', async (status, access) => {
  const { run } = setup((req) =>
    req.url.pathname === '/api/session'
      ? response('Cloudflare Access is disabled.', status, 'text/html')
      : response(null, 404),
  );
  expect((await run('seek.status')).data).toMatchObject({ access, mcp: 'unavailable' });
});

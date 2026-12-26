import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { parse } from '../../packages/cli/parse.js';
import type { Args } from '../../packages/contracts/types.js';
import { vault } from '../../packages/core/credentials.js';
import { envelope, profile, response, selection, setup } from '../helpers.js';

let dir: string;
const marker = 'private-data';
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'cina partner-'));
  for (const k of ['HOME', 'USERPROFILE', 'APPDATA', 'XDG_CONFIG_HOME']) vi.stubEnv(k, dir);
  vi.stubEnv('CINA_SHOP_OUT_TOKEN', undefined);
  vi.stubEnv('CINA_SHOP_APP_SECRET', 'app-key');
  await writeFile(join(dir, 'remark'), marker);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});
const exp_time = Math.floor(Date.now() / 1000) + 60;
const id = 'shop.partner.';
const flags = { shopVisibility: true, shopAdminWrites: true, shopSupplierWrites: true, shopKefuWrites: true };
const enabled = { ...selection, profile: { ...profile, features: flags } };
it('app exchange, isolated partner reads, explicit rotation and single-use concurrency', async () => {
  const product = { id: 12, store_name: 'test', price: 10.15, is_show: 1, stock: 3 };
  const { run, request, store } = setup(({ headers, url, body }) => {
    if (url.pathname === '/outapi/get_token') {
      expect(headers?.Authorization).toBeUndefined();
      expect(JSON.parse(body ?? '{}')).toEqual({ appid: 'test-app', appsecret: 'app-key' });
      return response(envelope({ token: 'old-secret', access_token: 'old-secret', exp_time }));
    }
    if (url.pathname === '/outapi/refresh_token') {
      expect(JSON.parse(body ?? '{}')).toEqual({ access_token: 'old-secret' });
      return response(envelope({ access_token: 'new-secret', exp_time }));
    }
    expect(headers?.Authorization).toBe('Bearer old-secret');
    if (url.pathname === '/outapi/product/12') return response(envelope(product));
    if (url.pathname === '/outapi/product/list') {
      expect(url.searchParams.get('store_name')).toBe(marker);
      expect(url.searchParams.get('type')).toBe('-2');
      return response(envelope({ count: 1, list: [product] }));
    }
    return response(
      envelope({
        count: 1,
        list: [
          {
            order_id: '001',
            paid: 1,
            status: 2,
            pay_price: '0.20',
            add_time: 34,
            real_name: marker,
            user_phone: marker,
          },
        ],
      }),
    );
  });
  const login = await run(id + 'login');
  const get = await run(id + 'products.get', { id: '12' });
  const listing = await run(id + 'products.list', { keyword: marker, type: -2 });
  expect(listing.data).toMatchObject([{ price: '10.15' }]);
  const orders = await run(id + 'orders.list');
  const rotations = await Promise.allSettled([run(id + 'refresh'), run(id + 'refresh')]);
  expect(rotations.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(JSON.stringify([login, get, listing, orders, rotations])).not.toMatch(/private-data|secret/);
  expect((await vault(selection, 'shop-out', store).saved())?.token).toBe('new-secret');
  expect(request).toHaveBeenCalledTimes(5);
});
it('refuses conflicting token aliases, ambiguous refresh and partner ACL errors', async () => {
  const { run, request, store } = setup(() =>
    response(envelope({ access_token: 'a', token: 'b', exp_time })),
  );
  await expect(run(id + 'login')).rejects.toMatchObject({ code: 'CONTRACT_MISMATCH' });
  expect(store.set).not.toHaveBeenCalled();
  const key = vault(selection, 'shop-out', store);
  await key.write({ token: 't', subject: 'test-app', expires: exp_time * 1000 });
  for (const [name, args] of [
    ['products.get', { id: '2' }],
    ['products.list', {}],
    ['orders.list', {}],
  ] as const) {
    request.mockResolvedValueOnce(response(envelope(null, 410000)));
    await expect(run(id + name, args)).rejects.toMatchObject({ code: 'AUTH_REQUIRED' });
  }
  await expect(run(id + 'refresh')).rejects.toMatchObject({ code: 'CONTRACT_MISMATCH' });
  expect(await key.saved()).toBeNull();
  await expect(run(id + 'refresh')).rejects.toMatchObject({ code: 'AUTH_EXPIRED' });
  expect(request).toHaveBeenCalledTimes(5);
});
const uuid = '8f707b9a-ac73-484d-91ea-913eead29b90';
const visibility = { id: '12', visible: false };
const cases: Record<string, [Args, string, string, unknown, unknown]> = {
  'admin.products.set-visibility': [
    visibility,
    'POST',
    '/adminapi/product/set_show/12',
    { is_show: 0 },
    null,
  ],
  'supplier.products.set-visibility': [
    visibility,
    'PUT',
    '/supplierapi/product/product/set_show/12/0',
    undefined,
    null,
  ],
  'partner.products.set-visibility': [
    { ...visibility, 'request-id': uuid },
    'PUT',
    '/outapi/product/set_show/12/0',
    undefined,
    { id: 12, is_show: 0, idempotent: true },
  ],
  'admin.orders.remark': [{ id: '12' }, 'PUT', '/adminapi/order/remark/12', { remark: marker }, null],
  'supplier.orders.remark': [{ id: '12' }, 'PUT', '/supplierapi/order/remark/12', { remark: marker }, null],
  'kefu.notifications.mark-read': [
    { id: '12' },
    'POST',
    '/kefuapi/messages/12/read',
    undefined,
    { id: 12, look: 1 },
  ],
  'kefu.sessions.transfer': [
    { uid: '12', 'peer-type': 'tourist', 'to-agent-uid': '8', 'request-id': uuid },
    'POST',
    '/kefuapi/service/transfer',
    { uid: 12, is_tourist: 1, kefuToUid: 8, request_key: uuid },
    { uid: 12, is_tourist: 1, from_uid: 7, to_uid: 8, request_key: uuid, idempotent: false, recored: marker },
  ],
};
for (const [suffix, [fields, method, path, body, reply]] of Object.entries(cases)) {
  it(suffix + ' validates targets, writes once, rejects uncertain receipts and enforces gates', async () => {
    const args = suffix.endsWith('remark') ? { ...fields, input: join(dir, 'remark') } : fields;
    const name = 'shop.' + suffix;
    const { store, run, request } = setup((req) => {
      expect(req.url.pathname).toBe(path);
      expect(req.method).toBe(method);
      expect(req.headers?.Authorization).toBe('Bearer secret');
      expect(req.headers?.['Idempotency-Key']).toBe(suffix.startsWith('partner') ? uuid : undefined);
      expect(req.body ? JSON.parse(req.body) : undefined).toEqual(body);
      expect(req.effectful).toBe(true);
      expect(req.retry).toBeFalsy();
      return response(envelope(reply));
    });
    const dry = await run(name, args, { dryRun: true });
    expect(JSON.stringify(dry)).not.toContain(marker);
    expect(dry.data).toMatchObject({ verifiedOnline: false, blocked: expect.any(Array) });
    await expect(run(name, args, { yes: true })).rejects.toMatchObject({ code: 'CAPABILITY_UNAVAILABLE' });
    await expect(run(name, args, { profile: undefined, yes: true }, enabled)).rejects.toMatchObject({
      code: 'CONFIG_INVALID',
    });
    await expect(run(name, args, {}, enabled)).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED' });
    expect(store.get).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
    for (const key of ['shop-admin', 'shop-supplier', 'shop-out', 'shop-kefu'] as const)
      await vault(enabled, key, store).write({ token: 'secret', tenant: '7' });
    expect(JSON.stringify(await run(name, args, { yes: true }, enabled))).not.toMatch(/secret|private-data/);
    expect(request).toHaveBeenCalledOnce();
    request.mockResolvedValueOnce(response(envelope(null, 409)));
    await expect(run(name, args, { yes: true }, enabled)).rejects.toMatchObject({ code: 'CONFLICT' });
    request.mockResolvedValueOnce(response(envelope({ invalid: true })));
    await expect(run(name, args, { yes: true }, enabled)).rejects.toMatchObject({ code: 'OUTCOME_UNKNOWN' });
    expect(request).toHaveBeenCalledTimes(3);
  });
}
it('requires explicit visibility and stricter production confirmation', async () => {
  const { run, request } = setup(() => response(null));
  const path = 'shop admin products set-visibility 12 --visible';
  expect((await parse((path + ' false --dry-run').split(' '), () => {})).values.visible).toBe(false);
  await expect(parse(path.split(' '), () => {})).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  const name = 'shop.admin.products.set-visibility';
  const prod = { ...enabled, profile: { ...enabled.profile, environment: 'production' as const } };
  await expect(run(name, { id: '12' }, { yes: true }, enabled)).rejects.toMatchObject({
    code: 'INVALID_ARGUMENT',
  });
  await expect(run(name, visibility, { yes: true }, prod)).rejects.toMatchObject({
    code: 'INVALID_ARGUMENT',
  });
  await expect(
    run(name, { ...visibility, 'confirm-product': '12' }, { yes: true }, prod),
  ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED' });
  expect(request).not.toHaveBeenCalled();
});

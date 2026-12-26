import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { Runtime } from '../../packages/contracts/types.js';
import { vault } from '../../packages/core/credentials.js';
import { envelope, profile, response, selection, setup } from '../helpers.js';

let home: string;
beforeAll(async () => {
  home = await mkdtemp(join(tmpdir(), 'cina-session-'));
  for (const k of ['HOME', 'APPDATA', 'XDG_CONFIG_HOME', 'USERPROFILE']) vi.stubEnv(k, home);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await rm(home, { recursive: true, force: true });
});
const expires_time = Math.floor(Date.now() / 1000) + 600;
const user_info = { id: 7, real_name: 'secret', supplier_id: 8, is_primary: false, supplier_name: '店铺' };
const kefuInfo = { id: 7, uid: 10, phone: 'secret' };
const admin = { token: 'secret-a', expires_time, user_info };
const sessions = {
  admin,
  supplier: { ...admin, token: 'secret-s' },
  kefu: { token: 'secret-k', exp_time: expires_time, kefuInfo },
  user: { token: 'secret-u', expires_time },
};
const prompts = {
  ask: vi.fn(async (label: string) => (label === '短信验证码' ? '123456' : 'secret-input')),
  confirm: vi.fn(async () => {}),
};
for (const role of ['admin', 'supplier', 'kefu', 'user'] as const) {
  it('shop.' + role + ' login, verify, logout', async () => {
    const value = sessions[role];
    const { run, runtime, request, store } = setup((req) => {
      const path = req.url.pathname;
      if (path.endsWith('/login')) {
        expect(req.headers?.Authorization).toBeUndefined();
        expect(JSON.parse(req.body ?? '{}')).toEqual({
          account: 'secret-input',
          [['admin', 'supplier'].includes(role) ? 'pwd' : 'password']: 'secret-input',
        });
        return response(envelope(value));
      }
      expect(req.headers?.Authorization).toBe('Bearer ' + value.token);
      if (path.endsWith('/logout')) {
        expect(req.retry).toBeFalsy();
        if (role === 'admin') expect(req.headers?.['X-Admin-Confirmed']).toBe('logout-current-admin');
        return response(envelope(null));
      }
      const lookup = {
        supplier: [{ id: 1, menu_name: '商品', unique_auth: 'supplier.product.view' }],
        kefu: kefuInfo,
        admin: user_info,
        user: { uid: 7 },
      };
      return response(envelope(lookup[role]));
    });
    Object.assign(runtime, { prompts } satisfies Partial<Runtime>);
    const id = 'shop.' + role + '.';
    await expect(run(id + 'login')).rejects.toMatchObject({ code: 'INTERACTIVE_AUTH_REQUIRED' });
    expect(request).not.toHaveBeenCalled();
    const login = await run(id + 'login', {}, { interactive: true });
    expect(login.data).toMatchObject({ subject: '7', role });
    const saved = await vault(selection, ('shop-' + role) as `shop-${typeof role}`, store).saved();
    expect(saved?.token).toBe(value.token);
    const read = role === 'user' ? null : await run(id + (role === 'supplier' ? 'menus.list' : 'whoami'));
    const logout = await run(id + 'logout');
    expect(logout.data).toEqual({ localRemoved: true, remoteRevocation: 'confirmed' });
    expect(JSON.stringify([login, read, logout])).not.toContain('secret');
    expect(request).toHaveBeenCalledTimes(3);
    expect(store.remove).toHaveBeenCalledOnce();
  });
  it('shop.' + role + ' login challenge and logout failure', async () => {
    const { runtime, run, store, request } = setup(() =>
      response({ status: 400, msg: '请重新完成登录验证', data: null }),
    );
    Object.assign(runtime, { prompts });
    const id = 'shop.' + role + '.';
    await expect(run(id + 'login', {}, { interactive: true })).rejects.toMatchObject({
      code: 'INTERACTIVE_AUTH_REQUIRED',
    });
    expect(store.set).not.toHaveBeenCalled();
    if (role !== 'user')
      await expect(run(id + (role === 'supplier' ? 'menus.list' : 'whoami'))).rejects.toMatchObject({
        code: 'AUTH_REQUIRED',
      });
    await vault(selection, ('shop-' + role) as `shop-${typeof role}`, store).write({ token: 'secret' });
    await expect(run(id + 'logout')).rejects.toMatchObject({
      details: { localRemoved: true, remoteRevocation: 'unconfirmed' },
    });
    expect(request).toHaveBeenCalledTimes(2);
  });
}
it('sends admin SMS only once with explicit confirmation', async () => {
  const { runtime, run, request } = setup(({ url, body }) => {
    if (url.pathname === '/adminapi/login/secure')
      return response(envelope({ secure_key: '801ff905-2722-4108-9541-0a46508806d1' }));
    if (url.pathname === '/adminapi/verify') return response(envelope({ sent: true, expires_in: 60 }));
    expect(body).not.toContain('pwd');
    expect(JSON.parse(body ?? '{}').code).toBe('123456');
    return response(envelope(admin));
  });
  const confirm = vi.fn(async () => {});
  Object.assign(runtime, { prompts: { ...prompts, confirm } });
  await run(
    'shop.admin.login',
    {},
    { interactive: true },
    { name: 'demo', profile: { ...profile, shop: { adminLogin: 'sms' } } },
  );
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(request).toHaveBeenCalledTimes(3);
});
it('a different tenant cannot silently replace the previous supplier login', async () => {
  const { runtime, run, store } = setup(() => response(envelope(sessions.supplier)));
  const key = vault(selection, 'shop-supplier', store);
  await key.write({ token: 'previous', tenant: '9', subject: '7' });
  const confirm = vi
    .fn(async () => {})
    .mockResolvedValueOnce()
    .mockRejectedValueOnce(new Error('cancel'));
  Object.assign(runtime, { prompts: { ...prompts, confirm } });
  await expect(run('shop.supplier.login', {}, { interactive: true })).rejects.toThrow('cancel');
  expect((await key.saved())?.tenant).toBe('9');
});

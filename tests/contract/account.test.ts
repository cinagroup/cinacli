import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { vault } from '../../packages/core/credentials.js';
import { response, selection, setup } from '../helpers.js';

const key = 'sk-admin-' + 'a'.repeat(64);
const model = {
  id: 'a/b',
  display_name: 'B',
  vendor: 'a',
  metadata: 'secret-field',
  routes_count: 1,
  active_routes_count: 1,
  retired_at: null,
};
const budget = {
  workspace_id: 'w',
  budget_max: null,
  budget_spent: 0.1,
  wallet_balance: 1,
  total_remaining: null,
  budget_period: 'month',
  budget_reset_at: null,
  billing_currency: 'CNY',
  metadata: 'secret-field',
};
const data = {
  object: 'list',
  data: [
    {
      id: model.id,
      object: 'model',
      model_info: {
        ...model,
        route_groups: ['free'],
        context_window: 1000,
        max_tokens: null,
        inbound: [{ protocol: 'openai', operation: 'chat' }],
      },
    },
  ],
};
beforeEach(() => {
  vi.stubEnv('CINA_TOKEN_ADMIN_KEY', key);
  vi.stubEnv('CINA_TOKEN_USER_KEY', 'user-key');
});
afterEach(() => vi.unstubAllEnvs());
it('anonymous never uses injected keys, management and user identities stay separate', async () => {
  const { run, request } = setup((req) => {
    switch (req.url.pathname) {
      case '/api/admin/models':
        expect(req.headers?.Authorization).toBe('Bearer ' + key);
        return response({ success: true, count: 1, billing_currency: 'USD', data: [model] });
      case '/v1/me':
        expect(req.headers?.Authorization).toBe('Bearer user-key');
        return response(budget);
      case '/v1/models':
        expect(req.url.searchParams.get('route_groups')).toBe('default,free');
        expect(req.headers?.Authorization).toBe('Bearer user-key');
        return response(data);
      default:
        expect(req.headers).toBeUndefined();
        return response({
          object: 'list',
          billing_currency: 'USD',
          generated_at: '2026-01-01T00:00:00Z',
          data: [],
        });
    }
  });
  await run('token.catalog.list');
  const user = await run('token.me');
  expect(user.data).toMatchObject({ total_remaining: null, budget_max: null });
  const models = await run('token.models.list', { 'route-groups': 'default,free', kind: 'all' });
  const admin = await run('token.admin.models.list');
  expect(admin.meta).toEqual({ total: 1, currency: 'USD' });
  expect(JSON.stringify([user, models, admin])).not.toContain('secret-field');
  expect(request).toHaveBeenCalledTimes(4);
});
it('fails closed for invalid models, insufficient admin scope, upstream credentials and budget', async () => {
  const { run, request } = setup(() => response(data));
  request.mockResolvedValueOnce(response({ code: 'gateway.budget_exceeded' }, 403));
  await expect(run('token.me')).rejects.toMatchObject({ code: 'BUSINESS_REJECTED' });
  request.mockResolvedValueOnce(response({ error: { code: 'upstream.auth_failed' } }, 403));
  await expect(run('token.models.list')).rejects.toMatchObject({ code: 'UPSTREAM' });
  request.mockResolvedValueOnce(response({ required_permission: 'models.read' }, 403));
  await expect(run('token.admin.models.list')).rejects.toMatchObject({
    code: 'PERMISSION_DENIED',
    details: { requiredPermission: 'models.read' },
  });
  request.mockResolvedValueOnce(response({ success: false }));
  await expect(run('token.admin.models.list')).rejects.toMatchObject({ code: 'BUSINESS_REJECTED' });
  await expect(run('token.models.list', { kind: 'unknown' })).rejects.toMatchObject({
    code: 'INVALID_ARGUMENT',
  });
  vi.stubEnv('CINA_TOKEN_USER_KEY', key);
  await expect(run('token.me')).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  await expect(run('token.me', {}, { profile: undefined })).rejects.toMatchObject({ code: 'CONFIG_INVALID' });
  expect(request).toHaveBeenCalledTimes(4);
});
it('no plaintext fallback', async () => {
  vi.stubEnv('CINA_TOKEN_USER_KEY', undefined);
  const { store } = setup(() => response(null));
  store.get.mockRejectedValueOnce(new Error('private'));
  await expect(vault(selection, 'token-user', store).load()).rejects.toMatchObject({
    code: 'KEYRING_UNAVAILABLE',
  });
});

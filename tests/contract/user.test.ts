import { expect, it } from 'vitest';
import type { Args } from '../../packages/contracts/types.js';
import { vault } from '../../packages/core/credentials.js';
import { envelope, response, selection, setup } from '../helpers.js';

const hidden = 'fixture-private-address';
const common = { id: 11, paid: 1, status: 0, address: hidden };
const buyer = { ...common, orderId: 'O1001', payPrice: '1.00', uid: 42 };
const order = { ...common, order_id: 'O1001', pay_price: '1.00', store_id: 12, delivery_uid: 42 };
const actor = { actor_uid: 42, scope_key: 'a'.repeat(64) };
const dispatch = { kind: 'store', store_id: 12, delivery_id: 7, phone: hidden };
const selected = { store: '12', 'delivery-id': '7', 'scope-kind': 'store' };
const contexts = {
  work: {
    ...actor,
    version: 'customer-work-read-v1',
    principal: { kind: 'customer-order-manager', scope: 'global', service_id: 4 },
    data: { profile: hidden, capabilities: { orders: true, refunds: true, product_management: true } },
  },
  manager: {
    ...actor,
    version: 'merchant-management-v1',
    store_id: 12,
    data: { stores: [{ store_id: 12, staff_id: 2, name: 'shop' }], selected_store_id: 12, internal: hidden },
  },
  delivery: {
    ...actor,
    version: 'delivery-workbench-v1',
    scope: dispatch,
    data: { contexts: [dispatch], selected: dispatch, conflicts: [] },
  },
};
const rows = (row: unknown) => ({ count: 1, list: [row] });
const cases: [string, Args, unknown][] = [
  [
    'buyer.cart.list',
    {},
    [{ id: 1, productId: 2, cartNum: 1, isValid: true, truePrice: '20.00', productInfo: hidden }],
  ],
  ['buyer.orders.list', {}, [buyer]],
  ['buyer.orders.get', { uni: 'O1001' }, buyer],
  [
    'buyer.orders.tracking',
    { 'order-id': 'O1001' },
    { expressName: 'local', express: [{ time: '10:11', context: hidden }] },
  ],
  ['work.context', {}, contexts.work.data],
  ['work.orders.list', {}, rows(order)],
  ['work.orders.get', { id: 'O1001' }, order],
  ['work.refunds.list', {}, rows({ ...common, order_id: 'O1001', refund_type: 1, refund_price: '1.00' })],
  ['work.products.list', {}, rows({ ...common, store_name: 'A', price: 3, stock: 4, is_show: 1 })],
  ['manager.context', {}, contexts.manager.data],
  ['manager.orders.list', { store: '12' }, rows(order)],
  ['manager.orders.get', { store: '12', id: 'O1001' }, order],
  ['delivery.context', {}, contexts.delivery.data],
  ['delivery.orders.list', selected, rows(order)],
  ['delivery.orders.get', { ...selected, id: '11' }, order],
  [
    'delivery.writeoffs.list',
    { ...selected, order: '11' },
    rows({ ...common, order_cart_id: 2, writeoff_num: 1, writeoff_price: '1.00', add_time: 1 }),
  ],
];
async function signed(handler: (path: URL) => unknown) {
  const t = setup((req) => {
    expect(req.headers?.Authorization).toBe('Bearer synthetic-user');
    return response(envelope(handler(req.url)));
  });
  await vault(selection, 'shop-user', t.store).write({ token: 'synthetic-user', subject: '42' });
  return t;
}
for (const [id, args, data] of cases)
  it('isolates shop.' + id, async () => {
    const role = id.split('.')[0] as keyof typeof contexts;
    const context = contexts[role];
    const t = await signed((url) => {
      if (url.pathname.endsWith('/context')) return context;
      if (role === 'delivery' || role === 'work')
        expect(url.searchParams.get('scope_key')).toEqual(actor.scope_key);
      if (role === 'manager') expect(url.searchParams.get('store_id')).toBe('12');
      if (id === 'buyer.cart.list') expect(url.searchParams.get('scope')).toBe('cart');
      if (id === 'delivery.writeoffs.list') expect(url.searchParams.get('order_id')).toBe('11');
      if (id === 'buyer.orders.tracking') expect(url.pathname).toBe('/api/order/express/O1001');
      return context
        ? {
            ...context,
            data,
            version: id === 'work.products.list' ? 'customer-work-product-read-v1' : context.version,
          }
        : data;
    });
    const result = await t.run('shop.' + id, args);
    expect(JSON.stringify(result)).not.toContain(hidden);
    expect(t.request).toHaveBeenCalledTimes(!context || id.endsWith('context') ? 1 : 2);
    const denied = await signed(() => ({ actor_uid: 8, version: 'bad' }));
    await expect(denied.run('shop.' + id, args)).rejects.toMatchObject({ code: 'CONTRACT_MISMATCH' });
  });
it('rejects a foreign member, another courier and another store', async () => {
  const other = await signed(() => ({ ...buyer, uid: 43 }));
  await expect(other.run('shop.buyer.orders.get', { uni: 'O1001' })).rejects.toMatchObject({
    code: 'CONTRACT_MISMATCH',
  });
  for (const role of ['delivery', 'manager'] as const) {
    const t = await signed((url) =>
      url.pathname.endsWith('/context')
        ? contexts[role]
        : {
            ...contexts[role],
            data: rows({ ...order, delivery_uid: 43, store_id: role === 'manager' ? 13 : 12 }),
          },
    );
    await expect(
      t.run('shop.' + role + '.orders.list', role === 'delivery' ? selected : { store: '12' }),
    ).rejects.toMatchObject({ code: 'CONTRACT_MISMATCH' });
  }
});
it('checks eligibility before the request and rechecks the scope afterwards', async () => {
  const t = await signed(() => contexts.manager);
  await expect(t.run('shop.manager.orders.list', { store: '13' })).rejects.toMatchObject({
    code: 'PERMISSION_DENIED',
  });
  expect(t.request).toHaveBeenCalledTimes(1);
  await expect(t.run('shop.delivery.orders.list', { ...selected, store: '0' })).rejects.toMatchObject({
    code: 'INVALID_ARGUMENT',
  });
  expect(t.request).toHaveBeenCalledTimes(1);
  const changed = await signed((url) =>
    url.pathname.endsWith('/context')
      ? contexts.work
      : { ...contexts.work, scope_key: 'b'.repeat(64), data: rows(order) },
  );
  await expect(changed.run('shop.work.orders.list')).rejects.toMatchObject({ code: 'CONFLICT' });
  const revoked = await signed(() => ({
    ...contexts.work,
    data: { capabilities: { orders: false, refunds: true, product_management: false } },
  }));
  await expect(revoked.run('shop.work.orders.list')).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  expect(revoked.request).toHaveBeenCalledTimes(1);
});

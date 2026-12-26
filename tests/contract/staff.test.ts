import { expect, it } from 'vitest';
import { commands, loadCommand } from '../../packages/cli/directory.js';
import { vault } from '../../packages/core/credentials.js';
import { envelope, response, selection, setup } from '../helpers.js';

const privateFields = {
  real_name: 'private',
  phone: 'private',
  user_phone: 'private',
  account: 'private',
  address: 'private',
  tax_id: 'private',
  bank_code: 'private',
  comment: 'private',
  avatar: 'private',
  voucher_image: 'private',
  trade_no: 'private',
  remark: 'private',
};
const item = { ...privateFields, id: 1, status: 1 };
const store = { ...item, supplier_name: 'test', is_show: 1 };
const product = { ...item, store_name: 'test', stock: 0, price: '0.10', is_show: 1 };
const sku = { id: 2, suk: 'a', price: '0.10', stock: 0 };
const order = { ...item, order_id: '0001', paid: 1, pay_price: '10.00' };
const returns = { ...item, storeOrderId: 1, orderId: '001', refundType: 1, refundPrice: '1.00' };
const after = {
  ...item,
  store_order_id: 1,
  order_id: '0001',
  refund_order_id: 'RT',
  refund_type: 2,
  refund_price: '1.00',
};
const invoice = {
  ...item,
  order_number: '008',
  issuance_state: 0,
  recorded_amount: '9.00',
  is_invoice: 0,
  invoice_amount: '9.00',
};
const money = { ...item, number: '0.10', pm: 1, supplier_id: 1 };
const page = (row: unknown) => ({ list: [row], count: 1 });
const shared = {
  'products.list': page(product),
  'categories.list': page({ ...item, cate_name: 'test', is_show: 1 }),
  'reviews.list': page({ ...item, product_id: 1, is_reply: 0 }),
  'orders.get': order,
  'invoices.list': page(invoice),
  'ledger.list': page(money),
  'admins.list': page(item),
  'roles.list': page({ ...item, role_name: 'test' }),
};
const cases: Record<string, Record<string, unknown>> = {
  admin: {
    ...shared,
    dashboard: { info: [{ today: '1.00', yesterday: '2.00', title: 'sales', total: '23元' }] },
    'products.get': { productInfo: { ...product, attrs: [sku], attr: sku } },
    'orders.list': { list: [{ ...item, paid: 1, orderId: '0001', payPrice: '1.20' }], total: 1 },
    'orders.history': [
      { ...item, oid: 1, change_type: 'pay', change_time: '2026-11-20', change_message: 'private' },
    ],
    'refunds.list': { list: [returns], limit: 20, nextCursor: '1' },
    'refunds.get': returns,
    'members.list': page({ ...item, uid: 2 }),
    'suppliers.list': page(store),
    'suppliers.get': store,
    'supplier-orders.list': page(order),
    'stores.list': page({ ...store, name: 'test' }),
    'agents.list': page({ ...item, online: 1 }),
    'coupons.list': page({ ...item, title: 'test', coupon_price: '2.00' }),
    'withdrawals.list': { actor_id: 7, ...page({ ...item, gross_amount: '1.00', net_amount: '0.90' }) },
  },
  supplier: {
    ...shared,
    'profile.get': store,
    dashboard: {
      today_sales: '0.00',
      today_orders: 0,
      month_sales: '9.00',
      month_orders: 2,
      pending_delivery: 0,
      product_count: 5,
      refund_count: 0,
    },
    'products.get': {
      version: 'supplier-product-detail-v1',
      actor_id: 7,
      supplier_id: 1,
      product_id: 1,
      product,
      skus: [sku],
    },
    'orders.list': page(order),
    'orders.history': [{ ...item, oid: 1, changeType: 'pay', changeTime: 122, changeMessage: 'private' }],
    'orders.tracking': {
      delivery_name: 'carrier',
      delivery_id: 'private',
      express: [{ time: 'time', status: 'private' }],
    },
    'refunds.list': page(after),
    'refunds.get': after,
    'finance.summary': {
      available: '1.00',
      pending_settlement: '0.01',
      total_income: '10.00',
      total_refund: '1.00',
      pending_extract: '0.00',
      paid_extract: '8.00',
    },
    'settlements.list': page({
      ...item,
      period: '2026-11',
      income_num: '2.00',
      exp_num: '1.00',
      entry_num: '1.00',
      detail_count: 1,
    }),
    'withdrawals.list': page({ ...item, extract_price: '9.00', pay_status: 0, supplier_id: 1 }),
  },
};
it('covers S1 staff reads with fixtures', () => {
  const covered = Object.entries(cases).flatMap(([role, rows]) =>
    Object.keys(rows).map((k) => 'shop.' + role + '.' + k),
  );
  const registered = commands
    .filter(
      (c) =>
        c.stage === 'S1' &&
        c.id.match(/^shop\.(admin|supplier)\./) &&
        c.effect === 'private-read' &&
        !c.id.endsWith('whoami') &&
        !c.id.endsWith('menus.list'),
    )
    .map((c) => c.id);
  expect(covered.sort()).toEqual(registered.sort());
  expect(commands.filter((c) => c.stage === 'S1')).toHaveLength(63);
});
for (const [role, rows] of Object.entries(cases)) {
  for (const [key, data] of Object.entries(rows)) {
    const name = 'shop.' + role + '.' + key;
    it(name + ' checks identity, projection and refusal', async () => {
      const { spec, op } = await loadCommand(name);
      const args = spec.positions ? { id: '1' } : {};
      const { run, store, request } = setup((req) => {
        expect('GET ' + req.url.pathname).toBe(String(op.source).replace('{id}', '1'));
        expect(req.url.searchParams.has('action')).toBe(false);
        if (name === 'shop.admin.refunds.list') expect(req.url.searchParams.get('view')).toBe('admin');
        expect(req.headers?.Authorization).toBe('Bearer ' + role);
        return response(envelope(data));
      });
      await run(name, args, { dryRun: true });
      expect(request).not.toHaveBeenCalled();
      expect(store.get).not.toHaveBeenCalled();
      for (const slot of ['admin', 'supplier'] as const)
        await vault(selection, slot === 'admin' ? 'shop-admin' : 'shop-supplier', store).write({
          subject: '7',
          tenant: '1',
          token: slot,
        });
      expect(JSON.stringify(await run(name, args))).not.toContain('private');
      request.mockResolvedValueOnce(response(envelope(null, 410002)));
      await expect(run(name, args)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
      request.mockResolvedValueOnce(response(envelope({ invalid: true })));
      await expect(run(name, args)).rejects.toMatchObject({ code: 'CONTRACT_MISMATCH' });
      expect(request).toHaveBeenCalledTimes(3);
    });
  }
}
it('rejects supplier responses for a different tenant and action overrides', async () => {
  const { run, store, request } = setup(() => response(envelope(storeRow())));
  function storeRow() {
    return { ...item, supplier_name: 'x', is_show: 1 };
  }
  await vault(selection, 'shop-supplier', store).write({ token: 'key', tenant: '2' });
  await expect(run('shop.supplier.orders.get', { id: '1', action: 'archive' })).rejects.toMatchObject({
    code: 'INVALID_ARGUMENT',
  });
  await expect(run('shop.supplier.profile.get')).rejects.toMatchObject({ code: 'CONTRACT_MISMATCH' });
  expect(request).toHaveBeenCalledOnce();
});

import { z } from 'zod';
import { checked, count, decimal, empty, id, pageFields, wireId } from '../../contracts/common.js';
import type { Registry } from '../../contracts/types.js';
import { mismatch } from '../../core/errors.js';
import {
  account,
  bit,
  detail,
  item,
  listing,
  order,
  pageQuery,
  role,
  state,
  visibleProduct,
} from './reads.js';
import { paged, unwrap } from './response.js';

const cmd = 'cina shop admin ';
const ref = (name: string) =>
  'workers-ts/src/services/admin/Admin' + name + (name === 'LegacyServiceDirectory' ? '' : 'Service') + '.ts';
const list = (name: string, zh: string, en: string, file: string, row: z.ZodObject) =>
  listing('后台' + zh, 'Admin ' + en, cmd + name + ' list', ref(file), row);
const get = (name: string, zh: string, en: string, file: string, row: z.ZodObject) =>
  detail('后台' + zh, 'Admin ' + en, cmd + name + ' get', ref(file), row);
const category = item.extend({ cate_name: z.string(), is_show: bit });
const dashboard = z.object({
  title: z.string(),
  today: z.union([decimal, z.number()]),
  yesterday: z.union([decimal, z.number()]),
  total: z.string(),
});
const sku = z.object({ id: wireId.optional(), suk: z.string().optional(), stock: count });
const supplier = item.extend({ supplier_name: z.string(), is_show: bit });
const store = item.extend({ name: z.string(), is_show: bit });
const agent = item.extend({ online: bit });
const coupon = account.extend({ title: z.string(), coupon_price: decimal });
const ledger = item.extend({ pm: bit, number: decimal });
const withdrawal = account.extend({ gross_amount: decimal, net_amount: decimal });
const refund = item.extend({
  orderId: z.string(),
  storeOrderId: wireId,
  refundType: state,
  refundPrice: decimal,
});
const invoice = item.extend({
  order_number: z.string().nullable(),
  is_invoice: state,
  invoice_amount: decimal,
});
const history = item.extend({ oid: wireId, change_type: z.string(), change_time: z.string() });
const review = item.extend({ product_id: count, is_reply: bit });
const orderHeader = item.extend({ orderId: z.string(), paid: bit, status: state, payPrice: decimal });
const member = z.object({ uid: wireId, status: state });
export const adminReads: Registry = {
  'shop.admin.dashboard': {
    zh: '后台经营概览',
    en: 'Admin dashboard',
    example: cmd + 'dashboard',
    ref: ref('Dashboard'),
    input: empty,
    output: z.array(dashboard),
    columns: ['title', 'today', 'yesterday', 'total'],
    project: (body) => ({ data: checked(z.object({ info: z.array(dashboard) }), unwrap(body)).info }),
  },
  'shop.admin.products.list': list(
    'products',
    '平台商品和上下架状态',
    'product catalog',
    'ProductCatalogRead',
    visibleProduct,
  ),
  'shop.admin.products.get': {
    ...get(
      'products',
      '商品和规格摘要',
      'product summary',
      'LegacyProductRead',
      visibleProduct.extend({ skus: z.array(sku) }),
    ),
    project: (body, c) => {
      const { productInfo: r } = checked(
        z.object({ productInfo: visibleProduct.extend({ attrs: z.array(sku), attr: sku }) }),
        unwrap(body),
      );
      if (r.id !== c.args.id) mismatch();
      return { data: { ...r, skus: r.attrs.length ? r.attrs : [r.attr] } };
    },
  },
  'shop.admin.categories.list': {
    zh: '后台商品分类',
    en: 'Admin product categories',
    ref: ref('ProductCategory'),
    example: cmd + 'categories list',
    input: z.strictObject({ parent: z.int().min(0).max(2147483647).default(0) }),
    query: { parent: 'pid' },
    output: z.array(category),
    project: (body) => ({ data: checked(z.object({ list: z.array(category) }), unwrap(body)).list }),
  },
  'shop.admin.reviews.list': list('reviews', '商品评价状态', 'review status', 'ProductReply', review),
  'shop.admin.orders.list': {
    ...list('orders', '平台订单列表', 'orders', 'OrderRead', order),
    input: z.strictObject({ ...pageFields, page: z.int().min(1).max(10000).default(1) }),
    project: (body, c) => {
      const r = checked(z.object({ list: z.array(orderHeader), total: count }), unwrap(body));
      return paged(
        {
          list: r.list.map(({ orderId, payPrice, ...row }) => ({
            ...row,
            order_id: orderId,
            pay_price: payPrice,
          })),
          count: r.total,
        },
        c.args,
        order,
      );
    },
  },
  'shop.admin.orders.get': get('orders', '平台订单详情摘要', 'order summary', 'LegacyOrderRead', order),
  'shop.admin.orders.history': {
    zh: '后台订单状态历史',
    en: 'Admin order history',
    ref: ref('OrderHistory'),
    example: cmd + 'orders history 12',
    input: z.strictObject({ id }),
    positions: ['id'],
    preview: ['id'],
    output: z.array(history),
    project: (body, c) => {
      const data = checked(z.array(history), unwrap(body));
      if (data.some((row) => row.oid !== c.args.id)) mismatch();
      return { data };
    },
  },
  'shop.admin.refunds.list': {
    zh: '后台售后队列',
    en: 'Admin refund queue',
    ref: ref('RefundRead'),
    example: cmd + 'refunds list --limit 20',
    input: z.strictObject({
      limit: pageFields.limit,
      before: id.optional(),
      status: z.int().min(0).max(6).optional(),
    }),
    output: z.array(refund),
    query: { before: 'before', limit: 'limit', status: 'status' },
    fixedQuery: { view: 'admin' },
    columns: ['id', 'orderId', 'refundType', 'refundPrice'],
    project: (body) => {
      const { list, limit, nextCursor } = checked(
        z.object({ list: z.array(refund), limit: count, nextCursor: id.nullable() }),
        unwrap(body),
      );
      return { data: list, meta: { limit, nextCursor } };
    },
  },
  'shop.admin.refunds.get': get('refunds', '售后单详情摘要', 'refund summary', 'RefundRead', refund),
  'shop.admin.invoices.list': list('invoices', '开票状态', 'invoice status', 'Invoice', invoice),
  'shop.admin.members.list': list('members', '会员状态', 'membership status', 'UserList', member),
  'shop.admin.suppliers.list': list(
    'suppliers',
    '供应商目录',
    'supplier directory',
    'SupplierDirectory',
    supplier,
  ),
  'shop.admin.suppliers.get': get(
    'suppliers',
    '供应商资料摘要',
    'supplier details',
    'SupplierDirectory',
    supplier,
  ),
  'shop.admin.supplier-orders.list': list(
    'supplier-orders',
    '供应商订单列表',
    'supplier orders',
    'LegacySupplierOrder',
    order,
  ),
  'shop.admin.stores.list': list('stores', '门店目录', 'store directory', 'StoreAuthor', store),
  'shop.admin.agents.list': list('agents', '客服状态', 'support agents', 'LegacyServiceDirectory', agent),
  'shop.admin.admins.list': list('admins', '管理员状态', 'account status', 'LegacySystemList', account),
  'shop.admin.roles.list': list('roles', '角色目录', 'roles', 'LegacySystemList', role),
  'shop.admin.coupons.list': list('coupons', '优惠券模板列表', 'coupon templates', 'CouponTemplate', coupon),
  'shop.admin.ledger.list': list('ledger', '资金流水摘要', 'ledger', 'UserMoneyLedger', ledger),
  'shop.admin.withdrawals.list': {
    ...list('withdrawals', '提现状态', 'withdrawal status', 'WithdrawalDirectory', withdrawal),
    query: pageQuery,
    project: (body, c) => {
      const data = unwrap(body);
      if (checked(z.object({ actor_id: wireId }), data).actor_id !== c.identity?.subject) mismatch();
      return paged(data, c.args, withdrawal);
    },
  },
};

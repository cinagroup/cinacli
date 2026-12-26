import { z } from 'zod';
import { checked, count, decimal, empty, id, wireId } from '../../contracts/common.js';
import type { Registry, Spec } from '../../contracts/types.js';
import { mismatch } from '../../core/errors.js';
import { account, bit, detail, item, listing, order, role, state, visibleProduct } from './reads.js';
import { unwrap } from './response.js';

const service = (name: string) => 'workers-ts/src/services/supplier/Supplier' + name + 'Service.ts';
const cmd = 'cina shop supplier ';
const list = (name: string, zh: string, en: string, file: string, model: z.ZodObject) =>
  listing('供应商' + zh, 'Supplier ' + en, cmd + name + ' list', service(file), model);
const get = (name: string, zh: string, en: string, file: string, model: z.ZodObject) =>
  detail('供应商' + zh, 'Supplier ' + en, cmd + name + ' get', service(file), model);
const single = (name: string, zh: string, en: string, file: string, output: z.ZodType): Spec => ({
  zh: '供应商' + zh,
  en: 'Supplier ' + en,
  ref: service(file),
  example: cmd + name,
  input: empty,
  output,
  project: (body) => ({ data: unwrap(body) }),
});
const profile = item.extend({ supplier_name: z.string(), is_show: bit });
const dashboard = z.object({
  today_sales: decimal,
  today_orders: count,
  month_sales: decimal,
  month_orders: count,
  pending_delivery: count,
  product_count: count,
  refund_count: count,
});
const finance = z.object({
  available: decimal,
  pending_settlement: decimal,
  total_income: decimal,
  total_refund: decimal,
  pending_extract: decimal,
  paid_extract: decimal,
});
const review = item.extend({ product_id: wireId, is_reply: bit });
const refund = item.extend({
  refund_order_id: z.string(),
  store_order_id: wireId,
  order_id: z.string(),
  refund_type: state,
  refund_price: decimal,
});
const invoice = item.extend({ order_number: z.string(), issuance_state: state, recorded_amount: decimal });
const ledger = item.extend({ supplier_id: wireId, pm: bit, number: decimal, status: state });
const bill = z.object({
  period: z.string(),
  income_num: decimal,
  exp_num: decimal,
  entry_num: decimal,
  detail_count: count,
});
const withdrawal = account.extend({ supplier_id: wireId, pay_status: state, extract_price: decimal });
const product = visibleProduct.omit({ id: true });
const sku = item.extend({ suk: z.string(), price: decimal, stock: count });
const history = item.extend({ oid: wireId, changeType: z.string(), changeTime: count });
const category = item.extend({ cate_name: z.string(), is_show: bit });
const detailOptions = { input: z.strictObject({ id }), preview: ['id'], positions: ['id'] };
function tenantList(name: string, zh: string, en: string, file: string, model: z.ZodObject): Spec {
  const spec = list(name, zh, en, file, model);
  return {
    ...spec,
    project: (body, c) => {
      const payload = unwrap(body);
      const { list: rows } = checked(z.object({ list: z.array(z.object({ supplier_id: wireId })) }), payload);
      if (rows.some((r) => r.supplier_id !== c.identity?.tenant)) mismatch();
      return spec.project!(body, c);
    },
  };
}
export const supplierReads: Registry = {
  'shop.supplier.profile.get': {
    ...single('profile get', '店铺资料', 'shop profile', '', profile),
    project: (body, c) => {
      const data = checked(profile, unwrap(body));
      if (data.id !== c.identity?.tenant) mismatch();
      return { data };
    },
  },
  'shop.supplier.dashboard': single('dashboard', '经营汇总', 'dashboard', '', dashboard),
  'shop.supplier.products.list': list(
    'products',
    '商品列表与上下架状态',
    'products',
    'ProductRecycle',
    visibleProduct,
  ),
  'shop.supplier.products.get': {
    ...detailOptions,
    zh: '查看本店商品与规格',
    en: 'Inspect a supplier product and variants',
    example: cmd + 'products get 12',
    ref: service('ProductDetailRead'),
    output: visibleProduct.extend({ skus: z.array(sku) }),
    project: (body, c) => {
      const r = checked(
        z.object({
          version: z.literal('supplier-product-detail-v1'),
          product_id: wireId,
          supplier_id: wireId,
          actor_id: wireId,
          product,
          skus: z.array(sku),
        }),
        unwrap(body),
      );
      if (
        r.product_id !== c.args.id ||
        r.actor_id !== c.identity?.subject ||
        r.supplier_id !== c.identity.tenant
      )
        mismatch();
      return { data: { id: r.product_id, ...r.product, skus: r.skus } };
    },
  },
  'shop.supplier.categories.list': {
    ...single('categories list', '商品分类', 'categories', 'ProductCategory', z.array(category)),
    input: z.strictObject({ parent: z.int().min(0).max(2147483647).default(0) }),
    query: { parent: 'pid' },
    project: (body) => ({ data: checked(z.object({ list: z.array(category) }), unwrap(body)).list }),
  },
  'shop.supplier.reviews.list': list('reviews', '评价状态', 'review status', 'ProductReply', review),
  'shop.supplier.orders.list': list('orders', '订单列表', 'orders', 'OrderRead', order),
  'shop.supplier.orders.get': get('orders', '订单详情摘要', 'order summary', 'OrderRead', order),
  'shop.supplier.orders.history': {
    ...detailOptions,
    zh: '供应商订单状态历史',
    en: 'Supplier order history',
    ref: service('OperationalRead'),
    example: cmd + 'orders history 12',
    output: z.array(history),
    columns: ['id', 'changeTime', 'changeType'],
    project: (body, c) => {
      const data = checked(z.array(history), unwrap(body));
      if (data.some((row) => row.oid !== c.args.id)) mismatch();
      return { data };
    },
  },
  'shop.supplier.orders.tracking': {
    ...detailOptions,
    zh: '供应商物流承运方和轨迹时间',
    en: 'Supplier shipment carrier and tracking timestamps',
    example: cmd + 'orders tracking 12',
    ref: service('OrderTracking'),
    output: z.object({ delivery_name: z.string(), express: z.array(z.object({ time: z.string() })) }),
    project: (body) => ({ data: unwrap(body) }),
  },
  'shop.supplier.refunds.list': list('refunds', '售后列表', 'refunds', 'AfterSale', refund),
  'shop.supplier.refunds.get': get('refunds', '售后单详情摘要', 'refund summary', 'AfterSale', refund),
  'shop.supplier.invoices.list': list('invoices', '开票状态', 'invoice status', 'InvoiceRead', invoice),
  'shop.supplier.finance.summary': single(
    'finance summary',
    '财务汇总与可用余额',
    'financial summary',
    'Finance',
    finance,
  ),
  'shop.supplier.ledger.list': tenantList('ledger', '资金流水', 'ledger', 'FlowRead', ledger),
  'shop.supplier.settlements.list': list('settlements', '结算账单', 'settlements', 'BillRead', bill),
  'shop.supplier.withdrawals.list': tenantList(
    'withdrawals',
    '提现状态',
    'withdrawal status',
    'ExtractRead',
    withdrawal,
  ),
  'shop.supplier.admins.list': list('admins', '操作员状态', 'account status', 'Admin', account),
  'shop.supplier.roles.list': {
    ...single('roles list', '角色目录', 'roles', 'Admin', z.array(role)),
    project: (body) => ({ data: checked(z.object({ list: z.array(role) }), unwrap(body)).list }),
  },
};

import { z } from 'zod';
import { checked, count, decimal, empty, id, pageFields, wireId } from '../../contracts/common.js';
import type { Args, Context, Registry, Spec } from '../../contracts/types.js';
import { CliError, invalid, mismatch } from '../../core/errors.js';
import { checkHttp } from '../../core/http.js';
import { bit, item, order, pageQuery, visibleProduct } from './reads.js';
import { paged, unwrap } from './response.js';

const buyerRef = 'workers-ts/src/controllers/api/v1/OrderController.ts';
const number = z.string().regex(/^[A-Za-z0-9_-]{1,50}$/);
const cart = item.extend({
  cartNum: count,
  productId: wireId,
  isValid: z.boolean(),
  truePrice: decimal.optional(),
});
const buyerOrder = item.extend({
  orderId: z.string(),
  paid: bit,
  status: z.int(),
  payPrice: decimal,
  uid: wireId,
});
const memberView = buyerOrder.omit({ uid: true });
function owner(c: Context, row: z.infer<typeof buyerOrder>) {
  if (row.uid !== c.identity?.subject) mismatch();
}
export const buyer: Registry = {
  'shop.buyer.cart.list': {
    zh: '查看本人购物车商品、数量和有效状态',
    en: 'List items in your own cart',
    example: 'cina shop buyer cart list',
    ref: buyerRef,
    input: empty,
    output: z.array(cart),
    fixedQuery: { scope: 'cart' },
    columns: ['id', 'productId', 'cartNum', 'truePrice', 'isValid'],
    project: (body) => ({ data: unwrap(body) }),
  },
  'shop.buyer.orders.list': {
    zh: '查看本人的订单',
    en: 'List your own orders',
    example: 'cina shop buyer orders list',
    ref: buyerRef,
    input: z.strictObject(pageFields),
    query: pageQuery,
    output: z.array(memberView),
    columns: ['orderId', 'paid', 'status', 'payPrice'],
    project: (body, c) => {
      const data = checked(z.array(buyerOrder), unwrap(body));
      for (const row of data) owner(c, row);
      return { data, meta: { page: c.args.page, limit: c.args.limit } };
    },
  },
  'shop.buyer.orders.get': {
    zh: '按买家订单号查看本人订单摘要',
    en: 'Show your order by buyer order number',
    example: 'cina shop buyer orders get O1001',
    ref: buyerRef,
    input: z.strictObject({ uni: number }),
    positions: ['uni'],
    preview: ['uni'],
    output: memberView,
    project: (body, c) => {
      const data = checked(buyerOrder, unwrap(body));
      owner(c, data);
      if (data.orderId !== c.args.uni) mismatch();
      return { data };
    },
  },
  'shop.buyer.orders.tracking': {
    zh: '按买家订单号查看物流承运方及轨迹时间',
    en: 'Check your shipment carrier and event times',
    example: 'cina shop buyer orders tracking O1001',
    ref: buyerRef,
    input: z.strictObject({ 'order-id': number }),
    positions: ['order-id'],
    preview: ['order-id'],
    output: z.object({ expressName: z.string(), express: z.array(z.object({ time: z.string() })) }),
    project: (body) => ({ data: unwrap(body) }),
  },
};
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const workData = z.object({
  capabilities: z.object({ orders: z.boolean(), refunds: z.boolean(), product_management: z.boolean() }),
});
const managerData = z.object({
  stores: z.array(z.object({ store_id: wireId, staff_id: wireId, name: z.string() })),
  selected_store_id: wireId.nullable(),
});
const scopeKind = z.enum(['platform', 'store']);
const selection = z.object({ kind: scopeKind, store_id: count, delivery_id: wireId });
const deliveryData = z.object({
  contexts: z.array(selection),
  selected: selection.nullable(),
  conflicts: z.array(z.object({ kind: scopeKind, store_id: count, delivery_ids: z.array(wireId) })),
});
const version = {
  work: 'customer-work-read-v1',
  manager: 'merchant-management-v1',
  delivery: 'delivery-workbench-v1',
};
const paths = {
  work: '/api/mobile/work/context',
  manager: '/api/store/manager/context',
  delivery: '/api/delivery/workbench/context',
};
const refs = { work: 'CustomerWork', manager: 'StoreManagerOrder', delivery: 'StoreMobileDelivery' };
const controllers = (name: string) => 'workers-ts/src/controllers/api/v1/' + name + 'Controller.ts';
const dispatch = {
  'scope-kind': scopeKind,
  'delivery-id': id,
  store: z.string().regex(/^(0|[1-9]\d{0,9})$/),
};
const mapDispatch = { 'scope-kind': 'scope_kind', 'delivery-id': 'delivery_id', store: 'store_id' };
const store = { store: id };
const page = { ...pageFields, page: z.int().min(1).max(10000).default(1) };
const writeoff = item.extend({
  order_cart_id: wireId,
  writeoff_num: count,
  writeoff_price: decimal,
  add_time: count,
});
const refund = item.extend({ order_id: z.string(), refund_type: z.int(), refund_price: decimal });
type Role = keyof typeof version;
function assertSelection(args: Args) {
  const values = Object.keys(dispatch).filter((k) => args[k] !== undefined);
  if (
    values.length !== 0 &&
    (values.length !== 3 || (args['scope-kind'] === 'platform') !== (args.store === '0'))
  )
    invalid('配送身份需同时指定 --scope-kind、--delivery-id 和 --store。平台配送的门店为 0');
}
function desk(body: unknown, c: Context, role: Role, context: boolean) {
  const expected =
    !context && c.op.id === 'shop.work.products.list' ? 'customer-work-product-read-v1' : version[role];
  const payload = unwrap(body);
  const result = checked(
    z.object({ version: z.literal(expected), actor_uid: wireId, scope_key: hash, data: z.unknown() }),
    payload,
  );
  if (result.actor_uid !== c.identity?.subject) mismatch();
  const denied = () => {
    throw new CliError('PERMISSION_DENIED', '账号身份、所选门店或配送范围不符合要求');
  };
  if (role === 'work') {
    const { principal } = checked(
      z.object({
        principal: z.object({
          kind: z.literal('customer-order-manager'),
          scope: z.literal('global'),
          service_id: wireId,
        }),
      }),
      payload,
    );
    if (context) {
      const { capabilities } = checked(workData, result.data);
      const requires = c.op.id.split('.')[2];
      if (
        (requires === 'products' && !capabilities.product_management) ||
        (requires === 'orders' && !capabilities.orders) ||
        (requires === 'refunds' && !capabilities.refunds)
      )
        denied();
      result.data = { service_id: principal.service_id, capabilities };
    }
  } else if (role === 'manager') {
    const m = checked(z.object({ store_id: wireId.nullable() }), payload);
    if (c.args.store && m.store_id !== c.args.store) denied();
    if (context) {
      const d = checked(managerData, result.data);
      if (
        c.args.store &&
        (d.selected_store_id !== c.args.store || !d.stores.some((s) => s.store_id === c.args.store))
      )
        denied();
    }
  } else {
    const d = checked(z.object({ scope: selection.nullable() }), payload);
    if (
      c.args['delivery-id'] &&
      (d.scope?.kind !== c.args['scope-kind'] ||
        d.scope?.delivery_id !== c.args['delivery-id'] ||
        String(d.scope.store_id) !== c.args.store)
    )
      denied();
    if (context && c.args['delivery-id']) {
      const { contexts } = checked(deliveryData, result.data);
      if (
        !contexts.some(
          (s) =>
            s.kind === c.args['scope-kind'] &&
            s.delivery_id === c.args['delivery-id'] &&
            String(s.store_id) === c.args.store,
        )
      )
        denied();
    }
  }
  return result;
}
async function beforeRead(role: Role, c: Context, headers: Record<string, string>, target: URL) {
  const url = new URL(paths[role], c.origin);
  for (const key of Object.values(mapDispatch)) {
    const v = target.searchParams.get(key);
    if (v !== null) url.searchParams.set(key, v);
  }
  const r = await c.transport.request({ url, headers, method: 'GET' }, c.signal);
  const scope = desk(checkHttp(r), c, role, true);
  c.boundScope = scope.scope_key;
  if (role !== 'manager') target.searchParams.set('scope_key', scope.scope_key);
}
function business(
  role: Role,
  action: string,
  zh: string,
  en: string,
  row: z.ZodObject,
  detail = false,
): Spec {
  const delivery = role === 'delivery';
  const extra = delivery
    ? ' --scope-kind store --delivery-id 7 --store 12'
    : role === 'manager'
      ? ' --store 12'
      : '';
  const records = action === 'writeoffs list';
  const scope = delivery ? dispatch : role === 'manager' ? store : {};
  const base = detail
    ? { id: delivery ? id : role === 'manager' ? number.max(32) : number }
    : records
      ? { ...page, order: id }
      : page;
  const query: Record<string, string> = {};
  if (delivery) Object.assign(query, mapDispatch);
  if (role === 'manager') query.store = 'store_id';
  if (!detail) Object.assign(query, pageQuery);
  if (records) query.order = 'order_id';
  const product = action === 'products list';
  return {
    zh,
    en,
    ref: controllers(product ? 'CustomerWorkProduct' : records ? 'DeliveryWorkbenchWriteoff' : refs[role]),
    example:
      'cina shop ' +
      role +
      ' ' +
      action +
      (detail ? (delivery ? ' 123' : ' O1001') : '') +
      extra +
      (records ? ' --order 123' : ''),
    input: z.strictObject({ ...scope, ...base }),
    query,
    positions: detail ? ['id'] : [],
    preview: [...Object.keys(scope), ...Object.keys(base)],
    output: detail ? row : z.array(row),
    columns: Object.keys(row.shape).slice(0, 6),
    prepare: async (c) => {
      if (delivery) assertSelection(c.args);
    },
    beforeRead: (c, h, url) => beforeRead(role, c, h, url),
    project: (body, c) => {
      const r = desk(body, c, role, false);
      if (r.scope_key !== c.boundScope) throw new CliError('CONFLICT', '工作身份已变化，请重新检查上下文');
      if ((delivery && !records) || role === 'manager') {
        const rows = detail ? [r.data] : checked(z.object({ list: z.array(z.unknown()) }), r.data).list;
        for (const raw of rows) {
          const scope = checked(z.object({ store_id: count, delivery_uid: wireId.optional() }), raw);
          if (
            (role === 'manager' || c.args['scope-kind'] === 'store') &&
            String(scope.store_id) !== c.args.store
          )
            mismatch();
          if (delivery && scope.delivery_uid !== c.identity?.subject) mismatch();
        }
      }
      if (detail) {
        const data = checked(row, r.data);
        if (data[delivery ? 'id' : 'order_id'] !== c.args.id) mismatch();
        return { data };
      }
      return paged(r.data, c.args, row);
    },
  };
}
function context(role: Role, zh: string, output: z.ZodType): Spec {
  const query: Record<string, string> = {};
  if (role === 'manager') query.store = 'store_id';
  if (role === 'delivery') Object.assign(query, mapDispatch);
  return {
    zh,
    en: 'Inspect ' + role + ' context',
    ref: controllers(refs[role]),
    example: 'cina shop ' + role + ' context',
    input: role === 'work' ? empty : z.strictObject(role === 'manager' ? store : dispatch).partial(),
    query,
    output,
    prepare: async (c) => {
      if (role === 'delivery') assertSelection(c.args);
    },
    project: (body, c) => {
      const r = desk(body, c, role, true);
      return { data: r.data, meta: { scopeKey: r.scope_key } };
    },
  };
}
export const desks: Registry = {
  'shop.work.context': context('work', '检查移动工作台身份和权限', workData.extend({ service_id: wireId })),
  'shop.work.products.list': business(
    'work',
    'products list',
    '移动工作台商品列表',
    'Mobile workbench products',
    visibleProduct,
  ),
  'shop.work.orders.list': business(
    'work',
    'orders list',
    '移动工作台订单列表',
    'Mobile workbench orders',
    order,
  ),
  'shop.work.orders.get': business(
    'work',
    'orders get',
    '按业务订单号查询移动工作台订单',
    'Mobile workbench order by order number',
    order,
    true,
  ),
  'shop.work.refunds.list': business(
    'work',
    'refunds list',
    '移动工作台售后队列',
    'Mobile workbench refunds',
    refund,
  ),
  'shop.manager.context': context('manager', '检查门店管理身份和门店范围', managerData),
  'shop.manager.orders.list': business(
    'manager',
    'orders list',
    '查询指定门店订单',
    'List orders at one store',
    order,
  ),
  'shop.manager.orders.get': business(
    'manager',
    'orders get',
    '按业务订单号查看门店订单',
    'Store order by order number',
    order,
    true,
  ),
  'shop.delivery.context': context('delivery', '查看配送员身份和可选配送范围', deliveryData),
  'shop.delivery.orders.list': business(
    'delivery',
    'orders list',
    '查询本人配送订单',
    'List assigned delivery orders',
    order,
  ),
  'shop.delivery.orders.get': business(
    'delivery',
    'orders get',
    '按内部 ID 查询本人配送订单',
    'Delivery order by internal ID',
    order,
    true,
  ),
  'shop.delivery.writeoffs.list': business(
    'delivery',
    'writeoffs list',
    '查询本人负责订单的核销记录',
    'List writeoffs for a delivery order',
    writeoff,
  ),
};

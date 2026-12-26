import { z } from 'zod';
import { checked, count, decimal, id, pageFields, wireId } from '../../contracts/common.js';
import type { Args, Context, Registry, Spec } from '../../contracts/types.js';
import { mismatch } from '../../core/errors.js';
import { bearer, buildUrl } from '../../core/execute.js';
import { checkHttp } from '../../core/http.js';
import { paged, unwrap } from './response.js';

const core = 'workers-ts/src/services/kefu/KefuCoreService.ts';
const orders = 'workers-ts/src/services/kefu/KefuOrderService.ts';
const inbox = 'workers-ts/src/services/kefu/KefuInboxService.ts';
const speech = 'workers-ts/src/services/message/CustomerServiceCatalogService.ts';
const bit = z.union([z.literal(0), z.literal(1)]);
const limit = pageFields.limit;
const paging = { page: 'page', limit: 'limit' };
const peer = z.enum(['member', 'tourist']);
const cursor = z.string().regex(/^\d{1,10}:[1-9]\d{0,9}$/);
const text = { 'include-text': z.boolean().default(false) };
const session = z.object({
  id: wireId,
  user_id: wireId,
  to_uid: wireId,
  is_tourist: bit,
  update_time: count,
  mssage_num: count,
  message_type: count,
  message: z.string().optional(),
});
const message = z.object({
  id: wireId,
  uid: wireId,
  to_uid: wireId,
  is_tourist: bit,
  msn_type: count,
  add_time: count,
  msn: z.string().optional(),
});
const order = z.object({
  id: wireId,
  order_id: z.string(),
  uid: wireId,
  paid: bit,
  status: z.int(),
  pay_price: decimal,
});
const refund = z.object({
  id: wireId,
  order_id: z.string(),
  uid: wireId,
  refund_type: count,
  refund_price: decimal,
});
const product = z.object({ id: wireId, store_name: z.string(), price: decimal, stock: count });
const customer = z.object({ uid: wireId, level: count.optional() });
const agent = z.object({ id: wireId, uid: wireId, online: bit });
const notice = z.object({
  id: wireId,
  look: bit,
  add_time: count,
  title: z.string(),
  content: z.string().optional(),
});
const reply = z.object({ id: wireId, title: z.string(), message: z.string().optional() });
const category = z.object({ id: wireId, name: z.string() });
const scope = z.enum(['shared', 'personal']).default('shared');
const scoped = (args: Args) => ({ ...args, scope: args.scope === 'personal' ? 1 : 0 });
export const tourist = (args: Args) => (args['peer-type'] === 'tourist' ? 1 : 0);
function byPeer(args: Args) {
  return { ...args, 'peer-type': tourist(args) };
}
function get(
  name: string,
  zh: string,
  en: string,
  ref: string,
  schema: z.ZodObject,
  field = 'id',
  nested = false,
): Spec {
  return {
    zh,
    en,
    ref,
    example: 'cina shop kefu ' + name + ' get 12',
    positions: [field],
    input: z.strictObject({ [field]: id }),
    output: schema,
    preview: [field],
    project: (body, c) => {
      const raw = unwrap(body);
      const data = checked(
        schema,
        nested ? checked(z.object({ orderInfo: z.unknown() }), raw).orderInfo : raw,
      );
      if (data[field] !== c.args[field]) mismatch();
      return { data };
    },
  };
}
function listMeta(c: Context) {
  return { page: c.args.page, limit: c.args.limit };
}
const historyQuery = { uid: 'uid', 'peer-type': 'is_tourist', before: 'upperId', limit: 'limit' };
export const kefuReads: Registry = {
  'shop.kefu.sessions.list': {
    zh: '按会员或访客查看当前客服会话',
    en: 'List assigned member or visitor conversations',
    ref: core,
    example: 'cina shop kefu sessions list --peer-type member',
    keywords: ['客服会话列表', '访客接待'],
    input: z.strictObject({ 'peer-type': peer, cursor: cursor.optional(), limit, ...text }),
    output: z.array(session),
    query: { 'peer-type': 'is_tourist', cursor: 'cursor', limit: 'limit' },
    local: ['include-text'],
    bind: byPeer,
    preview: ['peer-type', 'limit'],
    columns: ['id', 'to_uid', 'is_tourist', 'mssage_num', 'update_time'],
    project: (body, c) => {
      const { list, next_cursor } = checked(
        z.object({ list: z.array(session), next_cursor: cursor.nullable() }),
        unwrap(body),
      );
      const data = list.map(({ message, ...row }) => {
        if (row.user_id !== c.identity?.tenant || row.is_tourist !== tourist(c.args)) mismatch();
        return c.args['include-text'] && row.message_type === 1 ? { ...row, message } : row;
      });
      return { data, meta: { limit: c.args.limit, nextCursor: next_cursor } };
    },
  },
  'shop.kefu.chat.history': {
    zh: '读取指定会话的历史消息摘要',
    en: 'Read chat history with an optional text projection',
    ref: core,
    example: 'cina shop kefu chat history --uid 42 --peer-type member',
    keywords: ['客服聊天记录', '会话历史'],
    input: z.strictObject({ uid: id, 'peer-type': peer, before: id.optional(), limit, ...text }),
    output: z.array(message),
    query: historyQuery,
    manual: true,
    local: ['include-text'],
    preview: ['uid', 'peer-type', 'limit'],
    columns: ['id', 'uid', 'to_uid', 'msn_type', 'add_time'],
    execute: async (c) => {
      const url = buildUrl(c.origin, '/kefuapi/service/list', byPeer(c.args), historyQuery);
      const headers = await bearer(c, 'shop-kefu');
      const body = checkHttp(await c.transport.request({ url, headers, method: 'GET' }, c.signal));
      const rows = checked(z.array(message), unwrap(body));
      const data = rows.map(({ msn, ...row }) => {
        const owner = c.identity?.tenant,
          other = c.args.uid;
        if (
          row.is_tourist !== tourist(c.args) ||
          !((row.uid === owner && row.to_uid === other) || (row.uid === other && row.to_uid === owner))
        )
          mismatch();
        if (c.args.before && Number(row.id) >= Number(c.args.before)) mismatch();
        return c.args['include-text'] && row.msn_type === 1 ? { ...row, msn } : row;
      });
      return {
        data,
        meta: { limit: c.args.limit, upperId: rows.length === c.args.limit ? rows[0]?.id : null },
      };
    },
  },
  'shop.kefu.agents.list': {
    zh: '查询可接收转接的客服和绑定 UID',
    en: 'List available transfer targets',
    ref: core,
    example: 'cina shop kefu agents list',
    input: z.strictObject({ limit }),
    query: { limit: 'limit' },
    output: z.array(agent),
    columns: ['id', 'uid', 'online'],
    project: (body) => ({ data: checked(z.object({ list: z.array(agent) }), unwrap(body)).list }),
  },
  'shop.kefu.customers.get': get(
    'customers',
    '查看获准会员的编号和等级',
    'Get an assigned member summary',
    core,
    customer,
    'uid',
  ),
  'shop.kefu.products.get': get(
    'products',
    '查看客服商品卡片',
    'Show a support product card',
    'workers-ts/src/services/kefu/KefuProductService.ts',
    product,
  ),
  'shop.kefu.orders.list': {
    zh: '查询当前客服获准会员的订单',
    en: 'List orders for an assigned member',
    ref: orders,
    example: 'cina shop kefu orders list 42',
    positions: ['uid'],
    input: z.strictObject({ uid: id, ...pageFields }),
    query: paging,
    preview: ['uid', 'page', 'limit'],
    output: z.array(order),
    columns: ['id', 'order_id', 'paid', 'status', 'pay_price'],
    project: (body, c) => {
      const data = checked(z.array(order), unwrap(body));
      if (data.some((row) => row.uid !== c.args.uid)) mismatch();
      return { data, meta: listMeta(c) };
    },
  },
  'shop.kefu.orders.get': get(
    'orders',
    '按内部 ID 查看客服订单摘要',
    'Show a support order by internal ID',
    orders,
    order,
    'id',
    true,
  ),
  'shop.kefu.refunds.list': {
    zh: '查询客服可见的售后队列',
    en: 'List authorized support refunds',
    ref: orders,
    example: 'cina shop kefu refunds list',
    input: z.strictObject(pageFields),
    query: paging,
    output: z.array(refund),
    columns: ['id', 'order_id', 'refund_type', 'refund_price'],
    project: (body, c) => paged(unwrap(body), c.args, refund),
  },
  'shop.kefu.refunds.get': get(
    'refunds',
    '查看客服售后单摘要',
    'Show a support refund',
    orders,
    refund,
    'id',
    true,
  ),
  'shop.kefu.replies.list': {
    zh: '查询共享或个人快捷话术',
    en: 'List shared or personal replies',
    ref: speech,
    example: 'cina shop kefu replies list --scope personal',
    input: z.strictObject({ scope, ...pageFields, ...text }),
    output: z.array(reply),
    query: { scope: 'type', ...paging },
    local: ['include-text'],
    bind: scoped,
    project: (body, c) => {
      const rows = checked(z.array(reply), unwrap(body));
      return {
        data: c.args['include-text'] ? rows : rows.map(({ id, title }) => ({ id, title })),
        meta: listMeta(c),
      };
    },
  },
  'shop.kefu.reply-categories.list': {
    zh: '查询快捷话术分类',
    en: 'List reply categories',
    ref: speech,
    example: 'cina shop kefu reply-categories list --scope shared',
    input: z.strictObject({ scope }),
    output: z.array(category),
    query: { scope: 'type' },
    bind: scoped,
    project: (body) => ({ data: unwrap(body) }),
  },
  'shop.kefu.notifications.list': {
    zh: '查询客服站内通知和未读数',
    en: 'List inbox notifications and unread count',
    ref: inbox,
    example: 'cina shop kefu notifications list --unread',
    input: z.strictObject({
      cursor: id.optional(),
      limit: z.int().min(1).max(50).default(20),
      unread: z.boolean().default(false),
    }),
    output: z.array(notice.omit({ content: true })),
    query: { cursor: 'cursor', limit: 'limit', unread: 'unread' },
    bind: (a) => ({ ...a, unread: a.unread ? 1 : 0 }),
    columns: ['id', 'title', 'look', 'add_time'],
    project: (body, c) => {
      const r = checked(
        z.object({ list: z.array(notice), unread_count: count, next_cursor: wireId.nullable() }),
        unwrap(body),
      );
      return {
        data: r.list,
        meta: { unreadCount: r.unread_count, limit: c.args.limit, nextCursor: r.next_cursor },
      };
    },
  },
  'shop.kefu.notifications.get': {
    zh: '读取单条通知，保留原已读状态',
    en: 'Read one notification without marking it read',
    ref: inbox,
    example: 'cina shop kefu notifications get 12',
    positions: ['id'],
    input: z.strictObject({ id, ...text }),
    local: ['include-text'],
    output: notice,
    project: (body, c) => {
      const { content, ...row } = checked(notice, unwrap(body));
      if (row.id !== c.args.id) mismatch();
      return { data: c.args['include-text'] ? { ...row, content } : row };
    },
  },
};

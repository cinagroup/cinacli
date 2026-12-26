import { z } from 'zod';
import { checked, count, decimal, empty, id, pageFields } from '../../contracts/common.js';
import type { Context, Registry } from '../../contracts/types.js';
import { fromEnvironment, vault } from '../../core/credentials.js';
import { CliError, configError, invalid, mismatch } from '../../core/errors.js';
import { checkHttp } from '../../core/http.js';
import { bit, pageQuery, visibleProduct } from './reads.js';
import { paged, unwrap } from './response.js';

const ref = 'workers-ts/src/services/out/OutApiService.ts';
const sessionInfo = z.object({ appId: z.string(), expiresAt: z.iso.datetime() });
const credential = z.object({
  token: z.string().optional(),
  access_token: z.string().optional(),
  exp_time: z.int().positive().max(9999999999),
});
const order = z.object({
  order_id: z.string().min(1),
  paid: bit,
  status: z.int(),
  pay_price: decimal,
  add_time: count,
});
const expired = () => new CliError('AUTH_EXPIRED', '合作方会话不可用，请重新登录');
async function authorize(c: Context, refresh: boolean) {
  const appId = c.profile.shop?.appId ?? configError('请配置 shop.appId');
  if (fromEnvironment('shop-out') !== undefined) configError('当前进程已注入合作方票据，无法更新本地会话');
  const key = vault(c, 'shop-out', c.store);
  const original = await key.saved();
  return key.lock(async () => {
    const current = await key.saved();
    if (
      refresh &&
      (!original || !current || current.subject !== appId || (current.expires ?? 0) <= Date.now())
    )
      throw expired();
    if (current?.token !== original?.token) throw new CliError('CONFLICT', '会话刚刚发生变更，请重新核对');
    const fields = refresh
      ? { access_token: current!.token }
      : { appid: appId, appsecret: (await vault(c, 'shop-app', c.store).load()).token };
    const body = JSON.stringify(fields);
    if (Buffer.byteLength(body) > 4096) invalid('登录请求超过 4 KiB');
    const url = new URL(refresh ? '/outapi/refresh_token' : '/outapi/get_token', c.origin);
    if (refresh && !(await key.forget())) throw expired();
    const response = await c.transport.request(
      {
        url,
        method: 'POST',
        body,
        headers: { 'Content-Type': 'application/json' },
        effectful: true,
        maxBytes: 65536,
      },
      c.signal,
    );
    const parsed = checked(credential, unwrap(checkHttp(response), true));
    const token = parsed.access_token ?? parsed.token;
    const expires = parsed.exp_time * 1000;
    if (!token || (parsed.token !== undefined && parsed.token !== token) || expires <= Date.now()) mismatch();
    await key.write({ token, subject: appId, expires });
    return { data: { appId, expiresAt: new Date(expires).toISOString() } };
  });
}
export const partner: Registry = {
  'shop.partner.login': {
    zh: '使用独立应用凭据登录商城 OutAPI',
    en: 'Sign in to the shop partner API',
    ref,
    example: 'cina shop partner login --profile sandbox',
    manual: true,
    input: empty,
    output: sessionInfo,
    execute: (c) => authorize(c, false),
  },
  'shop.partner.refresh': {
    zh: '显式轮换本地合作方票据，旧票据将失效',
    en: 'Rotate the stored shop partner token',
    ref,
    example: 'cina shop partner refresh --profile sandbox',
    manual: true,
    input: empty,
    output: sessionInfo,
    execute: (c) => authorize(c, true),
  },
  'shop.partner.products.list': {
    zh: '查询第三方应用有权访问的商品',
    en: 'List partner products',
    ref,
    example: 'cina shop partner products list --page 1',
    input: z.strictObject({
      ...pageFields,
      keyword: z.string().trim().min(1).max(100).optional(),
      'cate-id': id.optional(),
      type: z.int().min(-2).max(7).optional(),
    }),
    query: { ...pageQuery, keyword: 'store_name', 'cate-id': 'cate_id', type: 'type' },
    sensitive: ['keyword'],
    preview: ['page', 'limit', 'cate-id', 'type'],
    columns: ['id', 'store_name', 'price', 'is_show', 'stock'],
    output: z.array(visibleProduct),
    project: (body, c) => paged(unwrap(body, true), c.args, visibleProduct),
  },
  'shop.partner.products.get': {
    zh: '核对合作方商品与上下架状态',
    en: 'Check partner product visibility',
    ref,
    example: 'cina shop partner products get 12',
    input: z.strictObject({ id }),
    positions: ['id'],
    preview: ['id'],
    output: visibleProduct,
    columns: ['id', 'store_name', 'price', 'is_show', 'stock'],
    project: (body, c) => {
      const data = checked(visibleProduct, unwrap(body, true));
      if (data.id !== c.args.id) mismatch();
      return { data };
    },
  },
  'shop.partner.orders.list': {
    zh: '按支付和订单状态查询第三方订单',
    en: 'List partner orders by payment and order status',
    ref,
    example: 'cina shop partner orders list --paid 1',
    input: z.strictObject({
      ...pageFields,
      paid: z.int().min(0).max(1).optional(),
      status: z.int().optional(),
    }),
    query: { ...pageQuery, paid: 'paid', status: 'status' },
    output: z.array(order),
    preview: ['page', 'limit', 'paid', 'status'],
    columns: ['order_id', 'paid', 'status', 'pay_price', 'add_time'],
    project: (body, c) => paged(unwrap(body, true), c.args, order),
  },
};

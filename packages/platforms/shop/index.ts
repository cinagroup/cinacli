import { z } from 'zod';
import { checked, count, decimal, empty, id, pageFields, wireId } from '../../contracts/common.js';
import type { Registry } from '../../contracts/types.js';
import { mismatch } from '../../core/errors.js';
import { adminReads } from './admin.js';
import { assignments } from './assignments.js';
import { kefuReads } from './kefu.js';
import { live } from './live.js';
import { partner } from './partner.js';
import { paged, unwrap } from './response.js';
import { sessions } from './sessions.js';
import { supplierReads } from './supplier.js';
import { buyer, desks } from './user.js';
import { writes } from './writes.js';

const category = z.object({
  id: wireId,
  pid: z
    .union([z.string().regex(/^\d+$/), count])
    .transform(String)
    .pipe(z.string()),
  cate_name: z.string(),
});
const tree = z.array(
  category.extend({ children: z.array(category.extend({ children: z.array(category) })) }),
);
const product = z.object({
  id: wireId,
  store_name: z.string(),
  price: decimal,
  stock: count.optional(),
  unit_name: z.string().optional(),
});
const sku = z.object({
  unique: z.string().min(1),
  price: decimal,
  stock: count.optional(),
  suk: z.string().optional(),
});
const detail = product.extend({ skus: z.array(sku) });
const ref = 'workers-ts/src/controllers/api/v1/ProductController.ts';
export const registry: Registry = {
  ...sessions,
  ...kefuReads,
  ...writes,
  ...live,
  ...buyer,
  ...desks,
  ...assignments,
  ...partner,
  ...adminReads,
  ...supplierReads,
  'shop.categories.list': {
    zh: '浏览公开商品分类树',
    en: 'Browse the public product category tree',
    example: 'cina shop categories list',
    input: empty,
    output: tree,
    ref,
    project: (body) => ({ data: unwrap(body) }),
  },
  'shop.products.list': {
    zh: '搜索商城商品与价格',
    en: 'Search storefront products and prices',
    keywords: ['商品列表', '查询商品', '产品', '货品'],
    example: 'cina shop products list --keyword 扳手 --page 1 --limit 10',
    ref,
    input: z.strictObject({
      keyword: z.string().trim().min(1).max(100).optional(),
      page: pageFields.page,
      limit: z.int().min(1).max(100).default(10),
    }),
    output: z.array(product),
    query: { keyword: 'keyword', page: 'page', limit: 'limit' },
    preview: ['page', 'limit'],
    sensitive: ['keyword'],
    columns: ['id', 'store_name', 'price', 'stock'],
    project: (body, c) => paged(unwrap(body), c.args, product),
  },
  'shop.products.get': {
    zh: '按商品 ID 查看详情与规格',
    en: 'Show a storefront product and its variants',
    example: 'cina shop products get 123',
    ref,
    input: z.strictObject({ id }),
    output: detail,
    positions: ['id'],
    preview: ['id'],
    columns: ['id', 'store_name', 'price', 'stock'],
    project: (body, c) => {
      const data = checked(z.record(z.string(), z.unknown()), unwrap(body));
      const row = checked(product, data.id !== undefined ? data : data.storeInfo);
      if (row.id !== c.args.id) mismatch();
      const variants = checked(z.record(z.string(), sku), data.productValue ?? {});
      return { data: { ...row, skus: Object.values(variants) } };
    },
  },
};

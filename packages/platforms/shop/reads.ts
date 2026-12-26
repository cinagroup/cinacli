import { z } from 'zod';
import { checked, count, decimal, id, pageFields, wireId } from '../../contracts/common.js';
import type { Spec } from '../../contracts/types.js';
import { mismatch } from '../../core/errors.js';
import { paged, unwrap } from './response.js';
export const state = z.int();
export const bit = z.union([z.literal(0), z.literal(1)]);
export const item = z.object({ id: wireId });
export const visibleProduct = item.extend({
  store_name: z.string(),
  price: z.union([decimal, z.number().nonnegative()]).transform(String).pipe(decimal),
  is_show: bit,
  stock: count.nullable(),
});
export const order = item.extend({ order_id: z.string(), paid: bit, status: state, pay_price: decimal });
export const role = item.extend({ role_name: z.string(), status: state });
export const account = item.extend({ status: state });
export const pageQuery = { page: 'page', limit: 'limit' };
export function listing(
  zh: string,
  en: string,
  example: string,
  ref: string,
  row: z.ZodObject,
  columns?: string[],
): Spec {
  return {
    zh,
    en,
    example,
    ref,
    columns: columns ?? Object.keys(row.shape).slice(0, 6),
    input: z.strictObject(pageFields),
    query: pageQuery,
    preview: ['page', 'limit'],
    output: z.array(row),
    project: (body, c) => paged(unwrap(body), c.args, row),
  };
}
export function detail(zh: string, en: string, example: string, ref: string, row: z.ZodObject): Spec {
  return {
    zh,
    en,
    example: example + ' 12',
    ref,
    input: z.strictObject({ id }),
    preview: ['id'],
    positions: ['id'],
    output: row,
    project: (body, c) => {
      const data = checked(row, unwrap(body));
      if (data.id !== c.args.id) mismatch();
      return { data };
    },
  };
}

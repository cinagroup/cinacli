import { z } from 'zod';
import { checked, count } from '../../contracts/common.js';
import type { Args } from '../../contracts/types.js';
import { CliError, mismatch } from '../../core/errors.js';
export function unwrap(body: unknown, partner = false) {
  const { status, data } = checked(z.object({ status: z.int(), data: z.unknown(), msg: z.string() }), body);
  const info = { serviceCode: status };
  switch (status) {
    case 200:
      if (data === undefined) mismatch();
      return data;
    case 410000:
      throw new CliError(
        'AUTH_REQUIRED',
        partner ? '请检查合作方登录状态和接口授权' : '请检查当前角色登录状态与权限',
        info,
      );
    case 410001:
      throw new CliError('AUTH_EXPIRED', '商城登录已过期', info);
    case 410002:
    case 403:
      throw new CliError('PERMISSION_DENIED', '商城账号或操作受限', info);
    case 404:
      throw new CliError('NOT_FOUND', '未找到商城资源', info);
    case 409:
    case 412:
      throw new CliError('CONFLICT', '商城资源状态已变化', info);
    case 429:
      throw new CliError('RATE_LIMITED', '商城请求受限', info);
    default:
      if (status >= 500 && status < 600) throw new CliError('UPSTREAM', '商城服务不可用', info);
      throw new CliError('BUSINESS_REJECTED', '商城未接受该操作，请核对参数和状态', info);
  }
}
export function paged(payload: unknown, args: Args, schema: z.ZodType) {
  const { list, count: total } = checked(z.object({ list: z.array(schema), count }), payload);
  const page = Number(args.page),
    limit = Number(args.limit);
  return { data: list, meta: { page, limit, total, hasMore: page * limit < total } };
}

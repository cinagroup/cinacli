import { z } from 'zod';
import { checked, count, empty } from '../../contracts/common.js';
import type { Context, Registry } from '../../contracts/types.js';
import { CliError, mismatch } from '../../core/errors.js';
import { checkHttp, type Received } from '../../core/http.js';

const currency = z.string().regex(/^[A-Z]{3}$/);
const info = z.object({
  workspace_id: z.string().min(1),
  budget_max: z.number().nullable(),
  budget_spent: z.number(),
  wallet_balance: z.number(),
  total_remaining: z.number().nullable(),
  budget_period: z.string(),
  budget_reset_at: z.string().nullable(),
  billing_currency: currency,
});
const adminModel = z.object({
  id: z.string().min(1),
  display_name: z.string().nullable(),
  vendor: z.string().nullable(),
  routes_count: count,
  active_routes_count: count,
  retired_at: z.string().nullable(),
  status: z.union([z.int(), z.string()]).optional(),
});
export const userModel = z.object({
  id: z.string().min(1),
  object: z.literal('model'),
  model_info: z.object({
    vendor: z.string(),
    display_name: z.string().nullable(),
    route_groups: z.array(z.string()),
    inbound: z.array(z.object({ protocol: z.string(), operation: z.string() })),
    tags: z.array(z.string()).optional(),
    context_window: count.nullable(),
    max_tokens: count.nullable(),
    regions: z.array(z.string()).optional(),
    input_modalities: z.array(z.string()).nullish(),
    output_modalities: z.array(z.string()).nullish(),
  }),
});
export const userModels = z.object({ object: z.literal('list'), data: z.array(userModel) });
const gateway = z.object({
  code: z.string().optional(),
  error: z.object({ code: z.string().optional() }).optional(),
});
export function tokenResponse(r: Received, c: Context) {
  if (r.status >= 400) {
    const err = gateway.safeParse(r.body);
    const code = r.headers.get('x-octafuse-error-code') ?? err.data?.code ?? err.data?.error?.code;
    const details = { httpStatus: r.status, serviceCode: code };
    if (code === 'gateway.budget_exceeded')
      throw new CliError('BUSINESS_REJECTED', '额度不足，请检查余额和预算重置时间', details);
    if (code === 'gateway.auth_failed') throw new CliError('AUTH_REQUIRED', '请检查对应的网关密钥', details);
    if (code === 'upstream.auth_failed')
      throw new CliError('UPSTREAM', '上游供应商无法验证网关凭据', details);
    if (r.status === 403 && c.op.permission)
      throw new CliError('PERMISSION_DENIED', '请核实管理密钥的授权范围', {
        requiredPermission: c.op.permission,
        httpStatus: 403,
      });
  }
  return checkHttp(r);
}
export const groups = z
  .string()
  .max(512)
  .regex(/^[a-zA-Z0-9._-]+(?:,[a-zA-Z0-9._-]+)*$/);
export const account: Registry = {
  'token.me': {
    zh: '查看工作区预算、钱包余额和剩余额度',
    en: 'Show workspace budget and wallet balance',
    keywords: ['余额', '消费', '额度'],
    input: empty,
    output: info,
    example: 'cina token me',
    ref: 'packages/proxy/src/routes/v1/me.ts',
    response: tokenResponse,
    columns: ['workspace_id', 'budget_max', 'budget_spent', 'total_remaining', 'billing_currency'],
    project: (body) => ({ data: body }),
  },
  'token.models.list': {
    zh: '查看用户可见模型和入口，默认 LLM 及 default,free 分组',
    en: 'List available models and protocols, default LLM and default,free groups',
    example: 'cina token models list --kind all',
    ref: 'packages/proxy/src/routes/v1/models.ts',
    response: tokenResponse,
    input: z.strictObject({
      kind: z.enum(['llm', 'all', 'embedding', 'image', 'audio']).optional(),
      'route-groups': groups.optional(),
      region: z
        .string()
        .max(64)
        .regex(/^[a-zA-Z0-9_-]+$/)
        .optional(),
    }),
    query: { kind: 'kind', 'route-groups': 'route_groups', region: 'region' },
    output: z.array(userModel),
    columns: ['id'],
    project: (body) => ({ data: checked(userModels, body).data }),
  },
  'token.admin.models.list': {
    zh: '使用管理密钥查询模型状态和路由数量',
    en: 'Inspect model status and route counts with an admin key',
    example: 'cina token admin models list',
    ref: 'packages/admin/lib/routes/admin/models.ts',
    input: empty,
    output: z.array(adminModel),
    columns: ['id', 'display_name', 'vendor', 'routes_count', 'active_routes_count', 'retired_at'],
    response: tokenResponse,
    project: (body) => {
      const { success } = checked(z.object({ success: z.boolean() }), body);
      if (!success) throw new CliError('BUSINESS_REJECTED', '管理服务拒绝了查询');
      const r = checked(z.object({ data: z.array(adminModel), count, billing_currency: currency }), body);
      if (r.count !== r.data.length) mismatch();
      return { data: r.data, meta: { total: r.count, currency: r.billing_currency } };
    },
  },
};

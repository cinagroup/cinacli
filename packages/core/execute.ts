import { effectful } from '../contracts/catalog.js';
import { checked } from '../contracts/common.js';
import type { Args, Context, Options, Policy, Result, Runtime, Spec } from '../contracts/types.js';
import { originOf, type Selection } from './config.js';
import { fromEnvironment, type Slot, slots, vault } from './credentials.js';
import { CliError, configError, invalid, mismatch } from './errors.js';
import { aborted, checkHttp } from './http.js';
import { confirmAction } from './io.js';

export function buildUrl(origin: string, path: string, args: Args, query: Record<string, string> = {}) {
  if (!/^\/(?!\/)[a-z0-9_./{}-]+$/i.test(path) || path.split('/').some((s) => s === '.' || s === '..'))
    mismatch();
  const url = new URL(
    path.replace(/{(\w+)}/g, (_, key: string) => {
      const v = args[key] ?? args[key.replace(/[A-Z]/g, (ch) => '-' + ch.toLowerCase())];
      if (v === undefined || v === '' || /[\\/%?#\p{Cc}]/u.test(String(v)) || v === '.' || v === '..')
        invalid('资源标识无效');
      return encodeURIComponent(v);
    }),
    origin,
  );
  if (url.origin !== origin) mismatch();
  for (const [arg, key] of Object.entries(query)) {
    const v = args[arg];
    if (v !== undefined) url.searchParams.set(key, String(v));
  }
  return url;
}
export async function boundCredential(c: Context, slot: Slot) {
  if (slot !== c.op.credential || slots[slot] !== c.op.endpoint) mismatch();
  const credential = await vault(c, slot, c.store).load();
  if (credential.expires !== undefined && credential.expires <= Date.now())
    throw new CliError('AUTH_EXPIRED', '登录已过期，请重新授权');
  if (c.confirmedCredential && JSON.stringify(credential) !== JSON.stringify(c.confirmedCredential))
    throw new CliError('CONFLICT', '确认期间登录身份或凭据已改变，请重新核对后操作');
  c.identity = { subject: credential.subject, tenant: credential.tenant };
  return credential;
}
export async function bearer(c: Context, slot: Slot) {
  const credential = await boundCredential(c, slot);
  return { Authorization: 'Bearer ' + credential.token };
}
export function isCI() {
  return !!process.env.CI && !['false', '0'].includes(process.env.CI);
}
export async function execute(
  op: Policy,
  spec: Spec,
  raw: Args,
  selection: Selection,
  options: Options,
  runtime: Runtime,
): Promise<Result> {
  const parsed = spec.input.safeParse(raw);
  if (!parsed.success) {
    const field = String(parsed.error.issues[0]?.path[0] ?? '');
    throw new CliError('INVALID_ARGUMENT', '缺少参数或值无效，请查看命令帮助', {
      field: Object.hasOwn(spec.input.shape, field) ? field : undefined,
    });
  }
  const args = parsed.data as Args;
  const origin = originOf(selection, op.endpoint);
  const timeout = Math.min(options.timeoutMs ?? spec.timeoutMs ?? 15000, 300000);
  const ctx: Context = { ...selection, ...runtime, origin, options, op, args };
  const blocked = op.featureGates?.filter((g) => !selection.profile.features?.[g]) ?? [];
  const writes = effectful(op.effect);
  const template =
    typeof op.source === 'string' && op.source.startsWith('GET ') ? op.source.slice(4) : undefined;
  const url =
    op.implementation === 'generated' && template
      ? buildUrl(origin, template, spec.bind?.(args) ?? args, spec.query)
      : undefined;
  if (url) for (const [key, value] of Object.entries(spec.fixedQuery ?? {})) url.searchParams.set(key, value);
  if (options.format === 'table' && (!spec.columns || options.dryRun)) invalid('此操作仅支持 JSON');
  if (options.dryRun && op.effect === 'session') invalid('会话命令不支持预览');
  if (!options.dryRun) {
    if ((isCI() || writes) && !options.profile) configError('此操作必须显式指定 --profile');
    if (blocked.length) throw new CliError('CAPABILITY_UNAVAILABLE', '当前环境未启用 ' + blocked.join(', '));
    if (op.interactiveOnly && !options.interactive)
      throw new CliError('CONFIRMATION_REQUIRED', '此操作需要在终端交互确认');
    if (op.credential !== 'none' && fromEnvironment(op.credential) !== undefined && !options.profile)
      configError('使用环境变量凭据时必须指定 --profile');
  }
  if (runtime.signal.aborted) throw aborted(runtime.signal);
  await spec.prepare?.(ctx);
  const preview = Object.fromEntries(
    (spec.preview ?? []).filter((k) => args[k] !== undefined).map((k) => [k, args[k]]),
  );
  const target = {
    environment: selection.profile.environment,
    origin,
    source: op.source,
    parameters: preview,
    summary: ctx.summary,
    effect: op.effect,
    credential: op.credential,
    permission: op.permission,
    requiredScopes: op.requiredScopes,
    blocked,
    confirmationRequired: !!op.confirmationRequired,
    impact:
      op.id === 'shop.manager.assignments.commit'
        ? '整单快递发货，可能触发配送通知'
        : op.id === 'shop.admin.assignments.commit'
          ? '变更门店履约授权，不会发货'
          : op.effect === 'realtime'
            ? '可能影响在线和已读状态'
            : op.effect === 'message'
              ? '向客户发送一条消息'
              : op.effect === 'billable'
                ? '该请求可能产生费用'
                : op.id.endsWith('.set-visibility')
                  ? '商品状态变动可能影响购物车'
                  : undefined,
  };
  if (options.dryRun) return { data: { dryRun: true, ...target, verifiedOnline: false } };
  if (op.confirmationRequired) {
    const productionProduct =
      selection.profile.environment === 'production' && op.id.endsWith('.set-visibility');
    if (productionProduct && args['confirm-product'] !== args.id)
      invalid('生产操作需要 --confirm-product 匹配同一商品');
    const forced = op.interactiveOnly || productionProduct;
    if (options.interactive && (forced || !options.yes) && op.credential !== 'none') {
      ctx.confirmedCredential = await boundCredential(ctx, op.credential);
    }
    const prompt = op.id + ' ' + selection.name + ' ' + JSON.stringify({ ...target, actor: ctx.identity });
    if (runtime.prompts && options.interactive) await runtime.prompts.confirm(prompt);
    else {
      const targetId = forced ? (args.id ?? args.uid) : undefined;
      await confirmAction(
        prompt,
        options.interactive,
        !forced && options.yes,
        targetId === undefined ? undefined : String(targetId),
      );
    }
  }
  ctx.signal = AbortSignal.any([runtime.signal, AbortSignal.timeout(timeout)]);
  const deadline = Date.now() + timeout;
  ctx.transport = {
    request: (req, signal) => {
      if (req.url.origin !== origin || req.url.username || req.url.password || req.url.hash) mismatch();
      if (
        req.headers?.Authorization &&
        op.credential === 'none' &&
        !(op.id === 'shop.user.login' && req.url.pathname === '/api/userinfo' && req.method === 'GET')
      )
        mismatch();
      return runtime.transport.request(
        { ...req, deadline, retry: req.retry && op.retry === 'bounded-read' },
        signal,
      );
    },
  };
  let result: Result;
  if (spec.execute) result = await spec.execute(ctx);
  else if (spec.invoke && spec.project) {
    const fields = Object.fromEntries(
      Object.entries(spec.query ?? {})
        .filter(([key]) => args[key] !== undefined)
        .map(([key, name]) => [name, args[key]]),
    );
    result = spec.project(await spec.invoke(ctx, fields), ctx);
  } else {
    if (!url || !spec.project) mismatch();
    const headers = op.credential === 'none' ? undefined : await bearer(ctx, op.credential);
    if (headers) await spec.beforeRead?.(ctx, headers, url);
    const response = await ctx.transport.request({ url, method: 'GET', headers, retry: true }, ctx.signal);
    const body = spec.response ? spec.response(response, ctx) : checkHttp(response);
    result = spec.project(body, ctx);
  }
  return { ...result, data: checked(spec.output, result.data) };
}

import { z } from 'zod';
import { checked, empty, wireId } from '../../contracts/common.js';
import type { Context, Registry } from '../../contracts/types.js';
import { type Credential, vault } from '../../core/credentials.js';
import { asCliError, CliError, invalid, mismatch } from '../../core/errors.js';
import { checkHttp } from '../../core/http.js';
import { safeText } from '../../core/io.js';
import { unwrap } from './response.js';

const roles = ['admin', 'supplier', 'kefu', 'user'] as const;
type Role = (typeof roles)[number];
const titles = { admin: '商城后台', supplier: '供应商', kefu: '客服', user: '普通用户' };
const refs = {
  admin: 'api/v1/AdminController',
  supplier: 'supplier/SupplierController',
  kefu: 'kefu/KefuController',
  user: 'api/v1/LoginController',
};
const exp = z.int().positive().max(9999999999);
const basic = z.object({ token: z.string().min(1), expires_time: exp });
const employee = basic.extend({ user_info: z.object({ id: wireId }) });
const supplier = employee.extend({
  user_info: employee.shape.user_info.extend({
    supplier_id: wireId,
    is_primary: z.boolean(),
    supplier_name: z.string(),
  }),
});
const kefuIdentity = z.object({ id: wireId, uid: wireId });
const kefu = z.object({ token: z.string().min(1), exp_time: exp, kefuInfo: kefuIdentity });
const result = z.object({
  role: z.enum(roles),
  subject: wireId,
  expiresAt: z.iso.datetime(),
  supplierId: wireId.optional(),
  supplierName: z.string().optional(),
  primary: z.boolean().optional(),
  uid: wireId.optional(),
});
const challenge = () =>
  new CliError(
    'INTERACTIVE_AUTH_REQUIRED',
    '请使用交互终端和支持命令行登录的部署。网页验证码或设备验证需要平台提供正式交接方式',
  );
export async function prompts(c: Context) {
  if (!c.options.interactive) throw challenge();
  if (c.prompts) return c.prompts;
  const { input, password, confirm } = await import('@inquirer/prompts');
  const settings = { input: process.stdin, output: process.stderr, signal: c.signal };
  return {
    ask: (message: string, hidden = false) =>
      hidden ? password({ message, mask: true }, settings) : input({ message }, settings),
    confirm: async (label: string) => {
      if (!(await confirm({ message: safeText(label), default: false }, settings)))
        throw new CliError('CONFIRMATION_REQUIRED', '已取消登录');
    },
  };
}
function source(role: Role) {
  return 'workers-ts/src/controllers/' + refs[role] + '.ts';
}
async function post(c: Context, path: string, fields: Record<string, string>) {
  const r = await c.transport.request(
    {
      method: 'POST',
      url: new URL(path, c.origin),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(fields),
      effectful: true,
      maxBytes: 1024 * 1024,
    },
    c.signal,
  );
  const info = z.object({ msg: z.string() }).safeParse(r.body);
  if (
    (r.status >= 300 && r.status < 400) ||
    r.headers.get('content-type')?.includes('text/html') ||
    (info.success && /登录验证|验证码|captcha|人机验证|设备验证|登录目标|同源/i.test(info.data.msg))
  )
    throw challenge();
  return unwrap(checkHttp(r));
}
async function authRequest(c: Context, role: Role, p: Awaited<ReturnType<typeof prompts>>) {
  const account = (await p.ask('账号')).trim();
  const password = await p.ask('密码', true);
  if (!account || account.length > 128 || !password || password.length > 256)
    invalid('账号或密码长度超出允许范围');
  if (role === 'admin' && c.profile.shop?.adminLogin === 'sms') {
    const { secure_key } = checked(
      z.object({ secure_key: z.uuid() }),
      await post(c, '/adminapi/login/secure', { account, pwd: password }),
    );
    await p.confirm('向账号绑定的手机发送一次验证码');
    const { expires_in } = checked(
      z.object({ sent: z.literal(true), expires_in: z.int().positive() }),
      await post(c, '/adminapi/verify', { account, secure_key }),
    );
    const end = Date.now() + 1000 * expires_in;
    const code = await p.ask('短信验证码', true);
    if (!/^\d{4,8}$/.test(code) || Date.now() >= end) invalid('验证码格式错误或已过期');
    return post(c, '/adminapi/login', { account, secure_key, code });
  }
  const path =
    role === 'admin'
      ? '/adminapi/login'
      : role === 'supplier'
        ? '/supplierapi/login'
        : role === 'kefu'
          ? '/kefuapi/login'
          : '/api/login';
  return post(
    c,
    path,
    role === 'admin' || role === 'supplier' ? { account, pwd: password } : { account, password },
  );
}
async function session(c: Context, role: Role, value: unknown) {
  switch (role) {
    case 'admin': {
      const { token, expires_time, user_info } = checked(employee, value);
      return { token, seconds: expires_time, subject: user_info.id };
    }
    case 'supplier': {
      const { token, expires_time, user_info: u } = checked(supplier, value);
      return {
        token,
        seconds: expires_time,
        subject: u.id,
        tenant: u.supplier_id,
        supplierId: u.supplier_id,
        supplierName: u.supplier_name,
        primary: u.is_primary,
      };
    }
    case 'kefu': {
      const { token, exp_time, kefuInfo } = checked(kefu, value);
      return { token, seconds: exp_time, subject: kefuInfo.id, tenant: kefuInfo.uid, uid: kefuInfo.uid };
    }
    case 'user': {
      const { token, expires_time } = checked(basic, value);
      const identity = await c.transport.request(
        {
          url: new URL('/api/userinfo', c.origin),
          method: 'GET',
          headers: { Authorization: 'Bearer ' + token },
        },
        c.signal,
      );
      const { uid } = checked(z.object({ uid: wireId }), unwrap(checkHttp(identity)));
      return { token, seconds: expires_time, subject: uid };
    }
  }
}
async function login(c: Context, role: Role) {
  const p = await prompts(c);
  const key = vault(c, ('shop-' + role) as `shop-${Role}`, c.store);
  return key.lock(async () => {
    const previous = await key.saved();
    await p.confirm('登录 ' + titles[role] + ' ' + c.name + ' ' + c.origin);
    const value = await session(c, role, await authRequest(c, role, p));
    const { token, seconds, subject, tenant, ...extra } = value;
    const expires = seconds * 1000;
    if (expires <= Date.now()) mismatch();
    if (previous && (previous.subject !== subject || previous.tenant !== tenant)) {
      await p.confirm('更换当前账号为 ' + subject + (tenant ? '，关联 ID ' + tenant : ''));
    }
    const data = checked(result, { role, subject, expiresAt: new Date(expires).toISOString(), ...extra });
    await key.write({ token, subject, tenant, expires } satisfies Credential);
    return { data };
  });
}
async function logout(c: Context, role: Role) {
  const key = vault(c, ('shop-' + role) as `shop-${Role}`, c.store);
  return key.lock(async () => {
    const existing = await key.saved();
    if (!existing) return { data: { localRemoved: false, remoteRevocation: 'no-session' } };
    const [method, path] = String(c.op.source).split(' ');
    const headers: Record<string, string> = { Authorization: 'Bearer ' + existing.token };
    if (role === 'admin') headers['X-Admin-Confirmed'] = 'logout-current-admin';
    let failed: CliError | undefined;
    try {
      const response = await c.transport.request(
        { url: new URL(path!, c.origin), method: method!, headers, effectful: true },
        c.signal,
      );
      unwrap(checkHttp(response));
    } catch (e) {
      failed = asCliError(e);
    }
    const localRemoved = await key.forget();
    if (failed)
      throw new CliError(failed.code, '无法确认服务端退出结果，请在对应平台核对会话', {
        ...failed.details,
        localRemoved,
        remoteRevocation: 'unconfirmed',
      });
    return { data: { localRemoved, remoteRevocation: 'confirmed' } };
  });
}
const menu = z.object({ id: wireId, menu_name: z.string(), unique_auth: z.string() });
const adminInfo = z.object({ id: wireId });
export const sessions: Registry = {
  'shop.admin.whoami': {
    zh: '核对当前管理员编号',
    en: 'Verify administrator identity',
    ref: 'workers-ts/src/controllers/api/v1/AdminProfileController.ts',
    input: empty,
    output: adminInfo,
    example: 'cina shop admin whoami',
    columns: ['id'],
    project: (body, c) => {
      const data = checked(adminInfo, unwrap(body));
      if (data.id !== c.identity?.subject) mismatch();
      return { data };
    },
  },
  'shop.supplier.menus.list': {
    zh: '查看当前供应商账号的菜单和权限标识',
    en: 'List menus and permission hints for this supplier account',
    ref: source('supplier'),
    input: empty,
    output: z.array(menu),
    example: 'cina shop supplier menus list',
    columns: ['id', 'menu_name', 'unique_auth'],
    project: (body) => ({ data: unwrap(body) }),
  },
  'shop.kefu.whoami': {
    zh: '核对客服编号和绑定的会员 UID',
    en: 'Verify agent ID and linked user UID',
    ref: source('kefu'),
    input: empty,
    output: kefuIdentity,
    example: 'cina shop kefu whoami',
    columns: ['id', 'uid'],
    project: (body, c) => {
      const data = checked(kefuIdentity, unwrap(body));
      if (data.id !== c.identity?.subject || data.uid !== c.identity.tenant) mismatch();
      return { data };
    },
  },
};
for (const role of roles) {
  sessions['shop.' + role + '.login'] = {
    zh: '交互登录' + titles[role],
    en: 'Sign in to the shop as ' + role,
    example: 'cina shop ' + role + ' login',
    ref: source(role),
    input: empty,
    output: result,
    manual: true,
    timeoutMs: 300000,
    execute: (c) => login(c, role),
  };
  sessions['shop.' + role + '.logout'] = {
    zh: '退出' + titles[role] + '并移除本地凭据',
    en: 'Sign out and remove the local ' + role + ' credential',
    example: 'cina shop ' + role + ' logout',
    ref: source(role),
    input: empty,
    manual: true,
    output: z.object({ localRemoved: z.boolean(), remoteRevocation: z.enum(['no-session', 'confirmed']) }),
    execute: (c) => logout(c, role),
  };
}

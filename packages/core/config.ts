import { randomUUID } from 'node:crypto';
import { chmod, lstat, mkdir, open, readFile, rename, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { z } from 'zod';
import { CliError, configError } from './errors.js';
import { jsonInput } from './io.js';
import { windowsAcl } from './windows.js';

export const endpoints = [
  'auth',
  'seek',
  'tokenProxy',
  'tokenAdmin',
  'shopStore',
  'shopPartner',
  'shopAdmin',
  'shopSupplier',
  'shopKefu',
] as const;
export const flags = [
  'seekMcp',
  'seekProposals',
  'tokenInference',
  'shopVisibility',
  'shopAdminWrites',
  'shopSupplierWrites',
  'shopKefuWrites',
  'shopKefuLive',
  'shopAssignments',
] as const;
export type Target = (typeof endpoints)[number];
export type Feature = (typeof flags)[number];
export const nameSchema = z
  .string()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/)
  .refine((n) => !Object.hasOwn(Object.prototype, n) && n !== 'prototype');
export const identifier = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[A-Za-z0-9._:-]+$/);
export function isLoopback(host: string) {
  return ['127.0.0.1', '[::1]', 'localhost'].includes(host);
}
export function validOrigin(value: string, environment: string) {
  try {
    const u = new URL(value);
    if (value !== u.origin || u.username || u.password || u.hostname.endsWith('.')) return false;
    const local = isLoopback(u.hostname);
    return (
      (u.protocol === 'https:' && (!local || environment === 'test')) ||
      (u.protocol === 'http:' && environment === 'test' && local)
    );
  } catch {
    return false;
  }
}
export const profileSchema = z
  .strictObject({
    version: z.literal(1),
    environment: z.enum(['test', 'sandbox', 'staging', 'production']),
    endpoints: z.partialRecord(z.enum(endpoints), z.string().max(512).url()),
    auth: z.strictObject({ clientId: identifier }).optional(),
    shop: z
      .strictObject({ appId: identifier.optional(), adminLogin: z.enum(['password', 'sms']).optional() })
      .optional(),
    features: z.partialRecord(z.enum(flags), z.boolean()).optional(),
  })
  .superRefine((p, ctx) => {
    const values = Object.values(p.endpoints);
    if (!values.length || values.some((v) => !validOrigin(v, p.environment)))
      ctx.addIssue({ code: 'custom', message: 'invalid origin' });
    if (p.features?.seekProposals && !p.features.seekMcp)
      ctx.addIssue({ code: 'custom', message: 'enable seekMcp first' });
  });
export type Profile = z.infer<typeof profileSchema>;
export type Selection = { name: string; profile: Profile };
export function originOf({ profile }: Selection, target: Target) {
  return profile.endpoints[target] ?? configError(`当前环境缺少 ${target} 地址`);
}
export function parseProfile(value: unknown) {
  const result = profileSchema.safeParse(value);
  return result.success
    ? result.data
    : configError('请检查配置版本、字段、HTTPS origin 和功能开关。仅 test 环境的回环地址可用 HTTP');
}
export function configDirectory() {
  const base =
    process.platform === 'win32'
      ? process.env.APPDATA || join(homedir(), 'AppData', 'Roaming')
      : process.platform === 'darwin'
        ? join(homedir(), 'Library', 'Application Support')
        : process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
  if (!isAbsolute(base)) configError('配置目录必须为绝对路径');
  return join(base, process.platform === 'linux' ? 'cina' : 'Cina');
}
export function checkName(value: string) {
  if (!nameSchema.safeParse(value).success || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(value))
    configError('环境名称无效');
  return value;
}
const storeSchema = z.strictObject({
  version: z.literal(1),
  selected: nameSchema.optional(),
  profiles: z.record(nameSchema, profileSchema),
});
type Store = z.infer<typeof storeSchema>;
function file() {
  return join(configDirectory(), 'profiles.json');
}
export async function readConfig(): Promise<Store> {
  try {
    const parent = await lstat(configDirectory());
    if (
      !parent.isDirectory() ||
      (process.platform !== 'win32' && (parent.uid !== process.getuid?.() || (parent.mode & 0o077) !== 0))
    )
      configError('配置目录必须归当前用户所有且仅本人可访问');
    const info = await lstat(file());
    if (
      !info.isFile() ||
      info.size > 1024 * 1024 ||
      (process.platform !== 'win32' && ((info.mode & 0o077) !== 0 || info.uid !== process.getuid?.()))
    )
      configError('配置文件必须归当前用户所有且仅本人可访问');
    await windowsAcl(configDirectory(), 'read');
    const store = storeSchema.parse(jsonInput(await readFile(file(), 'utf8')));
    if (store.selected && !Object.hasOwn(store.profiles, store.selected)) configError('当前环境不存在');
    return store;
  } catch (e) {
    if (e instanceof CliError && e.code === 'CONFIG_INVALID') throw e;
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { version: 1, profiles: {} };
    return configError('无法读取个人配置，请检查文件权限、版本或 JSON 格式');
  }
}
export async function ensureDirectory() {
  const dir = dirname(file());
  const created = await mkdir(dir, { recursive: true, mode: 0o700 });
  const st = await lstat(dir);
  if (!st.isDirectory() || (process.platform !== 'win32' && st.uid !== process.getuid?.()))
    configError('配置目录无效');
  if (process.platform !== 'win32') await chmod(dir, 0o700);
  await windowsAcl(dir, created ? 'create' : 'check');
  return dir;
}
export async function withLock<T>(key: string, fn: () => Promise<T>) {
  const dir = await ensureDirectory();
  const { default: locker } = await import('proper-lockfile');
  const release = await locker
    .lock(join(dir, key), { realpath: false, retries: { retries: 20, minTimeout: 100, maxTimeout: 500 } })
    .catch(() => {
      throw new CliError('CONFLICT', '配置或凭据正由其他进程使用');
    });
  try {
    return await fn();
  } finally {
    await release();
  }
}
export async function changeConfig(change: (store: Store) => void) {
  return withLock('profiles', async () => {
    const store = await readConfig();
    change(store);
    const temp = join(configDirectory(), randomUUID() + '.tmp');
    const data = JSON.stringify(storeSchema.parse(store), null, 2) + '\n';
    if (Buffer.byteLength(data) > 1024 * 1024) configError('个人配置超出大小限制');
    try {
      const handle = await open(temp, 'wx', 0o600);
      try {
        await handle.writeFile(data);
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(temp, file());
    } finally {
      await unlink(temp).catch(() => {});
    }
  });
}
export function selected(store: Store, requested?: string): Selection {
  const name = checkName(
    requested ??
      process.env.CINA_PROFILE ??
      store.selected ??
      configError('请用 cina profile add 添加环境并用 --profile 指定'),
  );
  const profile = Object.hasOwn(store.profiles, name) ? store.profiles[name] : undefined;
  if (!profile) throw new CliError('PROFILE_NOT_FOUND', '找不到指定的 profile，请运行 cina profile list');
  return { name, profile };
}

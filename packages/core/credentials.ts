import { createHash } from 'node:crypto';
import { z } from 'zod';
import { originOf, type Selection, type Target, withLock } from './config.js';
import { CliError, invalid } from './errors.js';

export const slots = {
  'token-user': 'tokenProxy',
  'token-admin': 'tokenAdmin',
  'shop-app': 'shopPartner',
  'shop-out': 'shopPartner',
  'auth-oidc': 'auth',
  'seek-mcp': 'seek',
  'shop-admin': 'shopAdmin',
  'shop-supplier': 'shopSupplier',
  'shop-kefu': 'shopKefu',
  'shop-user': 'shopStore',
} as const satisfies Record<string, Target>;
export type Slot = keyof typeof slots;
const variables: Partial<Record<Slot, string>> = {
  'token-user': 'CINA_TOKEN_USER_KEY',
  'token-admin': 'CINA_TOKEN_ADMIN_KEY',
  'shop-app': 'CINA_SHOP_APP_SECRET',
  'shop-out': 'CINA_SHOP_OUT_TOKEN',
};
export const importable = ['token-user', 'token-admin', 'shop-app'] as const;
const secret = z
  .string()
  .min(1)
  .max(65536)
  .regex(/^[^\p{Cc}\p{Cf}\s]+$/u);
const record = z.strictObject({
  token: secret,
  expires: z.int().positive().optional(),
  subject: z.string().optional(),
  refresh: secret.optional(),
  scopes: z.array(z.string()).optional(),
  clientId: z.string().optional(),
  tenant: z.string().optional(),
});
export type Credential = z.infer<typeof record>;
export interface Keychain {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<boolean>;
}
async function entry(key: string) {
  const { AsyncEntry } = await import('@napi-rs/keyring');
  return new AsyncEntry('com.cinagroup.cli', key, { linux: { store: 'secret-service' } });
}
export const systemStore: Keychain = {
  get: async (key) => (await entry(key)).getPassword(),
  set: async (key, value) => (await entry(key)).setPassword(value),
  remove: async (key) => (await entry(key)).deleteCredential(),
};
export function credentialKey(s: Selection, slot: Slot) {
  const app =
    slot === 'auth-oidc'
      ? s.profile.auth?.clientId
      : ['shop-app', 'shop-out'].includes(slot)
        ? s.profile.shop?.appId
        : undefined;
  const identity = [s.name, s.profile.environment, originOf(s, slots[slot]), slot, app];
  return slot + '-' + createHash('sha256').update(JSON.stringify(identity)).digest('hex');
}
export function fromEnvironment(slot: Slot) {
  const variable = variables[slot];
  return variable ? process.env[variable] : undefined;
}
function unavailable(): never {
  throw new CliError('KEYRING_UNAVAILABLE', '无法使用系统凭据库，请解锁或配置支持的环境变量');
}
export function verifySecret(slot: Slot, value: string) {
  if (!secret.safeParse(value).success) invalid('凭据为空、过长或含有空白字符');
  if (
    (slot === 'token-admin' && !/^sk-admin-[a-f0-9]{64}$/i.test(value)) ||
    (slot === 'token-user' && /^sk-admin-/i.test(value))
  )
    invalid('凭据与用途不匹配');
}
export function vault(selection: Selection, slot: Slot, store = systemStore) {
  const key = credentialKey(selection, slot);
  const saved = async (): Promise<Credential | null> => {
    try {
      const text = await store.get(key);
      return text === null ? null : record.parse(JSON.parse(text));
    } catch {
      return unavailable();
    }
  };
  return {
    saved,
    async load(): Promise<Credential> {
      const env = fromEnvironment(slot);
      if (env !== undefined) {
        verifySecret(slot, env);
        return { token: env } satisfies Credential;
      }
      const value = await saved();
      if (!value) throw new CliError('AUTH_REQUIRED', `请为当前环境配置 ${slot} 凭据`);
      return value;
    },
    async write(value: Credential) {
      verifySecret(slot, value.token);
      try {
        await store.set(key, JSON.stringify(record.parse(value)));
      } catch {
        return unavailable();
      }
    },
    async forget() {
      try {
        return await store.remove(key);
      } catch {
        return unavailable();
      }
    },
    lock: <T>(fn: () => Promise<T>) => withLock(key, fn),
  };
}
export async function credentialStatus(selection: Selection, store = systemStore) {
  const items = [];
  for (const slot of Object.keys(slots) as Slot[]) {
    if (!selection.profile.endpoints[slots[slot]]) continue;
    if (fromEnvironment(slot) !== undefined) {
      items.push({ slot, source: 'environment' });
      continue;
    }
    try {
      const value = await vault(selection, slot, store).saved();
      items.push({ slot, source: value ? 'keyring' : 'none', expires: value?.expires });
    } catch {
      items.push({ slot, source: 'unavailable' });
    }
  }
  return items;
}

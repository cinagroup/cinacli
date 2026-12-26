import { z } from 'zod';
import { checked, empty } from '../../contracts/common.js';
import type { Registry } from '../../contracts/types.js';
import { metadata, validateIssuer } from './issuer.js';
import { authSessions } from './session.js';

const provider = z.object({ id: z.string(), type: z.string() });
const capabilities = z.object({
  version: z.int().positive(),
  methods: z.object({
    emailPassword: z.boolean(),
    emailOtp: z.boolean(),
    phoneOtp: z.boolean(),
    passkey: z.boolean(),
    username: z.boolean().optional(),
    anonymous: z.boolean().optional(),
    magicLink: z.boolean().optional(),
    twoFactor: z.boolean().optional(),
    siwe: z.boolean().optional(),
    sso: z.boolean().optional(),
  }),
  oauthProviders: z.array(provider),
  oneTap: z.boolean().optional(),
  billing: z.boolean().optional(),
});
export const registry: Registry = {
  ...authSessions,
  'auth.discover': {
    zh: '查看并校验身份服务的 OIDC 元数据',
    en: 'Inspect verified OIDC discovery metadata',
    example: 'cina auth discover',
    keywords: ['身份发现', 'issuer', '授权服务器'],
    ref: 'workers/auth-api/src/auth-routing.ts',
    input: empty,
    output: metadata,
    project: (body, c) => ({ data: validateIssuer(body, c.origin) }),
  },
  'auth.capabilities': {
    zh: '查看当前环境开放的登录方式',
    en: 'List available sign-in methods and providers',
    example: 'cina auth capabilities',
    keywords: ['登录', '验证码', '通行密钥'],
    ref: 'workers/auth-api/src/capabilities.ts',
    input: empty,
    output: capabilities.extend({ methods: capabilities.shape.methods.partial() }),
    project: (body) => {
      const c = checked(capabilities, body);
      return {
        data: { ...c, methods: Object.fromEntries(Object.entries(c.methods).filter(([, on]) => on)) },
      };
    },
  },
};

import { z } from 'zod';
import { checked } from '../../contracts/common.js';

import { mismatch } from '../../core/errors.js';

export const metadata = z.object({
  issuer: z.url(),
  authorization_endpoint: z.url(),
  token_endpoint: z.url(),
  jwks_uri: z.url(),
  userinfo_endpoint: z.url(),
  revocation_endpoint: z.url().optional(),
  id_token_signing_alg_values_supported: z
    .array(z.enum(['ES256', 'RS256', 'EdDSA', 'Ed25519', 'PS256']))
    .optional(),
  revocation_endpoint_auth_methods_supported: z.array(z.string()).optional(),
  scopes_supported: z.array(z.string()).optional(),
  grant_types_supported: z.array(z.string()).optional(),
  code_challenge_methods_supported: z.array(z.string()).optional(),
  token_endpoint_auth_methods_supported: z.array(z.string()).optional(),
});
export function validateIssuer(body: unknown, origin: string) {
  const result = checked(metadata, body);
  if (result.issuer !== origin) mismatch();
  for (const raw of [
    result.authorization_endpoint,
    result.token_endpoint,
    result.userinfo_endpoint,
    result.jwks_uri,
    result.revocation_endpoint,
  ]) {
    if (raw === undefined) continue;
    const url = new URL(raw);
    if (url.origin !== origin || url.username || url.password || url.hash || url.search || raw !== url.href)
      mismatch();
  }
  return result;
}

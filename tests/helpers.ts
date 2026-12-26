import { vi } from 'vitest';
import { loadCommand } from '../packages/cli/directory.js';
import type { Args, Options, Runtime } from '../packages/contracts/types.js';
import { endpoints, parseProfile } from '../packages/core/config.js';
import type { Keychain } from '../packages/core/credentials.js';
import { execute } from '../packages/core/execute.js';
import type { HttpRequest, Received } from '../packages/core/http.js';
export const origin = 'https://test.example';
export const profile = parseProfile({
  version: 1,
  environment: 'sandbox',
  endpoints: Object.fromEntries(endpoints.map((p) => [p, origin])),
  auth: { clientId: 'example' },
  shop: { appId: 'test-app' },
});
export const selection = { name: 'demo', profile };
export function response(body: unknown, status = 200, contentType = 'application/json'): Received {
  return {
    body,
    status,
    headers: new Headers({ 'Content-Type': contentType }),
    json: contentType === 'application/json',
  };
}
export const envelope = (data: unknown, status = 200) => ({ status, msg: 'redact-me', data });
export function mockStore() {
  const saved = new Map<string, string>();
  return {
    get: vi.fn(async (key: string) => saved.get(key) ?? null),
    set: vi.fn(async (key: string, value: string) => {
      saved.set(key, value);
    }),
    remove: vi.fn(async (key: string) => saved.delete(key)),
  } satisfies Keychain;
}
export function setup(handler: (req: HttpRequest) => Received | Promise<Received>) {
  const request = vi.fn(async (req: HttpRequest) => handler(req));
  const store = mockStore();
  const runtime = {
    store,
    signal: new AbortController().signal,
    transport: { request },
    emit: vi.fn(),
  } satisfies Runtime;
  async function run(id: string, args: Args = {}, opts: Partial<Options> = {}, s = selection) {
    const { spec, op } = await loadCommand(id);
    return execute(
      op,
      spec,
      args,
      s,
      { interactive: false, lang: 'zh-CN', format: 'json', profile: s.name, ...opts },
      runtime,
    );
  }
  return { runtime, store, request, run };
}

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { Args } from '../../packages/contracts/types.js';
import { vault } from '../../packages/core/credentials.js';
import { origin, profile, response, selection, setup } from '../helpers.js';

const scopes = ['catalog:read', 'source:read', 'draft:propose'];
const enabled = { ...selection, profile: { ...profile, features: { seekMcp: true, seekProposals: true } } };
const workspace = 'a'.repeat(64),
  base = 'b'.repeat(40),
  uuid = '8f707b9a-ac73-484d-91ea-913eead29b90';
const target = { workspace, workpiece: 0 };
const file = { ...target, base, path: 'test.ts' };
const proposal = {
  proposalId: uuid,
  reviewUrl: origin + '/review',
  status: 'pending_review',
  changedFiles: ['test.ts'],
};
const workspaceRow = { workspaceId: workspace, title: 'test', url: origin + '/workspace' };
const inputs: Record<string, [Args, string, unknown]> = {
  'workspaces.list': [
    { query: 'private-query' },
    'list_workspaces',
    { workspaces: [workspaceRow], nextCursor: '20' },
  ],
  'outputs.find': [
    { workspace },
    'find_outputs',
    { outputs: [{ ...workspaceRow, workpieceId: 0, type: 'gadget' }], catchingUp: true },
  ],
  'files.list': [target, 'list_gadget_files', { baseCommit: base, files: [{ path: 'test.ts', bytes: 123 }] }],
  'files.read': [
    file,
    'read_gadget_file',
    { baseCommit: base, path: file.path, text: 'source', startLine: 1, endLine: 1, nextLine: 2 },
  ],
  'proposals.get': [{ ...target, 'proposal-id': uuid }, 'get_proposal', proposal],
  'proposals.create': [{ ...target, base, 'request-id': uuid }, 'propose_gadget_change', proposal],
};
let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'cina-mcp-'));
  for (const k of ['HOME', 'APPDATA', 'XDG_CONFIG_HOME', 'USERPROFILE']) vi.stubEnv(k, dir);
  await writeFile(
    join(dir, 'patch'),
    JSON.stringify({
      summary: 'private-summary',
      edits: [{ path: file.path, oldText: 'private-text', newText: 'updated' }],
    }),
  );
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});
function mcp(name: string, value: unknown) {
  const tools = [
    {
      name,
      inputSchema: { type: 'object' },
      annotations: { readOnlyHint: name !== 'propose_gadget_change' },
    },
  ];
  const { run, runtime, store } = setup(() => response(null));
  const calls: Record<string, unknown>[] = [];
  const reply = vi.fn<() => unknown>(() => ({ structuredContent: value, content: [], isError: false }));
  const fetchImpl = vi.fn(async (url: URL, init: RequestInit) => {
    if (
      String(url) !== origin + '/mcp' ||
      new Headers(init.headers).get('Authorization') !== 'Bearer seek-key' ||
      init.redirect !== 'manual'
    )
      throw Error();
    const { method, params, id } = JSON.parse(String(init.body));
    const res = (result: unknown) => Response.json({ jsonrpc: '2.0', id, result });
    switch (method) {
      case 'initialize':
        return res({
          protocolVersion: params.protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: 'test', version: '1' },
        });
      case 'notifications/initialized':
        return new Response(null, { status: 202 });
      case 'tools/list':
        return res({ tools });
      case 'tools/call':
        calls.push(params);
        return res(reply());
      default:
        throw Error();
    }
  });
  Object.assign(runtime, { fetchImpl });
  const grant = async (s = scopes) =>
    vault(enabled, 'seek-mcp', store).write({
      clientId: 'app',
      token: 'seek-key',
      scopes: s,
      expires: Date.now() + 50000,
    });
  return { run, calls, grant, fetchImpl, store, tools, reply };
}
for (const [id, [args, name, result]] of Object.entries(inputs)) {
  it('Seek ' + id + ' validates granted scopes, tool result and failure', async () => {
    const { run, calls, store, fetchImpl, grant, reply } = mcp(name, result);
    const path = 'seek.' + id;
    const values = id === 'proposals.create' ? { ...args, file: join(dir, 'patch') } : args;
    const dry = await run(path, values, { dryRun: true }, enabled);
    expect(JSON.stringify(dry)).not.toMatch(/private-(query|summary|text)/);
    expect(store.get).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
    await grant();
    const out = await run(path, values, { yes: true }, enabled);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.name).toBe(name);
    if ('workpiece' in values)
      expect(calls[0]?.arguments).toMatchObject({ workpieceId: 0, workspaceId: workspace });
    if (id === 'outputs.find') expect(out.meta?.catchingUp).toBe(true);
    if (id === 'files.read') expect(out.meta?.nextLine).toBe(2);
    reply.mockImplementationOnce(() => ({
      structuredContent: undefined,
      content: [{ type: 'text', text: 'STALE_BASE' }],
      isError: true,
    }));
    await expect(run(path, values, { yes: true }, enabled)).rejects.toMatchObject({ code: 'STALE_BASE' });
    expect(calls).toHaveLength(2);
  });
}
it('no calls when scope, server tool or safe path is missing', async () => {
  const { run, calls, tools, grant, fetchImpl } = mcp('read_gadget_file', null);
  await grant(['catalog:read']);
  await expect(run('seek.files.read', file, {}, enabled)).rejects.toMatchObject({
    code: 'PERMISSION_DENIED',
  });
  await grant();
  await expect(run('seek.files.read', { ...file, path: '../secret' }, {}, enabled)).rejects.toMatchObject({
    code: 'INVALID_ARGUMENT',
  });
  expect(fetchImpl).not.toHaveBeenCalled();
  tools.splice(0);
  await expect(run('seek.files.read', file, {}, enabled)).rejects.toMatchObject({
    code: 'CAPABILITY_UNAVAILABLE',
  });
  expect(calls).toHaveLength(0);
});
it('checks the resource and issuer, registers loopback client and persists only granted scopes', async () => {
  const { run, request, runtime, store } = setup((req) => {
    if (req.url.pathname.endsWith('/mcp'))
      return response({ resource: origin + '/mcp', authorization_servers: [origin] });
    if (req.url.pathname === '/oauth/register') {
      const { redirect_uris } = JSON.parse(req.body!);
      return response({ client_id: 'client', redirect_uris, token_endpoint_auth_method: 'none' }, 201);
    }
    return response({
      issuer: origin,
      registration_endpoint: origin + '/oauth/register',
      authorization_endpoint: origin + '/oauth/authorize',
      token_endpoint: origin + '/oauth/token',
      scopes_supported: scopes,
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
    });
  });
  const openBrowser = async (url: URL) => {
    const redirect = new URL(url.searchParams.get('redirect_uri')!);
    redirect.searchParams.set('state', url.searchParams.get('state')!);
    redirect.searchParams.set('code', 'synthetic-code');
    if (url.searchParams.get('resource') !== origin + '/mcp') throw Error();
    await fetch(redirect);
  };
  const fetchImpl = async (url: string, init: RequestInit) => {
    if (
      url !== origin + '/oauth/token' ||
      new URLSearchParams(String(init.body)).get('resource') !== origin + '/mcp'
    )
      throw Error();
    return Response.json({
      token_type: 'Bearer',
      expires_in: 600,
      scope: 'catalog:read',
      access_token: 'secret-access',
    });
  };
  Object.assign(runtime, { openBrowser, fetchImpl });
  await expect(run('seek.login', { access: 'source' }, {}, enabled)).rejects.toMatchObject({
    code: 'INTERACTIVE_AUTH_REQUIRED',
  });
  expect(request).not.toHaveBeenCalled();
  const out = await run('seek.login', { access: 'source' }, { interactive: true }, enabled);
  expect(out.data).toMatchObject({ scopes: ['catalog:read'] });
  expect(JSON.stringify(out)).not.toContain('secret-access');
  expect((await vault(enabled, 'seek-mcp', store).saved())?.token).toBe('secret-access');
});

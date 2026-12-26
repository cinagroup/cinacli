import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { effectful, optionsFor, platformOf, platforms, toolName } from '../contracts/catalog.js';
import { commits } from '../contracts/common.js';
import type { Policy, Summary } from '../contracts/types.js';
import { endpoints, flags, profileSchema } from '../core/config.js';
import { slots } from '../core/credentials.js';
import { exits } from '../core/errors.js';
import { registry as auth } from '../platforms/auth/index.js';
import { registry as seek } from '../platforms/seek/index.js';
import { registry as shop } from '../platforms/shop/index.js';
import { registry as token } from '../platforms/token/index.js';

const plans: Policy[] = JSON.parse(await readFile('docs/operations.plan.json', 'utf8')).operations;
const registry = { auth, token, shop, seek };
const ids = new Set<string>(),
  tools = new Set<string>();
const files = new Map<string, string>();
const catalog: Summary[] = [];
const folder = 'packages/_generated';
const json = (data: unknown) => JSON.stringify(data, null, 2) + '\n';
const checking = process.argv.includes('--check');
const pkg = JSON.parse(await readFile('package.json', 'utf8'));
for (const op of plans) {
  const { id, command, endpoint, credential, effect, retry } = op;
  assert(
    /^(auth|token|shop|seek)(\.[a-z][a-z0-9-]*)+$/.test(id) && command === 'cina ' + id.replaceAll('.', ' '),
    id,
  );
  assert(!ids.has(id) && !tools.has(toolName(id)), id);
  ids.add(id);
  tools.add(toolName(id));
  assert(endpoints.includes(endpoint) && (credential === 'none' || slots[credential] === endpoint), id);
  for (const slot of [op.writesCredential, op.removesCredential])
    if (slot) assert.equal(slots[slot], endpoint);
  assert(['generated', 'manual'].includes(op.implementation) && typeof op.exportByDefault === 'boolean', id);
  assert(
    [
      'read',
      'probe',
      'observed-read',
      'private-read',
      'session',
      'proposal',
      'billable',
      'message',
      'realtime',
      'mutation',
    ].includes(effect),
    id,
  );
  assert(
    retry === 'never' ||
      (retry === 'bounded-read' &&
        ['read', 'private-read'].includes(effect) &&
        typeof op.source === 'string' &&
        op.source.startsWith('GET ')),
    id,
  );
  assert(!op.exportByDefault || (effect === 'read' && credential === 'none' && op.stage === 'M1'), id);
  if (effectful(effect))
    assert(op.confirmationRequired && op.featureGates?.length && credential !== 'none', id);
  assert(!op.featureGates || op.featureGates.every((g) => flags.includes(g)), id);
}
assert.equal(plans.filter((p) => p.exportByDefault).length, 6);
const docs = [
  '# CinaCLI 命令参考',
  '',
  '由 `pnpm generate` 生成。列出已接入的命令。使用 `cina schema <命令路径>` 查询详细契约。',
  '',
];
const errorSchema = z.toJSONSchema(
  z.strictObject({
    version: z.literal(1),
    ok: z.literal(false),
    command: z.string(),
    error: z.looseObject({ code: z.enum(Object.keys(exits)), message: z.string(), retryable: z.boolean() }),
  }),
);
for (const p of platforms) {
  const policies: Record<string, Policy> = {};
  const schemas: Record<string, unknown> = {};
  docs.push(
    '## ' + p,
    '',
    '| 命令及示例 | 功能 | 凭据 | 影响 | 启用条件 |',
    '| --- | --- | --- | --- | --- |',
  );
  for (const id of Object.keys(registry[p]).sort()) {
    const spec = registry[p][id],
      op = plans.find((x) => x.id === id);
    assert(op && spec && platformOf(id) === p, id);
    const {
      stage,
      command,
      credential,
      effect,
      permission,
      requiredScopes,
      featureGates,
      confirmationRequired,
      interactiveOnly,
    } = op;
    const {
      zh,
      en,
      example,
      positions = [],
      keywords,
      columns,
      ref,
      sensitive = [],
      preview = [],
      query = {},
    } = spec;
    assert(zh && en && example.startsWith(command) && ref && !ref.startsWith('/') && !ref.includes('..'), id);
    const manual = op.implementation === 'manual';
    assert(!!spec.manual === manual && !!spec.execute === manual && !!spec.project !== manual, id);
    const parameters = Object.keys(spec.input.shape);
    const summary = {
      exportByDefault: op.exportByDefault,
      id,
      command,
      stage,
      credential,
      effect,
      permission,
      requiredScopes,
      featureGates,
      confirmationRequired,
      interactiveOnly,
      zh,
      en,
      example,
      positions,
      columns,
      keywords,
      parameters,
    };
    const reserved = optionsFor(summary);
    for (const key of parameters) {
      assert(
        /^[a-z][a-z0-9-]*$/.test(key) &&
          !reserved.includes(key) &&
          !['constructor', 'prototype'].includes(key),
        id + ' ' + key,
      );
      if (/password|secret|cookie|query|keyword|phone|email|remark|^file$|prompt|^text$/.test(key))
        assert(sensitive.includes(key), id + ' ' + key);
    }
    for (const key of [...positions, ...sensitive, ...preview, ...Object.keys(query)])
      assert(parameters.includes(key), id + ' ' + key);
    assert(
      !sensitive.some((key) => preview.includes(key)) && new Set(positions).size === positions.length,
      id,
    );
    assert(!op.exportByDefault || sensitive.length === 0, id);
    if (spec.invoke) {
      assert(
        !manual &&
          op.endpoint === 'seek' &&
          op.credential === 'seek-mcp' &&
          /^MCP \/mcp [a-z_]+$/.test(String(op.source)),
        id,
      );
      assert.deepEqual(Object.keys(query).sort(), parameters.slice().sort(), id);
    } else if (!manual) {
      assert(
        typeof op.source === 'string' &&
          /^GET \/(?!\/)[\w\-./{}]+$/.test(op.source) &&
          !op.source.includes('..'),
        id,
      );
      const path = [...op.source.matchAll(/{(\w+)}/g)].map((m) =>
        m[1]!.replace(/[A-Z]/g, (ch) => '-' + ch.toLowerCase()),
      );
      assert.deepEqual(
        [...path, ...Object.keys(query), ...(spec.local ?? [])].sort(),
        parameters.slice().sort(),
        id,
      );
      assert(new Set(Object.values(query)).size === Object.keys(query).length, id);
    }
    const inputSchema = z.toJSONSchema(spec.input, { io: 'input' });
    assert(inputSchema.additionalProperties === false, id);
    const successSchema = z.toJSONSchema(
      z.strictObject({
        version: z.literal(1),
        ok: z.literal(true),
        command: z.literal(id),
        data: spec.output,
        meta: z.looseObject({ profile: z.string() }),
      }),
    );
    const dryRunSchema =
      effect === 'session'
        ? undefined
        : z.toJSONSchema(
            z.strictObject({
              version: z.literal(1),
              ok: z.literal(true),
              command: z.literal(id),
              meta: z.strictObject({ profile: z.string() }),
              data: z.strictObject({
                dryRun: z.literal(true),
                environment: profileSchema.shape.environment,
                origin: z.string(),
                source: z.union([z.string(), z.array(z.string())]),
                parameters:
                  preview.length === 0
                    ? z.strictObject({})
                    : z.partialRecord(z.enum(preview), z.union([z.string(), z.number(), z.boolean()])),
                summary: z.record(z.string(), z.number()).optional(),
                effect: z.literal(effect),
                credential: z.literal(credential),
                permission: z.string().optional(),
                requiredScopes: z.array(z.string()).optional(),
                blocked: z.array(z.enum(flags)),
                confirmationRequired: z.boolean(),
                impact: z.string().optional(),
                verifiedOnline: z.literal(false),
              }),
            }),
          );
    policies[id] = op;
    schemas[id] = {
      version: 1,
      ...op,
      zh,
      en,
      example,
      positions,
      columns,
      preview,
      sensitive,
      query,
      fixedQuery: spec.fixedQuery,
      timeoutMs: spec.timeoutMs ?? 15000,
      ref,
      commit: commits[p === 'seek' && op.stage !== 'M1' ? 'seekPilot' : p],
      dryRun: effect !== 'session',
      inputSchema,
      fileSchema: spec.fileSchema ? z.toJSONSchema(spec.fileSchema, { io: 'input' }) : undefined,
      successSchema,
      dryRunSchema,
      streamSchema: spec.streamSchema ? z.toJSONSchema(spec.streamSchema) : undefined,
    };
    catalog.push(summary);
    docs.push(
      '| `' +
        example.replaceAll('|', '\\|') +
        '` | ' +
        zh +
        ' | `' +
        credential +
        '` | `' +
        effect +
        '` | ' +
        [
          ...(featureGates ?? []),
          ...(requiredScopes ?? []),
          permission,
          confirmationRequired ? '确认' : null,
          interactiveOnly ? '交互' : null,
        ]
          .filter(Boolean)
          .join('、')
          .replace(/^$/, '—') +
        ' |',
    );
  }
  docs.push('');
  files.set(
    folder + '/' + p + '.ts',
    "import type {Policy} from '../contracts/types.js'\nexport const policies:Record<string,Policy> = " +
      json(policies),
  );
  files.set(folder + '/' + p + '.schema.json', json(schemas));
}
assert.equal(catalog.length, plans.length, '所有计划操作必须注册');
files.set(folder + '/commands.json', json({ version: pkg.version, commands: catalog }));
files.set(folder + '/error.schema.json', json(errorSchema));
files.set('docs/profile.schema.json', json(z.toJSONSchema(profileSchema, { io: 'input' })));
files.set('docs/commands.md', docs.join('\n'));
const temp = await mkdtemp('.cina-generate-');
try {
  const extras = (await readdir(folder, { recursive: true }).catch(() => [])).filter(
    (file) => !files.has(folder + '/' + file),
  );
  assert(!extras.length, 'Unexpected generated files: ' + extras.join(', '));
  for (const [file, content] of files) {
    const path = join(temp, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
    if (checking) assert((await readFile(file, 'utf8')) === content, 'Regenerate ' + file);
  }
  if (!checking) {
    await mkdir(folder, { recursive: true });
    for (const file of files.keys()) await rename(join(temp, file), file);
  }
  console.log('CinaCLI ' + catalog.length + '/' + plans.length + ' commands');
} finally {
  await rm(temp, { recursive: true, force: true });
}

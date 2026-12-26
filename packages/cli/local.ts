import type { Result, Runtime } from '../contracts/types.js';
import {
  changeConfig,
  checkName,
  parseProfile,
  readConfig,
  type Selection,
  selected,
} from '../core/config.js';
import {
  credentialStatus,
  fromEnvironment,
  importable,
  type Slot,
  slots,
  vault,
} from '../core/credentials.js';
import { asCliError, CliError, configError, invalid } from '../core/errors.js';
import { execute, isCI } from '../core/execute.js';
import { confirmAction, jsonInput, readInput } from '../core/io.js';
import { loadCommand, platform, schema, search, tools, version } from './directory.js';
import type { parse } from './parse.js';

type Parsed = Awaited<ReturnType<typeof parse>>;
async function doctor(c: Parsed, s: Selection, r: Runtime) {
  const filter = platform(c.values.platform as string | undefined);
  const probes = [
    'auth.discover',
    'auth.capabilities',
    'seek.status',
    'token.catalog.list',
    'shop.categories.list',
  ];
  const checks = [];
  for (const id of probes) {
    if (filter && !id.startsWith(filter + '.')) continue;
    const { op, spec } = await loadCommand(id);
    const configured = !!s.profile.endpoints[op.endpoint];
    if (!configured || !c.values.online) {
      checks.push({ id, configured });
      continue;
    }
    try {
      const result = await execute(op, spec, {}, s, c.options, r);
      checks.push({ id, configured, ok: true, details: id === 'seek.status' ? result.data : undefined });
    } catch (e) {
      const err = asCliError(e);
      if (err.code === 'INTERRUPTED' || err.code === 'CONFIG_INVALID') throw err;
      checks.push({ id, configured, ok: false, code: err.code });
    }
  }
  return {
    version,
    node: process.version,
    environment: s.profile.environment,
    credentials: await credentialStatus(s, r.store),
    checks,
  };
}
export async function runLocal(c: Parsed, r: Runtime): Promise<Result> {
  const { id, values: v, pos, options: o } = c;
  const item = pos[0] ?? '';
  switch (id) {
    case 'schema':
      return { data: await schema(pos.join('.')) };
    case 'tools':
      return { data: await tools(platform(v.platform as string | undefined), o.lang === 'en') };
    case 'cli.search':
      return { data: await search(item, platform(v.platform as string | undefined), o.lang === 'en') };
    case 'profile.list': {
      const store = await readConfig();
      return {
        data: Object.entries(store.profiles).map(([name, p]) => ({
          name,
          environment: p.environment,
          selected: store.selected === name,
        })),
      };
    }
    case 'profile.show':
      return { data: selected(await readConfig(), pos[0] ?? o.profile) };
    case 'profile.use': {
      await changeConfig((store) => {
        store.selected = selected(store, item).name;
      });
      return { data: { selected: item } };
    }
    case 'profile.add':
    case 'profile.update': {
      if (isCI()) configError('请在 CI 作业外预置受信任的配置');
      const name = checkName(item);
      if (typeof v.file !== 'string' || v.file === '-') invalid('请使用 --file 指定配置文件');
      const profile = parseProfile(jsonInput(await readInput(v.file, 65536)));
      const profiles = (await readConfig()).profiles;
      const previous = Object.hasOwn(profiles, name) ? profiles[name] : undefined;
      if (id === 'profile.add' && previous) throw new CliError('CONFLICT', '已有同名配置');
      if (id === 'profile.update' && !previous) throw new CliError('PROFILE_NOT_FOUND', '未找到原配置');
      const changes = Object.keys({ ...previous, ...profile }).filter(
        (key) =>
          JSON.stringify(previous?.[key as keyof typeof profile]) !==
          JSON.stringify(profile[key as keyof typeof profile]),
      );
      await confirmAction(
        '保存 ' + name + ' ' + JSON.stringify({ previous, profile, changes }),
        o.interactive,
        o.yes,
      );
      await changeConfig((store) => {
        if (JSON.stringify(previous) !== JSON.stringify(store.profiles[name]))
          throw new CliError('CONFLICT', '配置已变更，请重试');
        store.profiles[name] = profile;
      });
      return { data: { name, profile, changes } };
    }
  }
  const s = selected(await readConfig(), o.profile),
    meta = { profile: s.name };
  if (id === 'doctor') return { data: await doctor(c, s, r), meta };
  if (id === 'credentials.status') return { data: await credentialStatus(s, r.store), meta };
  if (!Object.hasOwn(slots, item)) invalid('未知凭据槽');
  const slot = item as Slot;
  const store = vault(s, slot, r.store);
  const environmentOverride = fromEnvironment(slot) !== undefined;
  if (id === 'credentials.set') {
    if (!importable.some((k) => k === slot) || !v.stdin)
      invalid('仅可通过 --stdin 导入 token-user、token-admin 或 shop-app');
    const token = (await readInput('-', 65538)).replace(/\r?\n$/, '');
    await store.lock(() => store.write({ token }));
    return { data: { slot, saved: true, environmentOverride }, meta };
  }
  if (id !== 'credentials.forget') invalid('未知操作');
  await confirmAction('从本机删除 ' + s.name + ' ' + slot, o.interactive, o.yes);
  return { data: { slot, localRemoved: await store.lock(store.forget), environmentOverride }, meta };
}

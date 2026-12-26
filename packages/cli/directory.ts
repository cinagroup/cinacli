import catalog from '../_generated/commands.json' with { type: 'json' };
import { optionsFor, type Platform, platformOf, platforms, toolName } from '../contracts/catalog.js';
import type { Summary } from '../contracts/types.js';
import { exits, invalid } from '../core/errors.js';
export const version = catalog.version;
export const commands = catalog.commands as Summary[];
export const local = {
  'cli.search': 'cli search <text> [--platform <platform>]',
  schema: 'schema <command...>',
  tools: 'tools [--platform <platform>]',
  completion: 'completion <bash|zsh|fish|powershell>',
  'profile.list': 'profile list',
  'profile.show': 'profile show [name]',
  'profile.use': 'profile use <name>',
  'profile.add': 'profile add <name> --file <path> [--yes]',
  'profile.update': 'profile update <name> --file <path> [--yes]',
  'credentials.status': 'credentials status',
  'credentials.set': 'credentials set <slot> --stdin',
  'credentials.forget': 'credentials forget <slot> [--yes]',
  doctor: 'doctor [--platform <platform>] [--online]',
};
export const paths = [...Object.keys(local), ...commands.map((c) => c.id)];
export function platform(value: string | undefined) {
  if (value === undefined) return undefined;
  return platforms.find((p) => p === value) ?? invalid('平台必须是 auth、seek、shop 或 token');
}
export async function loadCommand(id: string) {
  const p = platformOf(id);
  const [{ registry }, { policies }] = await Promise.all([
    import('../platforms/' + p + '/index.js'),
    import('../_generated/' + p + '.js'),
  ]);
  return {
    spec: registry[id] as import('../contracts/types.js').Spec,
    op: policies[id] as import('../contracts/types.js').Policy,
  };
}
type Schema = {
  inputSchema: {
    properties: Record<
      string,
      { type?: string; default?: unknown; enum?: string[]; minimum?: number; maximum?: number }
    >;
    required?: string[];
  };
};
async function schemas(p: Platform): Promise<Record<string, Schema>> {
  return (await import('../_generated/' + p + '.schema.json', { with: { type: 'json' } })).default;
}
export async function schema(id: string) {
  if (!commands.some((c) => c.id === id)) invalid('没有此命令，请查看 cina --help');
  const group = await schemas(platformOf(id));
  const errorSchema = (await import('../_generated/error.schema.json', { with: { type: 'json' } })).default;
  return { ...group[id]!, errorSchema };
}
export async function tools(p: Platform | undefined, en: boolean) {
  const results = [];
  for (const group of p ? [p] : platforms) {
    const list = await schemas(group);
    for (const c of commands.filter((c) => platformOf(c.id) === group && c.exportByDefault)) {
      results.push({
        name: toolName(c.id),
        description: en ? c.en : c.zh,
        inputSchema: list[c.id]?.inputSchema,
        annotations: { readOnlyHint: true },
      });
    }
  }
  return { tools: results };
}
export async function search(text: string, p: Platform | undefined, en: boolean) {
  if (!text.trim() || text.length > 256) invalid('请提供 1 到 256 字符的搜索词');
  const { default: MiniSearch } = await import('minisearch');
  function tokenize(s: string) {
    const words = s.toLowerCase().match(/[a-z0-9]+|\p{Script=Han}+/gu) ?? [];
    return words.flatMap((w) =>
      /^\p{Script=Han}/u.test(w)
        ? [w, ...w.split(''), ...Array.from({ length: w.length - 1 }, (_, i) => w.slice(i, i + 2))]
        : [w],
    );
  }
  const index = new MiniSearch({ fields: ['command', 'zh', 'en', 'keywords', 'parameters'], tokenize });
  const items = commands.filter((c) => !p || platformOf(c.id) === p);
  index.addAll(
    items.map((c) => ({ ...c, keywords: c.keywords?.join(' '), parameters: c.parameters.join(' ') })),
  );
  const scores = new Map(
    index.search(text, { prefix: true, boost: { keywords: 3, command: 4 } }).map((r) => [r.id, r.score]),
  );
  const exact = text
    .trim()
    .toLowerCase()
    .replace(/^cina /, '')
    .replaceAll(' ', '.');
  return items
    .filter((c) => scores.has(c.id))
    .sort(
      (a, b) =>
        Number(b.id === exact) - Number(a.id === exact) ||
        (scores.get(b.id) ?? 0) - (scores.get(a.id) ?? 0) ||
        a.id.localeCompare(b.id),
    )
    .slice(0, 5)
    .map((c) => ({
      command: c.command,
      summary: en ? c.en : c.zh,
      effect: c.effect,
      credential: c.credential,
      permission: c.permission,
      featureGates: c.featureGates,
      requiredScopes: c.requiredScopes,
    }));
}
export async function help(path: string, en: boolean) {
  const title =
    'CinaCLI ' +
    version +
    '   cina ' +
    (path ? path.replaceAll('.', ' ') : '<auth|seek|shop|token>') +
    ' [options]';
  const output = [title, ''];
  for (const [key, value] of Object.entries(local))
    if (!path || key === path || key.startsWith(path + '.')) output.push('  cina ' + value);
  const match = commands.find((c) => c.id === path);
  if (match) {
    const { inputSchema } = await schema(match.id);
    output.push(
      en ? match.en : match.zh,
      '',
      match.example,
      '',
      match.credential +
        ' · ' +
        match.effect +
        ' · ' +
        [match.permission, ...(match.featureGates ?? []), ...(match.requiredScopes ?? [])]
          .filter(Boolean)
          .join(', '),
    );
    for (const [key, prop] of Object.entries(inputSchema.properties)) {
      output.push(
        '  ' +
          (match.positions?.includes(key) ? '<' + key + '>' : '--' + key) +
          '  ' +
          (prop.type ?? 'value') +
          (inputSchema.required?.includes(key) ? ' *' : '') +
          (prop.default !== undefined ? ' = ' + prop.default : '') +
          (prop.enum ? ' ' + prop.enum.join('|') : ''),
      );
    }
    output.push(
      optionsFor(match)
        .map((x) => '--' + x)
        .join(' '),
    );
  } else {
    for (const c of commands.filter((c) => !path || c.id.startsWith(path + '.')))
      output.push(
        '  ' + c.command + '  ' + (en ? c.en : c.zh) + '  [' + c.credential + ', ' + c.effect + ']',
      );
    if (output.length === 2) invalid('没有此命令，请查看 cina --help');
  }
  output.push(
    '',
    '--profile <name>  --format json|table  --quiet  --no-input  --timeout-ms <ms>  --lang zh-CN|en  --help  --version',
    en ? 'Exit codes' : '退出码',
    Object.entries(exits)
      .map(([k, v]) => v + ' ' + k)
      .join('  '),
  );
  return output.join('\n');
}
export function completion(shell: string) {
  const words = [
    ...new Set([
      ...paths.flatMap((p) => p.split('.')),
      ...commands.flatMap((c) =>
        [...optionsFor(c), ...c.parameters.filter((k) => !c.positions?.includes(k))].map((x) => '--' + x),
      ),
    ]),
  ]
    .sort()
    .join(' ');
  switch (shell) {
    case 'bash':
      return "complete -W '" + words + "' cina cinacli";
    case 'zsh':
      return 'compdef \'_arguments "*:command:(' + words + ')"\' cina cinacli';
    case 'fish':
      return ['cina', 'cinacli'].map((b) => 'complete -c ' + b + " -f -a '" + words + "'").join('\n');
    case 'powershell':
      return (
        "Register-ArgumentCompleter -Native -CommandName cina,cinacli -ScriptBlock { param($wordToComplete) '" +
        words +
        "'.Split(' ') | Where-Object { $_ -like ($wordToComplete + '*') } }"
      );
    default:
      return invalid('不支持此 shell');
  }
}

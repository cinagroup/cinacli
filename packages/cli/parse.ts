import { globalOptions, optionsFor } from '../contracts/catalog.js';
import type { Args, Options } from '../contracts/types.js';
import { invalid } from '../core/errors.js';
import { commands, local, paths, schema } from './directory.js';

const boolean = new Set(['quiet', 'no-input', 'yes', 'help', 'version', 'dry-run', 'stdin', 'online']);
const flags: Record<string, string[]> = {
  'profile.add': ['file', 'yes'],
  'profile.update': ['file', 'yes'],
  'credentials.set': ['stdin'],
  'credentials.forget': ['yes'],
  'cli.search': ['platform'],
  tools: ['platform'],
  doctor: ['platform', 'online'],
};
const counts: Record<string, [number, number]> = {
  'profile.add': [1, 1],
  'profile.update': [1, 1],
  'profile.use': [1, 1],
  'profile.show': [0, 1],
  'credentials.set': [1, 1],
  'credentials.forget': [1, 1],
  'cli.search': [1, 1],
  schema: [1, 10],
  completion: [1, 1],
};
export async function parse(argv: string[], onPath: (id: string) => void) {
  const args = argv.map((a) => (a === '-h' ? '--help' : a === '-v' ? '--version' : a));
  const opts: string[] = [],
    words: string[] = [];
  while (args.length) {
    const key = args[0]?.split('=')[0] ?? '';
    if (key.startsWith('--')) {
      if (!globalOptions.includes(key.slice(2))) break;
      const token = args.shift()!;
      opts.push(token);
      if (!boolean.has(key.slice(2)) && !token.includes('='))
        opts.push(args.shift() ?? invalid('缺少选项值'));
    } else {
      const next = [...words, args[0]].join('.');
      if (!paths.some((p) => p === next || p.startsWith(next + '.'))) break;
      words.push(args.shift()!);
      if (paths.includes(next)) break;
    }
  }
  const id = words.join('.');
  if (id) onPath(id);
  const match = commands.find((c) => c.id === id);
  const input = match ? (await schema(id)).inputSchema : undefined;
  const allowed = new Set(match ? optionsFor(match) : [...globalOptions, ...(flags[id] ?? [])]);
  const bool = new Set(boolean);
  for (const [key, entry] of Object.entries(input?.properties ?? {})) {
    if (!match?.positions?.includes(key)) allowed.add(key);
    if (entry.type === 'boolean') bool.add(key);
  }
  const seen = new Set<string>();
  const tokens: string[] = [];
  for (let i = 0; i < args.length + opts.length; i++) {
    const next = (n: number) => (n < opts.length ? opts[n] : args[n - opts.length]);
    const token = next(i)!;
    if (!token.startsWith('-') || token === '-') {
      tokens.push(token);
      continue;
    }
    const key = token.split('=')[0]?.slice(2) ?? '';
    if (!token.startsWith('--') || !allowed.has(key) || seen.has(key))
      invalid('选项无效或重复，请查看命令帮助');
    seen.add(key);
    if (bool.has(key)) {
      if (token.includes('=')) invalid('开关选项不接受赋值');
      tokens.push(token);
      if (['false', 'true'].includes(next(i + 1) ?? '')) {
        if (boolean.has(key)) invalid('开关选项不接受赋值');
        tokens.push(next(++i)!);
      } else if (key === 'visible') invalid('请明确指定 --visible true 或 false');
    } else {
      const v = token.includes('=') ? token.slice(key.length + 3) : next(++i);
      if (!v || v.startsWith('--')) invalid('缺少选项值');
      tokens.push('--' + key + '=' + v);
    }
  }
  const { default: yargs } = await import('yargs/yargs');
  const parser = yargs(tokens)
    .exitProcess(false)
    .help(false)
    .version(false)
    .showHelpOnFail(false)
    .strictOptions()
    .parserConfiguration({
      'dot-notation': false,
      'camel-case-expansion': false,
      'parse-numbers': false,
      'parse-positional-numbers': false,
      'boolean-negation': false,
    })
    .fail(() => invalid('命令参数无效，请查看帮助'));
  for (const key of allowed) parser.option(key, { type: bool.has(key) ? 'boolean' : 'string' });
  const result = parser.parseSync();
  const pos = result._.map(String);
  function numeric(key: string): number {
    const s = String(result[key]);
    if (!/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(s) || !Number.isFinite(Number(s))) invalid('请提供有效数字');
    const constraints = input?.properties[key];
    if (
      Number(s) < (constraints?.minimum ?? -Infinity) ||
      Number(s) > (constraints?.maximum ?? Infinity) ||
      (constraints?.type === 'integer' && !Number.isSafeInteger(Number(s)))
    )
      invalid('数字超出允许范围');
    return Number(s);
  }
  const timeoutMs = seen.has('timeout-ms') ? numeric('timeout-ms') : undefined;
  if (timeoutMs !== undefined && (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300000))
    invalid('超时必须为 1 到 300000 毫秒');
  const lang = result.lang ?? 'zh-CN',
    format = result.format ?? 'json';
  if (lang !== 'zh-CN' && lang !== 'en') invalid('请使用 --lang zh-CN 或 en');
  if (format !== 'json' && format !== 'table') invalid('请使用 --format json 或 table');
  const options: Options = {
    lang,
    format,
    timeoutMs,
    profile: result.profile as string | undefined,
    yes: !!result.yes,
    quiet: !!result.quiet,
    dryRun: !!result['dry-run'],
    interactive: !!(
      (process.stdin.isTTY || id === 'shop.kefu.chat.send') &&
      process.stderr.isTTY &&
      !result['no-input'] &&
      (!process.env.CI || ['false', '0'].includes(process.env.CI))
    ),
  };
  const version = !!result.version;
  const help = !!result.help || !argv.length;
  const values: Args = {};
  if (!help && !version) {
    if (!match && !Object.hasOwn(local, id)) invalid('请指定完整命令，使用 cina --help 查看列表');
    if (!match && format !== 'json') invalid('本地命令仅支持 JSON');
    const positions = match?.positions ?? [];
    const [min, max] = counts[id] ?? [positions.length, positions.length];
    if (pos.length < min || pos.length > max) invalid('请检查位置参数数量');
    for (const [index, key] of positions.entries()) values[key] = pos[index];
    for (const key of seen) {
      if (globalOptions.includes(key) || key === 'yes' || key === 'dry-run') continue;
      values[key] = ['integer', 'number'].includes(input?.properties?.[key]?.type ?? '')
        ? numeric(key)
        : (result[key] as string | boolean);
    }
  } else if (pos.length) invalid('请检查命令路径');
  return { version, help, options, id, values, pos, match };
}

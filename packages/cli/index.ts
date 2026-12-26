import { asCliError, CliError } from '../core/errors.js';
import { printJson, safeText } from '../core/io.js';
import { completion, help, loadCommand, version } from './directory.js';
import { parse } from './parse.js';

let command = 'cina',
  streaming = false;
const controller = new AbortController();
process.once('SIGINT', () => controller.abort());
process.stdout.on('error', () => {
  controller.abort();
  process.exitCode = 1;
});
async function main() {
  const argv = process.argv.slice(2);
  if (argv.length === 1 && ['--version', '-v'].includes(argv[0]!)) return console.log(version);
  if (!argv.length || (argv.length === 1 && ['--help', '-h'].includes(argv[0]!)))
    return console.log(await help('', false));
  const c = await parse(argv, (id) => {
    command = id;
  });
  if (c.version) return console.log(version);
  if (c.help) return console.log(await help(c.id, c.options.lang === 'en'));
  if (c.id === 'completion') return console.log(completion(c.pos[0] ?? ''));
  const { createTransport } = await import('../core/http.js');
  const { systemStore } = await import('../core/credentials.js');
  const runtime = {
    signal: controller.signal,
    store: systemStore,
    transport: createTransport(),
    emit: (event: unknown) => {
      streaming = true;
      printJson(event, true);
    },
  };
  let result: import('../contracts/types.js').Result;
  if (c.match) {
    const { readConfig, selected } = await import('../core/config.js');
    const { execute } = await import('../core/execute.js');
    const { op, spec } = await loadCommand(c.id);
    const selection = selected(await readConfig(), c.options.profile);
    const res = await execute(op, spec, c.values, selection, c.options, runtime);
    result = { ...res, meta: { ...res.meta, profile: selection.name } };
  } else {
    const { runLocal } = await import('./local.js');
    result = await runLocal(c, runtime);
  }
  if (streaming) return;
  if (controller.signal.aborted) throw new CliError('INTERRUPTED', '操作已中断');
  if (c.options.format === 'table' && c.match?.columns) {
    const columns = c.match.columns;
    console.log(columns.join('\t'));
    for (const row of Array.isArray(result.data) ? result.data : [result.data])
      console.log(columns.map((k) => safeText(String(row[k] ?? ''))).join('\t'));
  } else printJson({ version: 1, ok: true, command, data: result.data, meta: result.meta ?? {} });
}
try {
  await main();
} catch (e) {
  const error = asCliError(e);
  process.exitCode = error.exitCode;
  if (!streaming)
    process.stderr.write(JSON.stringify({ version: 1, ok: false, command, error: error.payload() }) + '\n');
}

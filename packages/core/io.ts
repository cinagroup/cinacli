import { open } from 'node:fs/promises';
import { stripVTControlCharacters } from 'node:util';
import { CliError, invalid } from './errors.js';
export const safeText = (v: string) => stripVTControlCharacters(v).replace(/[\p{Cc}\p{Cf}]/gu, ' ');
export async function readInput(path: string, maxBytes: number): Promise<string> {
  if (path === '-' && process.stdin.isTTY) invalid('请通过管道或文件提供输入');
  const handle = path === '-' ? undefined : await open(path, 'r').catch(() => invalid('输入文件无法打开'));
  try {
    if (handle && !(await handle.stat()).isFile()) invalid('输入必须是普通文件');
    const stream = handle ? handle.createReadStream({ autoClose: false }) : process.stdin;
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of stream) {
      size += chunk.length;
      if (size > maxBytes) invalid('输入超出允许的大小');
      chunks.push(chunk);
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
  } catch (e) {
    if (e instanceof CliError) throw e;
    return invalid('无法读取 UTF-8 输入');
  } finally {
    await handle?.close();
  }
}
export function jsonInput(text: string): unknown {
  try {
    const parsed = JSON.parse(text);
    // JSON.parse has already validated the grammar. Compare decoded names per object.
    const keys: Set<string>[] = [];
    for (const match of text.matchAll(/"(?:\\.|[^"\\])*"\s*:?|[{}]/g)) {
      const token = match[0];
      if (token === '{') keys.push(new Set());
      else if (token === '}') keys.pop();
      else if (token.endsWith(':')) {
        const key: string = JSON.parse(token.slice(0, -1));
        const seen = keys.at(-1);
        if (!seen || seen.has(key)) invalid('JSON 字段重复');
        seen.add(key);
      }
    }
    return parsed;
  } catch {
    return invalid('输入必须是有效 JSON 且字段名不能重复');
  }
}
export function printJson(data: unknown, compact = false) {
  process.stdout.write(JSON.stringify(data, null, process.stdout.isTTY && !compact ? 2 : 0) + '\n');
}
export async function confirmAction(prompt: string, interactive: boolean, yes = false, exact?: string) {
  if (!exact && yes) return;
  if (!interactive) throw new CliError('CONFIRMATION_REQUIRED', '此操作需要明确确认');
  const { input, confirm } = await import('@inquirer/prompts');
  let terminal: import('node:tty').ReadStream | undefined;
  if (!process.stdin.isTTY) {
    try {
      const { openSync } = await import('node:fs');
      const { ReadStream } = await import('node:tty');
      terminal = new ReadStream(openSync(process.platform === 'win32' ? 'CONIN$' : '/dev/tty', 'r'));
    } catch {
      throw new CliError('CONFIRMATION_REQUIRED', '当前进程没有可用于确认的本地终端');
    }
  }
  try {
    const opts = { output: process.stderr, input: terminal ?? process.stdin };
    const message = safeText(prompt);
    const ok = exact
      ? (await input({ message: message + ' 输入目标标识以确认' }, opts)) === exact
      : await confirm({ message, default: false }, opts);
    if (!ok) throw new CliError('CONFIRMATION_REQUIRED', '操作已取消');
  } finally {
    terminal?.destroy();
  }
}

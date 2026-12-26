import { z } from 'zod';
import { checked, count } from '../../contracts/common.js';
import type { Context, Spec } from '../../contracts/types.js';
import { CliError, invalid } from '../../core/errors.js';
import { bearer, buildUrl } from '../../core/execute.js';
import { unknownOutcome } from '../../core/http.js';
import { readInput } from '../../core/io.js';
import { groups, tokenResponse, userModels } from './account.js';

const usage = z.object({ prompt_tokens: count, completion_tokens: count, total_tokens: count }).nullish();
const normal = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string() }) })).length(1),
  usage,
});
const chunk = z.object({
  choices: z
    .array(z.object({ index: z.literal(0).optional(), delta: z.object({ content: z.string().nullish() }) }))
    .max(1),
  usage,
});
const model = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:~/-]*$/);
const result = z.object({ model, text: z.string().nullable(), usage });
const idleMs = 30000;
function partial() {
  return new CliError('PARTIAL_RESULT', '推理流中断，请核对用量，勿直接重试', { outcomeUnknown: true });
}
async function streamChat(
  c: Context,
  body: ReadableStream<Uint8Array>,
  first: NodeJS.Timeout,
  abort: AbortController,
) {
  const { createParser } = await import('eventsource-parser');
  const reader = body.getReader();
  let bytes = 0,
    seq = 0,
    finished = false;
  let usageData: z.infer<typeof usage> = null;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  function emit(type: string, fields: Record<string, unknown>) {
    c.emit({ version: 1, command: c.op.id, type, seq: ++seq, ...fields });
  }
  const parser = createParser({
    maxBufferSize: 1024 * 1024,
    onError: (e) => {
      if (e.type === 'max-buffer-size-exceeded') throw partial();
    },
    onEvent: ({ event, data }) => {
      if (finished) return;
      if (event === 'error') throw partial();
      if (data.trim() === '[DONE]') {
        finished = true;
        return;
      }
      const parsed = chunk.safeParse(JSON.parse(data));
      if (!parsed.success) throw partial();
      if (parsed.data.usage) usageData = parsed.data.usage;
      const text = parsed.data.choices[0]?.delta.content;
      if (text) emit('delta', { text });
    },
  });
  emit('start', { model: c.args.model });
  let timer = first;
  try {
    while (!finished) {
      const { value, done } = await reader.read();
      if (done) throw partial();
      clearTimeout(timer);
      timer = setTimeout(() => abort.abort(new DOMException('Timeout', 'TimeoutError')), idleMs);
      bytes += value.byteLength;
      if (bytes > 8 * 1024 * 1024) throw partial();
      parser.feed(decoder.decode(value, { stream: true }));
    }
    emit('done', { usage: usageData });
    return usageData;
  } catch {
    const error =
      c.signal.aborted && c.signal.reason?.name !== 'TimeoutError'
        ? new CliError('INTERRUPTED', '推理已中断', { outcomeUnknown: true })
        : partial();
    emit('error', { error: error.payload() });
    throw error;
  } finally {
    clearTimeout(timer);
    await reader.cancel().catch(() => {});
  }
}
async function infer(c: Context) {
  const headers = await bearer(c, 'token-user');
  const url = buildUrl(c.origin, '/v1/models', c.args, { 'route-groups': 'route_groups' });
  const list = await c.transport.request({ url, headers, method: 'GET' }, c.signal);
  const models = checked(userModels, tokenResponse(list, c)).data;
  const entry = models.find((item) => item.id === c.args.model);
  if (!entry || !entry.model_info.inbound.some((x) => x.protocol === 'openai' && x.operation === 'chat'))
    throw new CliError(
      'CAPABILITY_UNAVAILABLE',
      '当前分组中找不到具备聊天入口的指定模型，请检查模型 ID 和分组',
    );
  const max = c.args['max-tokens'];
  if (entry.model_info.max_tokens && Number(max) > entry.model_info.max_tokens)
    invalid('输出上限超过模型允许的最大值');
  const stream = c.args.stream === true;
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(new DOMException('Timeout', 'TimeoutError')), idleMs);
  const signal = AbortSignal.any([abort.signal, c.signal]);
  let completed = false;
  let used: z.infer<typeof usage> = null;
  try {
    const r = await c.transport.request(
      {
        url: new URL('/v1/chat/completions', c.origin),
        method: 'POST',
        headers: {
          ...headers,
          'Content-Type': 'application/json',
          Accept: stream ? 'text/event-stream' : 'application/json',
        },
        body: JSON.stringify({
          model: c.args.model,
          messages: [{ role: 'user', content: c.args.input }],
          max_tokens: max,
          stream,
        }),
        effectful: true,
        onStream: stream
          ? async (body) => {
              used = await streamChat(c, body, timeout, abort);
              completed = true;
            }
          : undefined,
      },
      signal,
    );
    if (completed) return { data: { model: c.args.model, text: null, usage: used } };
    const body = tokenResponse(r, c);
    const output = normal.safeParse(body);
    if (!output.success || stream) throw unknownOutcome();
    return {
      data: {
        model: c.args.model,
        text: output.data.choices[0]!.message.content,
        usage: output.data.usage ?? null,
      },
    };
  } finally {
    clearTimeout(timeout);
  }
}
const streamFields = { version: z.literal(1), command: z.literal('token.chat'), seq: z.int().positive() };
export const chat: Spec = {
  streamSchema: z.discriminatedUnion('type', [
    z.strictObject({ ...streamFields, type: z.literal('start'), model }),
    z.strictObject({ ...streamFields, type: z.literal('delta'), text: z.string() }),
    z.strictObject({ ...streamFields, type: z.literal('done'), usage }),
    z.strictObject({
      ...streamFields,
      type: z.literal('error'),
      error: z.looseObject({ code: z.string(), message: z.string(), retryable: z.boolean() }),
    }),
  ]),
  zh: '发送一条可能计费的模型推理请求',
  en: 'Send one potentially billable chat request',
  example: 'cina token chat --model example/chat --input - --max-tokens 128 --profile sandbox --dry-run',
  keywords: ['推理', '对话', '聊天', '计费'],
  ref: 'packages/proxy/src/routes/v1/chat.ts',
  manual: true,
  timeoutMs: 120000,
  input: z.strictObject({
    model,
    input: z.string().min(1),
    'max-tokens': z.int().min(1).max(1048576),
    stream: z.boolean().default(false),
    'route-groups': groups.optional(),
  }),
  output: result,
  sensitive: ['input'],
  preview: ['model', 'max-tokens', 'stream', 'route-groups'],
  prepare: async (c) => {
    const prompt = await readInput(String(c.args.input), 256 * 1024);
    if (!prompt.trim()) invalid('推理内容为空');
    c.args.input = prompt;
  },
  execute: infer,
};

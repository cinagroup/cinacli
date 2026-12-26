import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { loadCommand } from '../../packages/cli/directory.js';
import { execute } from '../../packages/core/execute.js';
import { createTransport } from '../../packages/core/http.js';
import { mockStore, profile } from '../helpers.js';

const usage = { prompt_tokens: 2, completion_tokens: 1, total_tokens: 3 };
const model = {
  id: 'demo',
  object: 'model',
  model_info: {
    display_name: 'Demo',
    vendor: 'example',
    route_groups: ['default'],
    max_tokens: 100,
    context_window: 2000,
    inbound: [{ protocol: 'openai', operation: 'chat' }],
  },
};
const marker = 'private user prompt';
let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'cina-chat-'));
  await writeFile(join(dir, 'input'), marker);
  vi.stubEnv('CINA_TOKEN_USER_KEY', 'synthetic');
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});
function chat(reply: () => Response, stream = true, available = true) {
  const send = vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
    if (String(url).endsWith('/v1/models'))
      return Response.json({ object: 'list', data: available ? [model] : [] });
    expect(JSON.parse(String(options?.body))).toEqual({
      model: 'demo',
      stream,
      messages: [{ role: 'user', content: marker }],
      max_tokens: 10,
    });
    return reply();
  });
  const emit = vi.fn();
  const runtime = {
    transport: createTransport(send),
    signal: new AbortController().signal,
    store: mockStore(),
    emit,
  };
  const run = async (dryRun = false, yes = true) => {
    const { op, spec } = await loadCommand('token.chat');
    return execute(
      op,
      spec,
      { stream, input: join(dir, 'input'), model: 'demo', 'max-tokens': 10 },
      { profile: { ...profile, features: { tokenInference: true } }, name: 'demo' },
      { profile: 'demo', lang: 'zh-CN', format: 'json', interactive: false, dryRun, yes },
      runtime,
    );
  };
  return { run, emit, send };
}
function sse(end: string) {
  const payload =
    ': ok\r\n\r\ndata: {"choices":\r\ndata: [{"index":0,"delta":{"content":"中文"}}]}\r\n\r\ndata: ' +
    JSON.stringify({ choices: [], usage }) +
    '\n\n' +
    end;
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const byte of new TextEncoder().encode(payload)) controller.enqueue(Uint8Array.of(byte));
        controller.close();
      },
    }),
    { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } },
  );
}
it('one model preflight, one charge, no prompt in preview or result', async () => {
  const { run, send } = chat(
    () => Response.json({ choices: [{ message: { content: 'answer' } }], usage }),
    false,
  );
  expect(JSON.stringify(await run(true))).not.toContain(marker);
  await expect(run(false, false)).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED' });
  expect(send).not.toHaveBeenCalled();
  expect(await run()).toEqual({ data: { model: 'demo', text: 'answer', usage } });
  expect(send).toHaveBeenCalledTimes(2);
});
it('does not substitute a different model', async () => {
  const { run, send } = chat(() => Response.json({}), false, false);
  await expect(run()).rejects.toMatchObject({ code: 'CAPABILITY_UNAVAILABLE' });
  expect(send).toHaveBeenCalledOnce();
});
it('streams split UTF-8, multiline and exactly one terminal event', async () => {
  const { run, emit, send } = chat(() => sse('data: [DONE]\n\ndata: [DONE]\n\n'));
  await run();
  expect(emit.mock.calls.map(([e]) => e)).toMatchObject([
    { seq: 1, type: 'start' },
    { seq: 2, type: 'delta', text: '中文' },
    { seq: 3, type: 'done', usage },
  ]);
  expect(send).toHaveBeenCalledTimes(2);
});
it.each(['', 'data: bad\n\n', 'event: error\ndata: hidden\n\n'])(
  'does not invent a done event after interruption %s',
  async (end) => {
    const { run, emit, send } = chat(() => sse(end));
    await expect(run()).rejects.toMatchObject({ code: 'PARTIAL_RESULT' });
    expect(emit.mock.calls.map(([e]) => e.type)).toEqual(['start', 'delta', 'error']);
    expect(send).toHaveBeenCalledTimes(2);
  },
);
it('never replays an ambiguous billable request', async () => {
  const { run, send } = chat(() => {
    throw new Error(marker);
  }, false);
  await expect(run()).rejects.toMatchObject({ code: 'OUTCOME_UNKNOWN' });
  expect(send).toHaveBeenCalledTimes(2);
});

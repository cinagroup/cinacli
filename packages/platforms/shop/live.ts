import { z } from 'zod';
import { count, id, wireId } from '../../contracts/common.js';
import type { Context, Registry, Result } from '../../contracts/types.js';
import { CliError, invalid, mismatch } from '../../core/errors.js';
import { bearer } from '../../core/execute.js';
import { aborted, httpError, unknownOutcome } from '../../core/http.js';
import { readInput } from '../../core/io.js';
import { tourist } from './kefu.js';
import { bit } from './reads.js';

const ref = 'workers-ts/src/do/ChatRoomDO.ts';
const fields = { uid: id, 'peer-type': z.enum(['member', 'tourist']) };
const preview = ['uid', 'peer-type'];
const chat = z.object({
  id: wireId,
  uid: wireId,
  to_uid: wireId,
  msn_type: count,
  msn: z.string(),
  is_tourist: bit,
  sender_role: z.int(),
  add_time: count,
});
const receipt = chat
  .omit({ msn: true })
  .extend({ saved: z.literal(true), delivery: z.literal('unconfirmed') });
const event = z.object({ type: z.string().optional(), status: z.int().optional(), data: z.unknown() });
const transfer = z.object({ uid: wireId, is_tourist: bit });
const lost = () => new CliError('PARTIAL_RESULT', '会话已断开，请重新核对权限并用 chat history 补查消息');
async function connect(c: Context, send: boolean): Promise<Result> {
  const { default: WebSocket } = await import('ws');
  const headers = await bearer(c, 'shop-kefu');
  const from = c.identity?.tenant;
  if (!from) mismatch();
  const peer = String(c.args.uid),
    kind = tourist(c.args);
  const url = new URL('/kefuapi/ws', c.origin);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  if (url.protocol !== 'wss:' && c.profile.environment !== 'test') mismatch();
  url.search = new URLSearchParams({ to_uid: peer, is_tourist: String(kind) }).toString();
  if (c.signal.aborted) throw aborted(c.signal);
  return new Promise<Result>((resolve, reject) => {
    let ready = false,
      sent = false,
      done = false,
      seq = 0;
    const socket = new WebSocket(url, 'cinashop', {
      headers,
      maxPayload: 128 * 1024,
      perMessageDeflate: false,
      followRedirects: false,
      handshakeTimeout: 10000,
    });
    const emit = (type: string, data: unknown) =>
      c.emit({
        version: 1,
        command: c.op.id,
        type,
        seq: ++seq,
        uid: peer,
        peerType: c.args['peer-type'],
        data,
      });
    const ping = setInterval(() => {
      if (ready && socket.readyState === WebSocket.OPEN)
        socket.send(JSON.stringify({ type: 'ping', data: {} }));
    }, 25000);
    function finish(e?: CliError, data?: unknown) {
      if (done) return;
      done = true;
      clearInterval(ping);
      c.signal.removeEventListener('abort', stop);
      socket.terminate();
      if (e) {
        if (!send && ready) emit('error', e.payload());
        reject(e);
      } else {
        if (!send) emit('closed', data);
        resolve({ data });
      }
    }
    const stop = () => finish(aborted(c.signal, sent));
    const failure = () =>
      finish(sent ? unknownOutcome() : ready ? lost() : new CliError('NETWORK', '客服连接未能建立'));
    c.signal.addEventListener('abort', stop, { once: true });
    socket.on('error', failure);
    socket.on('close', (code) => {
      if (!sent && code === 4001) return finish(new CliError('AUTH_EXPIRED', '客服会话已被撤销'));
      failure();
    });
    socket.on('unexpected-response', (_, response) => {
      response.destroy();
      finish(httpError(response.statusCode ?? 500, new Headers()));
    });
    socket.on('message', (raw, binary) => {
      if (done) return;
      try {
        if (binary) mismatch();
        const e = event.parse(JSON.parse(raw.toString()));
        if (e.type === 'ping') return;
        if (e.type === 'err_tip')
          return finish(sent ? unknownOutcome() : new CliError('BUSINESS_REJECTED', '客服服务拒绝了操作'));
        if (!ready) {
          if (e.status !== 200 || e.data !== null) mismatch();
          ready = true;
          if (send) {
            sent = true;
            socket.send(
              JSON.stringify({
                type: 'chat',
                data: { to_uid: Number(peer), msn: c.args.input, msn_type: 1 },
              }),
            );
          } else emit('connected', { continuity: 'unverified' });
          return;
        }
        if (e.type === 'transfer_out') {
          const t = transfer.parse(e.data);
          if (t.uid === peer && t.is_tourist === kind)
            return sent ? finish(unknownOutcome()) : finish(undefined, { reason: 'transferred' });
          return;
        }
        if (send && e.type === 'chat') {
          const record = chat.parse(e.data);
          if (
            record.uid !== from ||
            record.to_uid !== peer ||
            record.sender_role !== 2 ||
            record.is_tourist !== kind ||
            record.msn_type !== 1 ||
            record.msn !== c.args.input
          )
            return finish(unknownOutcome());
          finish(undefined, receipt.parse({ ...record, saved: true, delivery: 'unconfirmed' }));
        }
        if (!send && e.type === 'reply') {
          const { msn, ...record } = chat.parse(e.data);
          if (
            record.uid !== peer ||
            record.to_uid !== from ||
            record.is_tourist !== kind ||
            record.sender_role !== (kind ? 3 : 1)
          )
            return;
          emit('message', record.msn_type === 1 && c.args['include-text'] ? { ...record, msn } : record);
        }
      } catch {
        finish(sent ? unknownOutcome() : new CliError('CONTRACT_MISMATCH', '客服事件格式无效'));
      }
    });
  });
}
const streamFields = {
  version: z.literal(1),
  command: z.literal('shop.kefu.chat.watch'),
  seq: z.int().positive(),
  uid: id,
  peerType: fields['peer-type'],
};
export const live: Registry = {
  'shop.kefu.chat.watch': {
    zh: '进入客服实时会话，可能影响在线与已读状态',
    en: 'Watch a conversation, may affect presence and read state',
    example: 'cina shop kefu chat watch --uid 12 --peer-type member --profile sandbox --dry-run',
    ref,
    manual: true,
    timeoutMs: 300000,
    streamSchema: z.discriminatedUnion('type', [
      z.strictObject({
        ...streamFields,
        type: z.literal('connected'),
        data: z.strictObject({ continuity: z.literal('unverified') }),
      }),
      z.strictObject({ ...streamFields, type: z.literal('message'), data: chat.partial({ msn: true }) }),
      z.strictObject({
        ...streamFields,
        type: z.literal('closed'),
        data: z.strictObject({ reason: z.literal('transferred') }),
      }),
      z.strictObject({
        ...streamFields,
        type: z.literal('error'),
        data: z.looseObject({ code: z.string(), message: z.string(), retryable: z.boolean() }),
      }),
    ]),
    preview,
    input: z.strictObject({ ...fields, 'include-text': z.boolean().default(false) }),
    output: z.object({ reason: z.literal('transferred') }),
    execute: (c) => connect(c, false),
  },
  'shop.kefu.chat.send': {
    zh: '向指定会话发送一条纯文本消息',
    en: 'Send a single text message to one conversation',
    example: 'cina shop kefu chat send --uid 12 --peer-type member --input - --profile sandbox --dry-run',
    ref,
    manual: true,
    preview,
    sensitive: ['input'],
    input: z.strictObject({ ...fields, input: z.literal('-') }),
    output: receipt,
    prepare: async (c) => {
      const value = (c.readStdin ? await c.readStdin() : await readInput('-', 8192)).trim();
      if (!value || value.length > 2000 || /[\p{Cc}\p{Cf}]|<[^>]*>/u.test(value))
        invalid('消息必须为 1 至 2000 个字符的单行纯文本');
      c.args.input = value;
      c.summary = { characters: [...value].length };
    },
    execute: (c) => connect(c, true),
  },
};

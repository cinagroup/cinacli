import { z } from 'zod';
import { id, wireId } from '../../contracts/common.js';
import type { Context, Registry, Spec } from '../../contracts/types.js';
import { CliError, invalid, mismatch } from '../../core/errors.js';
import { bearer, buildUrl } from '../../core/execute.js';
import { checkHttp, unknownOutcome } from '../../core/http.js';
import { readInput } from '../../core/io.js';
import { tourist } from './kefu.js';
import { bit } from './reads.js';
import { unwrap } from './response.js';

const route = (role: string) => 'workers-ts/src/routes/' + (role === 'partner' ? 'out' : role) + 'api.ts';
const uuid = '8f707b9a-ac73-484d-91ea-913eead29b90';
const uuid4 = z.uuidv4();
export async function requestWrite(c: Context, body?: unknown, headers: Record<string, string> = {}) {
  const { credential, source } = c.op;
  if (credential === 'none' || typeof source !== 'string') mismatch();
  const [method, path] = source.split(' ');
  if (method !== 'POST' && method !== 'PUT') mismatch();
  const url = buildUrl(c.origin, path!, { ...c.args, is_show: c.args.visible ? 1 : 0 });
  const auth = await bearer(c, credential);
  if (c.op.id === 'shop.kefu.sessions.transfer' && c.identity?.tenant === c.args['to-agent-uid'])
    invalid('不能转接给当前客服');
  const response = await c.transport.request(
    {
      method,
      url,
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: { ...auth, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      effectful: true,
    },
    c.signal,
  );
  try {
    return unwrap(checkHttp(response), credential === 'shop-out');
  } catch (e) {
    if (e instanceof CliError && e.code === 'CONTRACT_MISMATCH') throw unknownOutcome();
    throw e;
  }
}
function visibility(role: 'admin' | 'supplier' | 'partner'): Spec {
  const partner = role === 'partner';
  const fields = { id, visible: z.boolean(), 'confirm-product': id.optional() };
  const output = z.object({ id: wireId, is_show: bit, idempotent: z.boolean().optional() });
  return {
    manual: true,
    ref: route(role),
    zh: '变更单件商品上下架状态，可能影响购物车',
    en: 'Set visibility for one product, may affect carts',
    example:
      'cina shop ' +
      role +
      ' products set-visibility 12 --visible false' +
      (partner ? ' --request-id ' + uuid : '') +
      ' --profile sandbox --dry-run',
    input: partner ? z.strictObject({ ...fields, 'request-id': uuid4 }) : z.strictObject(fields),
    positions: ['id'],
    output,
    preview: partner ? ['id', 'visible', 'request-id'] : ['id', 'visible'],
    prepare: async (c) => {
      if (c.args['confirm-product'] !== undefined && c.args['confirm-product'] !== c.args.id)
        invalid('确认的商品 ID 不匹配');
    },
    execute: async (c) => {
      const is_show = c.args.visible ? 1 : 0;
      const r = await requestWrite(
        c,
        role === 'admin' ? { is_show } : undefined,
        partner ? { 'Idempotency-Key': String(c.args['request-id']) } : {},
      );
      if (!partner) {
        if (r !== null) throw unknownOutcome();
        return { data: { id: c.args.id, is_show } };
      }
      const result = output.required().safeParse(r);
      if (!result.success || result.data.id !== c.args.id || result.data.is_show !== is_show)
        throw unknownOutcome();
      return { data: result.data };
    },
  };
}
function remark(role: 'admin' | 'supplier'): Spec {
  return {
    manual: true,
    ref: route(role),
    zh: '按内部订单 ID 保存备注，正文从文件或管道输入',
    en: 'Save a remark by internal order ID from a file or stdin',
    example: 'cina shop ' + role + ' orders remark 12 --input - --profile sandbox --dry-run',
    input: z.strictObject({ id, input: z.string().min(1) }),
    positions: ['id'],
    preview: ['id'],
    sensitive: ['input'],
    output: z.object({ id: wireId, saved: z.literal(true) }),
    prepare: async (c) => {
      const value = (await readInput(String(c.args.input), 8192)).trim();
      if (
        !value ||
        value.includes('\0') ||
        (value === '0' && role === 'admin') ||
        (role === 'admin' ? [...value].length : value.length) > 512
      )
        invalid('订单备注为空、格式无效或超过 512 字符');
      c.args.input = value;
    },
    execute: async (c) => {
      if ((await requestWrite(c, { remark: c.args.input })) !== null) throw unknownOutcome();
      return { data: { id: c.args.id, saved: true } };
    },
  };
}
const transfer = z.object({
  uid: wireId,
  from_uid: wireId,
  to_uid: wireId,
  is_tourist: bit,
  request_key: z.uuid(),
  idempotent: z.boolean(),
});
const mark = z.object({ id: wireId, look: z.literal(1) });
export const writes: Registry = {
  'shop.partner.products.set-visibility': visibility('partner'),
  'shop.supplier.products.set-visibility': visibility('supplier'),
  'shop.admin.products.set-visibility': visibility('admin'),
  'shop.admin.orders.remark': remark('admin'),
  'shop.supplier.orders.remark': remark('supplier'),
  'shop.kefu.notifications.mark-read': {
    manual: true,
    zh: '标记当前客服的一条通知为已读',
    en: 'Mark one agent notification read',
    ref: route('kefu'),
    example: 'cina shop kefu notifications mark-read 12 --profile sandbox --dry-run',
    input: z.strictObject({ id }),
    positions: ['id'],
    preview: ['id'],
    output: mark,
    execute: async (c) => {
      const r = mark.safeParse(await requestWrite(c));
      if (!r.success || r.data.id !== c.args.id) throw unknownOutcome();
      return { data: r.data };
    },
  },
  'shop.kefu.sessions.transfer': {
    manual: true,
    zh: '按访客类型将指定会话转给另一名客服',
    en: 'Transfer one conversation to another support agent by linked UID',
    ref: route('kefu'),
    example:
      'cina shop kefu sessions transfer --uid 42 --peer-type member --to-agent-uid 7 --request-id ' +
      uuid +
      ' --profile sandbox --dry-run',
    input: z.strictObject({
      uid: id,
      'peer-type': z.enum(['member', 'tourist']),
      'to-agent-uid': id,
      'request-id': z.uuid(),
    }),
    preview: ['uid', 'peer-type', 'to-agent-uid', 'request-id'],
    output: transfer,
    execute: async (c) => {
      const is_tourist = tourist(c.args);
      const request_key = String(c.args['request-id']).toLowerCase();
      const raw = await requestWrite(c, {
        uid: Number(c.args.uid),
        is_tourist,
        kefuToUid: Number(c.args['to-agent-uid']),
        request_key,
      });
      const parsed = transfer.safeParse(raw);
      if (!parsed.success) throw unknownOutcome();
      const data = parsed.data;
      if (
        data.uid !== c.args.uid ||
        data.to_uid !== c.args['to-agent-uid'] ||
        data.from_uid !== c.identity?.tenant ||
        data.is_tourist !== is_tourist ||
        data.request_key !== request_key
      )
        throw unknownOutcome();
      return { data, meta: { refreshSessions: true } };
    },
  },
};

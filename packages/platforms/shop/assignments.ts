import { z } from 'zod';
import { checked, count, id, wireId } from '../../contracts/common.js';
import type { Context, Registry, Spec } from '../../contracts/types.js';
import { invalid, mismatch } from '../../core/errors.js';
import { bearer, buildUrl } from '../../core/execute.js';
import { checkHttp, unknownOutcome } from '../../core/http.js';
import { jsonInput, readInput } from '../../core/io.js';
import { unwrap } from './response.js';
import { requestWrite } from './writes.js';

const opId = z.uuidv4().regex(/^[a-f0-9-]+$/);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const num = z.int().positive().max(2147483647);
const kind = z.enum(['grant', 'revoke']);
const ordinal = num.max(64);
const format = z.literal(1);
const zero = z.literal(0);
const version = z.literal('merchant-assigned-whole-express-v1');
const evidence = { order_revision: hash, source_hash: hash };
const grant = z.object({ ...evidence, operation_id: opId, ordinal, payload_hash: hash });
const source = z.object({
  cart_rows: z.array(z.object({ row_id: wireId, product_id: wireId, quantity: num })).min(1),
});
const head = z.strictObject({ ordinal: count.max(64), operation_id: opId.nullable() });
const locked = z.literal('requires_locked_commit');
const reviewFirst = z.literal('requires_review');
const ids = { order_id: wireId, target_store_id: wireId, financial_store_id: zero };
const common = { ...ids, root_order_id: wireId, format_version: format, created_at: z.int().positive() };
const adminReceipt = grant.extend({ ...common, kind, actor_id: wireId, previous_ref: opId.nullable() });
const managerReceipt = z.object({
  ...common,
  actor_uid: wireId,
  request_key: opId,
  kind: z.literal('assigned_whole_express'),
  outcome: z.literal('delivery-recorded'),
  request_hash: hash,
  scope_key: hash,
  supplier_id: zero,
  assignment_operation_id: opId,
  assignment_ordinal: ordinal,
  assignment_payload_hash: hash,
  assignment_source_hash: hash,
  expected_order_revision: hash,
  post_order_revision: hash,
});
const adminReview = z.object({
  format_version: format,
  order_id: wireId,
  financial_store_id: zero,
  current_head: adminReceipt.nullable(),
  expected_head: head,
  grant: z.object({ ...evidence, order_no: z.string(), source }).nullable(),
  revoke: z.object({ ...evidence, target_store_id: wireId }).nullable(),
  admission: locked,
  can_append: z.boolean(),
});
const managerReview = z.object({
  version,
  order_id: wireId,
  order_no: z.string(),
  store_id: wireId,
  fulfillment_store_id: wireId,
  financial_store_id: zero,
  scope_key: hash,
  order_revision: hash,
  grant,
  source,
  carriers: z.array(z.object({ name: z.string(), code: z.string() })).max(200),
  admission: locked,
});
const stores = z.object({
  list: z.array(z.object({ id: wireId, name: z.string() })).max(50),
  next_after: wireId.nullable(),
});
const inbox = z.object({
  version: z.literal('merchant-assigned-whole-express-inbox-v1'),
  actor_uid: wireId,
  store_id: wireId,
  scope_key: hash,
  list: z
    .array(
      z.object({
        order_id: wireId,
        order_no: z.string(),
        total_num: count,
        financial_store_id: zero,
        grant,
        admission: reviewFirst,
      }),
    )
    .max(10),
  next_after: wireId.nullable(),
  admission: reviewFirst,
});
const adminInput = z.strictObject({
  format_version: format,
  operation_id: opId,
  kind,
  order_id: num,
  target_store_id: num,
  expected_head: head.extend({ ordinal: count.max(63) }),
  expected_order_revision: hash,
  expected_source_hash: hash,
});
const label = (limit: number) =>
  z
    .string()
    .min(1)
    .regex(/^[^\p{Cc}]+$/u)
    .refine((s) => s.trim() === s && [...s].length <= limit);
const managerInput = z.strictObject({
  version,
  order_id: num,
  store_id: num,
  scope_key: hash,
  assignment_operation_id: opId,
  assignment_ordinal: ordinal,
  assignment_payload_hash: hash,
  expected_assignment_source_hash: hash,
  expected_order_revision: hash,
  payload: z.strictObject({
    type: format,
    express_record_type: format,
    delivery_name: label(64),
    delivery_code: label(50),
    delivery_id: label(64),
  }),
});
const exampleRequestKey = '19f66c83-88b3-49e4-a4b1-5008a9d7b0cb';
const exampleKey = '8f707b9a-ac73-484d-91ea-913eead29b90';
const admin = 'workers-ts/src/routes/admin-fulfillment-assignments.ts';
const manager = 'workers-ts/src/routes/manager-assigned-fulfillment.ts';
const adminPath = 'cina shop admin assignments ';
const managerPath = 'cina shop manager assignments ';
async function get(c: Context, query: Record<string, string> = {}) {
  const { credential, source } = c.op;
  if (credential === 'none' || typeof source !== 'string' || !source.startsWith('GET ')) mismatch();
  const url = buildUrl(c.origin, source.slice(4), c.args, query);
  const headers = await bearer(c, credential);
  return unwrap(checkHttp(await c.transport.request({ method: 'GET', headers, url }, c.signal)));
}
function receipt(isManager: boolean): Spec {
  const key = isManager ? 'request-key' : 'operation-id';
  const shape = isManager ? managerReceipt : adminReceipt;
  const output = z.discriminatedUnion('state', [
    z.object({ state: z.literal('recorded'), receipt: shape }),
    z.object({ state: z.literal('unknown'), receipt: z.null() }),
  ]);
  return {
    manual: true,
    ref: isManager ? manager : admin,
    zh: isManager ? '凭门店请求键核对发货回执' : '凭后台操作编号核对分配回执',
    en: isManager ? 'Look up your shipment receipt' : 'Look up your assignment receipt',
    example:
      (isManager ? managerPath : adminPath) + 'receipt ' + (isManager ? exampleRequestKey : exampleKey),
    input: z.strictObject({ [key]: opId }),
    positions: [key],
    preview: [key],
    output,
    execute: async (c) => {
      const result = checked(output, await get(c));
      if (result.state === 'unknown') throw unknownOutcome();
      const r = result.receipt;
      if (
        'request_key' in r
          ? r.request_key !== c.args[key] || r.actor_uid !== c.identity?.subject
          : r.operation_id !== c.args[key] || r.actor_id !== c.identity?.subject
      )
        mismatch();
      return { data: result };
    },
  };
}
async function readIntent<T>(c: Context, schema: z.ZodType<T>, max: number) {
  const raw = await readInput(String(c.args.file), max);
  const value = schema.safeParse(jsonInput(raw));
  if (!value.success) invalid('提交文件字段或版本不符合契约，请核对 schema 中的 fileSchema');
  return value.data;
}
const commitArgs = { id, store: id, file: z.string().min(1) };
const mismatchIntent = () => invalid('订单、门店、操作编号或前驱不匹配，请重新复核');
const adminResult = z.object({ receipt: adminReceipt, replayed: z.boolean() });
const managerResult = z.object({ receipt: managerReceipt, replayed: z.boolean() });
const cursor = { after: id.optional() };
export const assignments: Registry = {
  'shop.admin.assignments.stores': {
    manual: true,
    ref: admin,
    zh: '按游标浏览可分配门店',
    en: 'List eligible fulfillment stores',
    example: adminPath + 'stores',
    input: z.strictObject(cursor),
    preview: ['after'],
    output: stores,
    execute: async (c) => ({ data: await get(c, { after: 'after' }) }),
  },
  'shop.admin.assignments.review': {
    manual: true,
    ref: admin,
    zh: '核对根订单和授权前驱',
    en: 'Review the root order and assignment history',
    example: adminPath + 'review 123',
    input: z.strictObject({ id }),
    positions: ['id'],
    preview: ['id'],
    output: adminReview,
    execute: async (c) => {
      const data = checked(adminReview, await get(c));
      const h = data.current_head;
      if (
        data.order_id !== c.args.id ||
        (h && h.order_id !== data.order_id) ||
        data.expected_head.ordinal !== (h?.ordinal ?? 0) ||
        data.expected_head.operation_id !== (h?.operation_id ?? null) ||
        (data.revoke && data.revoke.target_store_id !== h?.target_store_id)
      )
        mismatch();
      return { data };
    },
  },
  'shop.manager.assignments.inbox': {
    manual: true,
    ref: manager,
    zh: '查看本店待复核的履约分配',
    en: 'List pending assignments for this store',
    example: managerPath + 'inbox --store 12',
    input: z.strictObject({ store: id, ...cursor }),
    preview: ['store', 'after'],
    output: inbox,
    execute: async (c) => {
      const data = checked(inbox, await get(c, { store: 'store_id', after: 'after' }));
      if (data.actor_uid !== c.identity?.subject || data.store_id !== c.args.store) mismatch();
      return { data };
    },
  },
  'shop.manager.assignments.review': {
    manual: true,
    ref: manager,
    zh: '复核本店分配单、授权版本与承运商',
    en: 'Review the store grant and eligible carriers',
    example: managerPath + 'review 123 --store 12',
    input: z.strictObject({ id, store: id }),
    positions: ['id'],
    preview: ['id', 'store'],
    output: managerReview,
    execute: async (c) => {
      const data = checked(managerReview, await get(c, { store: 'store_id' }));
      if (
        data.order_id !== c.args.id ||
        data.store_id !== c.args.store ||
        data.fulfillment_store_id !== c.args.store
      )
        mismatch();
      return { data };
    },
  },
  'shop.admin.assignments.receipt': receipt(false),
  'shop.manager.assignments.receipt': receipt(true),
  'shop.admin.assignments.commit': {
    manual: true,
    ref: admin,
    zh: '确认授予或撤销一张根订单的门店履约权',
    en: 'Confirm one store grant or revocation',
    example:
      adminPath +
      'commit 123 --store 12 --kind grant --operation-id ' +
      exampleKey +
      ' --file grant.json --profile sandbox --dry-run',
    input: z.strictObject({ ...commitArgs, kind, 'operation-id': opId }),
    positions: ['id'],
    preview: ['id', 'store', 'kind', 'operation-id'],
    sensitive: ['file'],
    fileSchema: adminInput,
    output: adminResult,
    prepare: async (c) => {
      const v = await readIntent(c, adminInput, 4096),
        h = v.expected_head;
      if (
        String(v.order_id) !== c.args.id ||
        String(v.target_store_id) !== c.args.store ||
        v.operation_id !== c.args['operation-id'] ||
        c.args.kind !== v.kind ||
        (h.ordinal === 0) !== (h.operation_id === null) ||
        v.operation_id === h.operation_id ||
        (v.kind === 'revoke' && !h.ordinal)
      )
        mismatchIntent();
      c.payload = v;
      c.summary = { previousOrdinal: h.ordinal };
    },
    execute: async (c) => {
      const v = checked(adminInput, c.payload);
      const result = adminResult.safeParse(await requestWrite(c, v));
      if (!result.success) throw unknownOutcome();
      const r = result.data.receipt;
      if (
        r.actor_id !== c.identity?.subject ||
        r.operation_id !== v.operation_id ||
        r.kind !== v.kind ||
        r.order_id !== c.args.id ||
        r.target_store_id !== c.args.store ||
        r.previous_ref !== v.expected_head.operation_id ||
        r.ordinal !== v.expected_head.ordinal + 1 ||
        r.order_revision !== v.expected_order_revision ||
        r.source_hash !== v.expected_source_hash
      )
        throw unknownOutcome();
      return { data: result.data };
    },
  },
  'shop.manager.assignments.commit': {
    manual: true,
    ref: manager,
    zh: '确认本店分配单整单快递发货',
    en: 'Confirm a whole-order express shipment',
    example:
      managerPath +
      'commit 123 --store 12 --request-key ' +
      exampleRequestKey +
      ' --file shipment.json --profile sandbox --dry-run',
    input: z.strictObject({ ...commitArgs, 'request-key': opId }),
    positions: ['id'],
    preview: ['id', 'store', 'request-key'],
    sensitive: ['file'],
    fileSchema: managerInput,
    output: managerResult,
    prepare: async (c) => {
      const v = await readIntent(c, managerInput, 8192);
      if (
        String(v.order_id) !== c.args.id ||
        String(v.store_id) !== c.args.store ||
        v.assignment_operation_id === c.args['request-key']
      )
        mismatchIntent();
      c.payload = v;
      c.summary = { assignmentOrdinal: v.assignment_ordinal };
    },
    execute: async (c) => {
      const v = checked(managerInput, c.payload),
        key = String(c.args['request-key']);
      const result = managerResult.safeParse(await requestWrite(c, v, { 'Idempotency-Key': key }));
      if (!result.success) throw unknownOutcome();
      const r = result.data.receipt;
      if (
        r.actor_uid !== c.identity?.subject ||
        r.request_key !== key ||
        r.order_id !== c.args.id ||
        r.target_store_id !== c.args.store ||
        r.scope_key !== v.scope_key ||
        r.assignment_operation_id !== v.assignment_operation_id ||
        r.assignment_ordinal !== v.assignment_ordinal ||
        r.assignment_payload_hash !== v.assignment_payload_hash ||
        r.assignment_source_hash !== v.expected_assignment_source_hash ||
        r.expected_order_revision !== v.expected_order_revision
      )
        throw unknownOutcome();
      return { data: result.data };
    },
  },
};

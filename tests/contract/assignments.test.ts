import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import type { Args } from '../../packages/contracts/types.js';
import { vault } from '../../packages/core/credentials.js';
import { envelope, response, selection, setup } from '../helpers.js';

const grantId = '8f707b9a-ac73-484d-91ea-913eead29b90',
  key = '19f66c83-88b3-49e4-a4b1-5008a9d7b0cb';
const hash = 'a'.repeat(64),
  scope = 'b'.repeat(64);
const reviewVersion = 'merchant-assigned-whole-express-v1';
const expected_head = { ordinal: 0, operation_id: null };
const grant = {
  operation_id: grantId,
  ordinal: 1,
  payload_hash: hash,
  source_hash: hash,
  order_revision: hash,
};
const common = {
  format_version: 1,
  root_order_id: 11,
  order_id: 11,
  target_store_id: 12,
  financial_store_id: 0,
  created_at: 1770000000,
  customer_uid: 99213,
};
const admin = { ...common, ...grant, kind: 'grant', actor_id: 42, previous_ref: null };
const manager = {
  ...common,
  actor_uid: 42,
  request_key: key,
  kind: 'assigned_whole_express',
  outcome: 'delivery-recorded',
  request_hash: hash,
  scope_key: scope,
  supplier_id: 0,
  assignment_operation_id: grantId,
  assignment_ordinal: 1,
  assignment_payload_hash: hash,
  assignment_source_hash: hash,
  expected_order_revision: hash,
  post_order_revision: scope,
};
const source = { cart_rows: [{ row_id: 2, product_id: 3, quantity: 1, unique: 'hidden' }] };
const review = { order_id: 11, financial_store_id: 0, admission: 'requires_locked_commit' };
const adminReview = {
  ...review,
  format_version: 1,
  current_head: null,
  expected_head,
  grant: { ...grant, order_no: 'O1', source },
  revoke: null,
  can_append: true,
};
const managerReview = {
  ...review,
  version: reviewVersion,
  order_no: 'O1',
  store_id: 12,
  fulfillment_store_id: 12,
  scope_key: scope,
  order_revision: hash,
  grant,
  source,
  recipient: { phone: 'hidden' },
  carriers: [{ name: 'Company', code: 'C' }],
};
const inbox = {
  version: 'merchant-assigned-whole-express-inbox-v1',
  actor_uid: 42,
  store_id: 12,
  scope_key: scope,
  list: [
    {
      order_id: 11,
      order_no: 'O1',
      total_num: 1,
      financial_store_id: 0,
      grant,
      admission: 'requires_review',
    },
  ],
  next_after: null,
  admission: 'requires_review',
};
const approve = {
  format_version: 1,
  operation_id: grantId,
  kind: 'grant',
  order_id: 11,
  target_store_id: 12,
  expected_head,
  expected_order_revision: hash,
  expected_source_hash: hash,
};
const ship = {
  version: reviewVersion,
  order_id: 11,
  store_id: 12,
  scope_key: scope,
  assignment_operation_id: grantId,
  assignment_ordinal: 1,
  assignment_payload_hash: hash,
  expected_assignment_source_hash: hash,
  expected_order_revision: hash,
  payload: {
    type: 1,
    express_record_type: 1,
    delivery_name: 'Company',
    delivery_code: 'C',
    delivery_id: 'hidden-tracking',
  },
};
const enabled = { ...selection, profile: { ...selection.profile, features: { shopAssignments: true } } };
const options = { interactive: true };
async function fixture(id: string, data: unknown, status = 200) {
  const t = setup(() => response(envelope(data, status)));
  const slot = id.includes('admin') ? 'shop-admin' : 'shop-user';
  await vault(enabled, slot, t.store).write({ token: 'synthetic-' + slot, subject: '42' });
  const confirm = vi.fn(async () => {});
  Object.assign(t.runtime, { prompts: { confirm } });
  return { ...t, confirm };
}
const cases: [string, Args, unknown, string][] = [
  [
    'admin.assignments.stores',
    { after: '5' },
    { list: [{ id: 12, name: 'Store' }], next_after: null },
    '?after=5',
  ],
  ['admin.assignments.review', { id: '11' }, adminReview, ''],
  ['manager.assignments.inbox', { store: '12', after: '5' }, inbox, '?store_id=12&after=5'],
  ['manager.assignments.review', { store: '12', id: '11' }, managerReview, '?store_id=12'],
  ['admin.assignments.receipt', { 'operation-id': grantId }, { state: 'recorded', receipt: admin }, ''],
  ['manager.assignments.receipt', { 'request-key': key }, { state: 'recorded', receipt: manager }, ''],
];
for (const [name, args, data, query] of cases)
  it('validates shop.' + name, async () => {
    const id = 'shop.' + name;
    const t = await fixture(id, data);
    const result = await t.run(id, args);
    expect(JSON.stringify(result)).not.toMatch(/99213|hidden/);
    const req = t.request.mock.calls[0]![0];
    expect(req.url.search).toBe(query);
    expect(req.headers?.Authorization).toBe(
      'Bearer synthetic-shop-' + (id.includes('admin') ? 'admin' : 'user'),
    );
    expect(req.retry).toBeFalsy();
    const denied = await fixture(id, null, 403);
    await expect(denied.run(id, args)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    if (name.endsWith('receipt')) {
      const missing = await fixture(id, { state: 'unknown', receipt: null });
      await expect(missing.run(id, args)).rejects.toMatchObject({ code: 'OUTCOME_UNKNOWN' });
      expect(missing.request).toHaveBeenCalledTimes(1);
    }
  });
it('rejects a different store and inconsistent predecessor', async () => {
  const t = await fixture('manager', managerReview);
  await expect(t.run('shop.manager.assignments.review', { id: '11', store: '99' })).rejects.toMatchObject({
    code: 'CONTRACT_MISMATCH',
  });
  const a = await fixture('admin', { ...adminReview, current_head: admin });
  await expect(a.run('shop.admin.assignments.review', { id: '11' })).rejects.toMatchObject({
    code: 'CONTRACT_MISMATCH',
  });
});
for (const role of ['admin', 'manager'])
  it('validates one ' + role + ' commit and binds its receipt', async () => {
    const temp = await mkdtemp(join(tmpdir(), 'cina assignment-'));
    try {
      const file = join(temp, '测试.json'),
        isAdmin = role === 'admin',
        id = 'shop.' + role + '.assignments.commit';
      const args: Args = {
        file,
        id: '11',
        store: '12',
        ...(isAdmin ? { 'operation-id': grantId, kind: 'grant' } : { 'request-key': key }),
      };
      const body = isAdmin ? approve : ship,
        receipt = isAdmin ? admin : manager;
      const t = await fixture(id, { receipt, replayed: true });
      await writeFile(file, JSON.stringify(body));
      await expect(t.run(id, args, options)).rejects.toMatchObject({ code: 'CAPABILITY_UNAVAILABLE' });
      await expect(t.run(id, args, { yes: true }, enabled)).rejects.toMatchObject({
        code: 'CONFIRMATION_REQUIRED',
      });
      const preview = await t.run(id, args, { dryRun: true });
      expect(JSON.stringify(preview)).not.toMatch(/hidden|测试/);
      expect(t.store.get).not.toHaveBeenCalled();
      expect(t.request).not.toHaveBeenCalled();
      const result = await t.run(id, args, options, enabled);
      expect(result.data).toMatchObject({ replayed: true });
      expect(JSON.stringify(result)).not.toMatch(/99213|hidden/);
      expect(t.confirm).toHaveBeenCalledOnce();
      expect(t.request).toHaveBeenCalledTimes(1);
      const req = t.request.mock.calls[0]![0];
      expect(req.headers?.['Idempotency-Key']).toBe(isAdmin ? undefined : key);
      expect(JSON.parse(req.body!)).toEqual(body);
      expect(req.url.search).toBe('');
      expect(req.retry).toBeFalsy();
      for (const [data, status, code] of [
        [{ receipt: { ...receipt, target_store_id: 13 }, replayed: false }, 200, 'OUTCOME_UNKNOWN'],
        [null, 409, 'CONFLICT'],
        [null, 503, 'UPSTREAM'],
      ] as const) {
        const bad = await fixture(id, data, status);
        await expect(bad.run(id, args, options, enabled)).rejects.toMatchObject({ code });
        expect(bad.request).toHaveBeenCalledTimes(1);
      }
      const changed = await fixture(id, { receipt, replayed: false });
      changed.confirm.mockImplementationOnce(async () => {
        await vault(enabled, isAdmin ? 'shop-admin' : 'shop-user', changed.store).write({
          token: 'changed-session',
          subject: '3',
        });
      });
      await expect(changed.run(id, args, options, enabled)).rejects.toMatchObject({ code: 'CONFLICT' });
      expect(changed.request).not.toHaveBeenCalled();
      const badInputs = isAdmin
        ? [
            { ...approve, expected_head: { ordinal: 1, operation_id: grantId } },
            { ...approve, target_store_id: 13 },
          ]
        : [
            { ...ship, assignment_operation_id: key },
            { ...ship, assignment_ordinal: 65 },
            { ...ship, payload: { ...ship.payload, split: true } },
          ];
      for (const raw of [
        ...badInputs.map((x) => JSON.stringify(x)),
        JSON.stringify(body).replace('{', '{"order_\\u0069d":11,'),
        ' '.repeat(8193),
      ]) {
        await writeFile(file, raw);
        await expect(t.run(id, args, options, enabled)).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
      }
      expect(t.request).toHaveBeenCalledTimes(1);
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  });

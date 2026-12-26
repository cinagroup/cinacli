import { expect, it } from 'vitest';
import type { Args } from '../../packages/contracts/types.js';
import { vault } from '../../packages/core/credentials.js';
import { envelope, response, selection, setup } from '../helpers.js';

const identity = { token: 'secret-key', subject: '7', tenant: '10' };
const order = {
  id: 1,
  uid: 42,
  order_id: '001',
  paid: 1,
  status: 1,
  pay_price: '1.20',
  real_name: 'private',
};
const refund = { ...order, refund_type: 1, refund_price: '1.20' };
const notice = { id: 1, title: 'title', look: 0, add_time: 1234, content: 'private' };
const message = { id: 1, uid: 42, to_uid: 10, is_tourist: 0, msn_type: 1, add_time: 1212, msn: 'private' };
const session = {
  id: 1,
  user_id: 10,
  to_uid: 42,
  is_tourist: 1,
  mssage_num: 0,
  message_type: 1,
  update_time: 122,
  message: 'private',
  phone: 'private',
};
const args = { id: '1' };
const cases: Record<string, [Args, unknown, string]> = {
  'sessions.list': [
    { 'peer-type': 'tourist', cursor: '123:1' },
    { list: [session], next_cursor: '122:1' },
    'is_tourist=1&cursor=123%3A1&limit=20',
  ],
  'chat.history': [
    { 'peer-type': 'member', uid: '42', before: '2' },
    [message],
    'uid=42&is_tourist=0&upperId=2&limit=20',
  ],
  'agents.list': [{}, { list: [{ id: 1, uid: 11, online: 1, avatar: 'private' }] }, 'limit=20'],
  'customers.get': [{ uid: '42' }, { uid: 42, phone: 'private' }, 'user/info/42'],
  'products.get': [args, { id: 1, store_name: 'demo', price: '4.20', stock: 0 }, 'product/info/1'],
  'orders.list': [{ uid: '42' }, [order], 'order/list/42?page=1&limit=20'],
  'orders.get': [args, { orderInfo: order }, 'order/info/1'],
  'refunds.list': [{}, { list: [refund], count: 1 }, 'refund/list?page=1&limit=20'],
  'refunds.get': [args, { orderInfo: refund }, 'order/refund/detail/1'],
  'replies.list': [
    { scope: 'personal' },
    [{ id: 1, title: 'hi', message: 'private' }],
    'type=1&page=1&limit=20',
  ],
  'reply-categories.list': [{}, [{ id: 1, name: 'shared' }], 'type=0'],
  'notifications.list': [
    { unread: true },
    { list: [notice], unread_count: 1, next_cursor: 1 },
    'limit=20&unread=1',
  ],
  'notifications.get': [args, notice, '/messages/1'],
};
for (const [suffix, [values, data, query]] of Object.entries(cases)) {
  it('kefu ' + suffix + ' selects the correct identity and strips private fields', async () => {
    const { store, request, run } = setup((req) => {
      expect(req.url.href).toContain(query);
      expect(req.headers?.Authorization).toBe('Bearer secret-key');
      return response(envelope(data));
    });
    const name = 'shop.kefu.' + suffix;
    await run(name, values, { dryRun: true });
    expect(store.get).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
    await vault(selection, 'shop-admin', store).write({ token: 'different' });
    await expect(run(name, values)).rejects.toMatchObject({ code: 'AUTH_REQUIRED' });
    await vault(selection, 'shop-kefu', store).write(identity);
    const result = await run(name, values);
    expect(JSON.stringify(result)).not.toMatch(/private|secret-key/);
    expect(request).toHaveBeenCalledOnce();
    request.mockResolvedValueOnce(response(envelope(null, 410002)));
    await expect(run(name, values)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });
}
it('filters chat text by type, principal and visitor flag even with include-text', async () => {
  const { run, request, store } = setup(() =>
    response(envelope([message, { ...message, id: 2, msn_type: 3, msn: 'signed-image' }])),
  );
  await vault(selection, 'shop-kefu', store).write(identity);
  const args = { 'peer-type': 'member', uid: '42', 'include-text': true };
  const output = await run('shop.kefu.chat.history', args);
  expect(JSON.stringify(output)).toContain('private');
  expect(JSON.stringify(output)).not.toContain('signed-image');
  request.mockResolvedValueOnce(response(envelope([{ ...message, is_tourist: 1 }])));
  await expect(run('shop.kefu.chat.history', args)).rejects.toMatchObject({ code: 'CONTRACT_MISMATCH' });
  await expect(run('shop.kefu.chat.history', { ...args, uid: '44' })).rejects.toMatchObject({
    code: 'CONTRACT_MISMATCH',
  });
  await expect(run('shop.kefu.notifications.list', { limit: 51 })).rejects.toMatchObject({
    code: 'INVALID_ARGUMENT',
  });
});

import { once } from 'node:events';
import { expect, it, vi } from 'vitest';
import { WebSocketServer } from 'ws';
import { vault } from '../../packages/core/credentials.js';
import { profile, setup } from '../helpers.js';

const text = 'synthetic message';
const chat = {
  id: 100,
  uid: 7,
  to_uid: 42,
  sender_role: 2,
  msn_type: 1,
  msn: text,
  is_tourist: 1,
  add_time: 1234,
};
it.each(['watch', 'send', 'lost', 'wrong-peer', 'revoked'])(
  'WebSocket %s isolates the visitor and never replays',
  async (mode) => {
    const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    await once(server, 'listening');
    const address = server.address();
    if (typeof address === 'string' || !address) throw Error();
    const selection = {
      name: 'local',
      profile: {
        ...profile,
        environment: 'test' as const,
        endpoints: { shopKefu: 'http://127.0.0.1:' + address.port },
        features: { shopKefuLive: true },
      },
    };
    const { store, runtime, run } = setup(() => {
      throw Error();
    });
    const confirm = vi.fn(async () => {});
    const messages: unknown[] = [];
    const connections: unknown[] = [];
    server.on('connection', (socket, req) => {
      connections.push([req.url, req.headers.authorization, req.headers['sec-websocket-protocol']]);
      const deliver = (v: unknown) => socket.send(JSON.stringify(v));
      if (mode === 'revoked') {
        socket.close(4001);
        return;
      }
      deliver({ type: 'ping', data: {} });
      deliver({ status: 200, msg: 'ok', data: null });
      if (mode === 'watch') {
        deliver({ type: 'reply', data: { ...chat, uid: 42, to_uid: 7, sender_role: 3, is_tourist: 0 } });
        deliver({ type: 'reply', data: { ...chat, uid: 42, to_uid: 7, sender_role: 3 } });
        deliver({ type: 'transfer_out', data: { uid: 42, is_tourist: 1 } });
      } else
        socket.on('message', (raw) => {
          messages.push(JSON.parse(raw.toString()));
          if (mode === 'lost') socket.terminate();
          else deliver({ type: 'chat', data: mode === 'wrong-peer' ? { ...chat, to_uid: 41 } : chat });
        });
    });
    try {
      Object.assign(runtime, { prompts: { confirm, ask: vi.fn() }, readStdin: async () => text });
      await vault(selection, 'shop-kefu', store).write({
        token: 'synthetic-token',
        subject: '1',
        tenant: '7',
      });
      const send = mode !== 'watch';
      const name = 'shop.kefu.chat.' + (send ? 'send' : 'watch');
      const args = { uid: '42', 'peer-type': 'tourist', ...(send ? { input: '-' } : {}) };
      expect(JSON.stringify(await run(name, args, { dryRun: true }, selection))).not.toContain(text);
      await expect(run(name, args, { yes: true }, selection)).rejects.toMatchObject({
        code: 'CONFIRMATION_REQUIRED',
      });
      expect(store.get).not.toHaveBeenCalled();
      expect(connections).toHaveLength(0);
      const result = run(name, args, { interactive: true, timeoutMs: 3000 }, selection);
      if (mode === 'watch') {
        expect(await result).toMatchObject({ data: { reason: 'transferred' } });
        expect(runtime.emit.mock.calls.map(([e]) => e.type)).toEqual(['connected', 'message', 'closed']);
        expect(JSON.stringify(runtime.emit.mock.calls)).not.toContain(text);
      } else if (mode === 'send') {
        expect(await result).toEqual({
          data: {
            id: '100',
            uid: '7',
            to_uid: '42',
            msn_type: 1,
            sender_role: 2,
            is_tourist: 1,
            add_time: 1234,
            saved: true,
            delivery: 'unconfirmed',
          },
        });
      } else
        await expect(result).rejects.toMatchObject({
          code: mode === 'revoked' ? 'AUTH_EXPIRED' : 'OUTCOME_UNKNOWN',
        });
      expect(confirm).toHaveBeenCalledOnce();
      expect(connections).toEqual([
        ['/kefuapi/ws?to_uid=42&is_tourist=1', 'Bearer synthetic-token', 'cinashop'],
      ]);
      if (send && mode !== 'revoked')
        expect(messages).toEqual([{ type: 'chat', data: { to_uid: 42, msn: text, msn_type: 1 } }]);
      else expect(messages).toHaveLength(0);
    } finally {
      for (const client of server.clients) client.terminate();
      server.close();
    }
  },
);

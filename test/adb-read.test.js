import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { once } from 'node:events';
import { open } from '../src/protocol.js';

async function pair(t) {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const accepted = once(server, 'connection');
  const client = await open({ host: '127.0.0.1', port: server.address().port });
  const [peer] = await accepted;
  t.after(() => { client.close(); peer.destroy(); });
  return { client, peer };
}

test('ADB read timeouts release waiters and the next read still wakes', async t => {
  const { client, peer } = await pair(t);
  for (let i = 0; i < 10; i++) {
    await assert.rejects(client.read(1, 5), { code: 'TIMEOUT' });
    assert.equal(client.waiters.length, 0);
  }
  const next = client.read(1);
  peer.write('x');
  assert.equal(String(await next), 'x');
  assert.equal(client.waiters.length, 0);
});

test('connected sockets retain only the active connection error handler', async t => {
  const { client } = await pair(t);
  assert.equal(client.sock.listenerCount('error'), 1);
  const pending = client.read(1);
  client.close();
  await assert.rejects(pending, /closed early/);
  assert.equal(client.waiters.length, 0);
  assert.ok(client.sock.destroyed);
});

for (const status of ['OKAY', 'FAIL']) {
  test('rejects partially hexadecimal ' + status + ' lengths', async t => {
    const { client, peer } = await pair(t);
    peer.once('data', () => peer.end(status + '001Zx'));
    await assert.rejects(async () => {
      await client.request('host:devices');
      await client.readLen();
    }, /invalid response length/);
  });
}

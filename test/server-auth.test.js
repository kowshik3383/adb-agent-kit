import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { once } from 'node:events';
import { OnDeviceServer } from '../src/server.js';

test('rejected handshake stops before ping and keeps the token out of errors', { timeout: 8000 }, async t => {
  const token = 'synthetic-fixture-token';
  const server = new OnDeviceServer({});
  let received = '';
  const peer = net.createServer(socket => {
    socket.write('ADBK/1\n');
    socket.on('data', chunk => {
      received += chunk;
      if (received.includes('\n')) socket.end('REJECTED ' + token + '\n');
    });
  });
  peer.listen(0, '127.0.0.1');
  await once(peer, 'listening');
  t.after(() => {
    server.sock?.destroy();
    peer.close();
  });
  server.localPort = peer.address().port;
  let commands = 0;
  server.cmd = async () => { commands++; throw Error('unexpected command'); };
  await assert.rejects(server._connect(token), { message: 'on-device server rejected the token' });
  assert.equal(received, token + '\n');
  assert.equal(commands, 0);
  assert.equal(server.ready, false);
});

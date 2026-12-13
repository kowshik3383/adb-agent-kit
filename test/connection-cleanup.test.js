import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import net from 'node:net';
import { OnDeviceServer } from '../src/server.js';
import { open } from '../src/protocol.js';

function stalledSocket(t) {
  const socket = new EventEmitter();
  socket.setNoDelay = () => {};
  socket.destroy = () => { socket.destroyed = true; socket.emit('close'); };
  const connect = net.connect;
  net.connect = () => socket;
  t.after(() => { net.connect = connect; });
  return socket;
}

test('ADB connect timeout releases temporary listeners and destroys the socket', async t => {
  const sock = stalledSocket(t);
  await assert.rejects(open({ host: 'localhost', port: 5037 }, 5), { code: 'SERVER_UNAVAILABLE' });
  assert.ok(sock.destroyed);
  assert.equal(sock.listenerCount('connect'), 0);
  assert.equal(sock.listenerCount('error'), 0);
});

test('server connect timeout destroys the socket and clears setup listeners', async t => {
  const sock = stalledSocket(t);
  const server = new OnDeviceServer({});
  await assert.rejects(server._connect('fixture', 5), /connect timeout/);
  assert.ok(sock.destroyed);
  assert.equal(sock.listenerCount('connect'), 0);
  assert.equal(sock.listenerCount('error'), 0);
  assert.equal(server.waiters.length, 0);
});

test('server connection refusal clears both setup listeners', async t => {
  const sock = stalledSocket(t);
  const server = new OnDeviceServer({});
  const connection = server._connect('fixture');
  sock.emit('error', new Error('refused'));
  await assert.rejects(connection, /connect failed: refused/);
  assert.ok(sock.destroyed);
  assert.equal(sock.listenerCount('connect'), 0);
  assert.equal(sock.listenerCount('error'), 0);
});

test('command timeout between header and body invalidates the connection', async () => {
  const server = new OnDeviceServer({});
  server.buf = Buffer.from('OK 10\nabc');
  const sock = { write() {}, destroy() { this.destroyed = true; } };
  server.sock = sock;
  server.ready = true;
  await assert.rejects(server.cmd('snap', 10), /timeout/);
  assert.ok(sock.destroyed);
  assert.equal(server.waiters.length, 0);
  assert.equal(server.ready, false);
  assert.equal(server.sock, null);
});

test('close before connect rejects immediately without leaving a timer or handlers', async t => {
  const sock = stalledSocket(t);
  const server = new OnDeviceServer({});
  const connection = server._connect('fixture');
  sock.emit('close');
  await assert.rejects(connection, /connection closed/);
  assert.equal(server.sock, null);
  assert.deepEqual(sock.eventNames(), []);
});

test('normal handshake removes setup handlers and socket close detaches transport handlers', async t => {
  const sock = stalledSocket(t);
  const server = new OnDeviceServer({});
  sock.write = line => sock.emit('data', Buffer.from(line === 'fixture\n' ? 'READY\n' : 'OK 4\npong'));
  const connection = server._connect('fixture');
  sock.emit('connect');
  sock.emit('data', Buffer.from('ADBK/1\n'));
  await connection;
  assert.equal(sock.listenerCount('connect'), 0);
  assert.equal(sock.listenerCount('error'), 1);
  await server.close();
  assert.deepEqual(sock.eventNames(), []);
});

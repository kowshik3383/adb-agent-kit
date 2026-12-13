import test from 'node:test';
import assert from 'node:assert/strict';
import { OnDeviceServer } from '../src/server.js';

test('timed out reads and line reads release their waiters', async () => {
  const server = new OnDeviceServer({});
  for (let i = 0; i < 3; i++) {
    await assert.rejects(server._read(1, 5), /timeout/);
    assert.equal(server.waiters.length, 0);
    await assert.rejects(server._readLine(5), /timeout/);
    assert.equal(server.waiters.length, 0);
  }
});

test('incoming data wakes and removes a pending waiter', async () => {
  const server = new OnDeviceServer({});
  const read = server._readLine(1000);
  assert.equal(server.waiters.length, 1);
  server.buf = Buffer.from('READY\n');
  server._wake();
  assert.equal(await read, 'READY');
  assert.equal(server.waiters.length, 0);
});

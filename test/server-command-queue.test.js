import test from 'node:test';
import assert from 'node:assert/strict';
import { OnDeviceServer } from '../src/server.js';

test('server commands serialize exchanges', async () => {
  const s = new OnDeviceServer({});
  const order = [];
  let release;
  const gate = new Promise(r => { release = r; });
  s._exchange = async line => {
    order.push(line);
    if (line === 'first') await gate;
    return line;
  };
  const first = s.cmd('first');
  const second = s.cmd('second');
  await Promise.resolve();
  assert.deepEqual(order, ['first']);
  release();
  assert.deepEqual(await Promise.all([first, second]), ['first', 'second']);
  assert.deepEqual(order, ['first', 'second']);
});

test('malformed response invalidates transport without sending queued action', async () => {
  const s = new OnDeviceServer({});
  const writes = [];
  let destroyed = false;
  s.ready = true;
  s.sock = { write: v => writes.push(v), destroy: () => { destroyed = true; } };
  s._readLine = async () => 'OK -1';
  const first = s.cmd('tap 1 2');
  const second = s.cmd('tap 3 4');
  await Promise.all([
    assert.rejects(first, /invalid.*length/),
    assert.rejects(second, /not connected/)
  ]);
  assert.equal(s.ready, false);
  assert.equal(destroyed, true);
  assert.deepEqual(writes, ['tap 1 2\n']);
});

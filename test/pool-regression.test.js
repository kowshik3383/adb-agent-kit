import test from 'node:test';
import assert from 'node:assert/strict';
import { DevicePool } from '../src/pool.js';
import { Device } from '../src/device.js';

const fake = serial => ({ serial, async close() {} });

test('round robin and idempotent release', () => {
  const pool = new DevicePool([fake('a'), fake('b')]);
  const a = pool.acquire(); assert.equal(a.device.serial, 'a'); a.release();
  const b = pool.acquire(); assert.equal(b.device.serial, 'b'); b.release();
  const next = pool.acquire(); assert.equal(next.device.serial, 'a');
  a.release(); assert.throws(() => pool.acquire({ serial: 'a' }), /busy/);
  next.release();
});

test('runOnAll respects existing leases and validates concurrency', async () => {
  const pool = new DevicePool([fake('a'), fake('b')]);
  const lease = pool.acquire({ serial: 'a' });
  const result = await pool.runOnAll(d => d.serial);
  assert.equal(result.get('a').ok, false);
  assert.deepEqual(result.get('b'), { ok: true, value: 'b' });
  lease.release();
  await assert.rejects(pool.runOnAll(() => {}, { concurrency: 0 }), /positive integer/);
});

test('connect bounds concurrency and cleans up successful connections on failure', async () => {
  const original = Device.connect;
  let active = 0, peak = 0;
  const closed = [];
  Device.connect = async ({ serial }) => {
    active++; peak = Math.max(peak, active);
    await new Promise(resolve => setImmediate(resolve));
    active--;
    if (serial === 'bad') throw new Error('connection failed');
    return { serial, async close() { closed.push(serial); } };
  };
  try {
    await assert.rejects(DevicePool.connect({ serials: ['a', 'bad', 'c'], concurrency: 2 }), /connection failed/);
    assert.equal(peak, 2);
    assert.ok(closed.includes('a'));
    assert.equal(active, 0);
    await assert.rejects(DevicePool.connect({ serials: ['a', 'a'] }), /duplicate/);
    await assert.rejects(DevicePool.connect({ serials: null }), /needs serials/);
    await assert.rejects(DevicePool.connect({ serials: ['a'], concurrency: null }), /positive integer/);
  } finally { Device.connect = original; }
});

test('close is idempotent and prevents new leases', async () => {
  let count = 0;
  const pool = new DevicePool([{ serial: 'a', async close() { count++; } }]);
  await Promise.all([pool.close(), pool.close()]);
  assert.equal(count, 1);
  assert.throws(() => pool.acquire(), /closed/);
});

test('close waits for running jobs and manual leases before closing devices', { timeout: 2000 }, async () => {
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  const closed = [];
  const pool = new DevicePool(['a', 'b'].map(serial => ({
    serial,
    async close() { closed.push(serial); },
  })));
  const manual = pool.acquire({ serial: 'b' });
  const running = pool.run(() => pending, { serial: 'a' });
  const closing = pool.close();
  const alsoClosing = pool.close();
  assert.throws(() => pool.acquire(), /closed/);
  await assert.rejects(pool.runOnAll(() => {}), /closed/);
  assert.deepEqual(closed, []);
  finish('done');
  assert.equal(await running, 'done');
  assert.deepEqual(closed, []);
  manual.release();
  await Promise.all([closing, alsoClosing]);
  assert.deepEqual(closed.sort(), ['a', 'b']);
});

test('close drains a failing job without starting queued batch work', { timeout: 2000 }, async () => {
  let fail;
  const pending = new Promise((_, reject) => { fail = reject; });
  const started = [];
  const pool = new DevicePool([fake('a'), fake('b')]);
  const batch = pool.runOnAll(device => {
    started.push(device.serial);
    return pending;
  }, { concurrency: 1 });
  const closing = pool.close();
  let drained = false;
  closing.then(() => { drained = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(drained, false);
  fail(new Error('job failed'));
  const results = await batch;
  await closing;
  assert.deepEqual(started, ['a']);
  assert.deepEqual(results.get('a'), { ok: false, error: 'job failed' });
  assert.deepEqual(results.get('b'), { ok: false, error: 'device pool is closed' });
});

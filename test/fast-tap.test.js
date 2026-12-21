import test from 'node:test';
import assert from 'node:assert/strict';
import { Device } from '../src/device.js';

const point = { x: 2, y: 3 };
test('fastTap refuses unverified actions and destinations present before dispatch', async () => {
  const d = new Device({ persistent: false });
  d.snapshot = async () => ({ items: [{ text: 'Done' }] });
  await assert.rejects(d.tap(point, { fastTap: true }), /requires settling/);
  await assert.rejects(d.tap(point, { fastTap: true, until: 'Done', settle: false }), /requires settling/);
  await assert.rejects(d.tap(point, { fastTap: true, until: { text: 'Done' } }), /already visible/);
});

test('fastTap requests one injection, then requires the destination', async () => {
  const d = new Device({ persistent: false });
  const calls = [];
  d.server = { ready: true, tap: async (...args) => calls.push(args), settleXml: true };
  d.snapshot = async () => ({ items: [] });
  d.waitIdle = async opts => {
    assert.equal(opts.until, 'Done');
    assert.equal(opts.stableMs, 10);
    assert.equal(opts.minDelay, 0);
    assert.equal(opts.recheckOnce, true);
    throw Error('missing destination');
  };
  await assert.rejects(d.tap(point, { fastTap: true, until: 'Done' }), /missing destination/);
  assert.deepEqual(calls, [[2, 3, true]]);
});

test('fastTap validates a ref against the original observation', async () => {
  const d = new Device({ persistent: false });
  d._last = { items: [{ text: 'Next' }] };
  d.snapshot = async () => (d._last = { items: [{ text: 'Different' }] });
  await assert.rejects(d.tap({ ref: 0 }, { fastTap: true, until: 'Done' }), { code: 'STALE_REF' });
});

test('fastTap checks the destination on the same screen as the named control', async () => {
  const d = new Device({ persistent: false });
  let reads = 0;
  d.snapshot = async () => {
    reads++;
    return (d._last = { items: [{ text: 'Next' }, { text: 'Done' }] });
  };
  await assert.rejects(d.tap({ text: 'Next' }, { fastTap: true, until: 'Done' }), /already visible/);
  assert.equal(reads, 1);
});

test('coordinate preflight can reuse the latest explicit observation once', async () => {
  const d = new Device({ persistent: false });
  const before = d._last = { items: [{ text: 'Done' }] };
  let reads = 0;
  d.snapshot = async () => { reads++; return before; };
  const tap = () => d.tap(point, { fastTap: true, before, until: 'Done' });
  d._observedAt = performance.now();
  await assert.rejects(tap(), /already visible/);
  assert.equal(reads, 0);
  await assert.rejects(tap(), /already visible/);
  assert.equal(reads, 1);
  d._observedAt = performance.now() - 100;
  await assert.rejects(tap(), /already visible/);
  assert.equal(reads, 2);
});

test('only fastTap gets one extra read before the normal event wait', async () => {
  for (const recheckOnce of [true, false]) {
    const d = new Device({ persistent: false });
    const waits = [];
    d.server = { ready: true, settleXml: async opts => {
      waits.push(opts.waitForChange);
      return { settled: true, xml: 'stub' };
    } };
    d._snapshotFromXml = () => ({ items: [{ text: waits.length >= 3 ? 'Done' : 'Pending' }] });
    const result = await d.waitIdle({ until: { text: 'Done' }, recheckOnce });
    assert.equal(result.settled, true);
    assert.deepEqual(waits, [false, !recheckOnce, true]);
  }
});

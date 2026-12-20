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
    throw Error('missing destination');
  };
  await assert.rejects(d.tap(point, { fastTap: true, until: 'Done' }), /missing destination/);
  assert.deepEqual(calls, [[2, 3, true]]);
});

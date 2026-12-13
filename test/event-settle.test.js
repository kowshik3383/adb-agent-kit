import test from 'node:test';
import assert from 'node:assert/strict';
import { Device, OnDeviceServer } from '../src/index.js';
import { tree } from './mock-adb.js';

function setup(...responses) {
  const calls = [];
  const device = new Device({ persistent: false, maxServerRestarts: 0 });
  device._serverTried = true;
  device.server = {
    ready: true,
    async settleXml(options) {
      calls.push(options);
      const value = responses.shift();
      if (value instanceof Error) throw value;
      return { xml: tree([{ text: value.text }]), settled: value.settled ?? true };
    },
    snapshotXml: async () => { throw new Error('unexpected snap'); },
    close: async () => {},
  };
  device._dump = async () => tree([{ text: 'fallback' }]);
  return { calls, device };
}

test('server quiet interval returns one fresh snapshot without polling', async () => {
  const { device, calls } = setup({ text: 'ready' });
  const snapshot = await device.waitIdle({ stableMs: 75, timeout: 500 });
  assert.equal(snapshot.via, 'server');
  assert.equal(snapshot.settled, true);
  assert.equal(snapshot, device._last);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].stableMs, 75);
  assert.equal(calls[0].waitForChange, false);
});

test('a quiet source screen waits for another event and validates the destination', async () => {
  const { device, calls } = setup({ text: 'source' }, { text: 'destination' });
  const result = await device.waitIdle({ until: { text: 'destination' }, timeout: 250 });
  assert.equal(result.settled, true);
  assert.deepEqual(calls.map(o => o.waitForChange), [false, true]);
  assert.ok(calls[1].timeout <= calls[0].timeout);
});

test('busy UI returns unsettled and an absent destination retains evidence', async () => {
  const busy = { text: 'loading', settled: false };
  const first = await setup(busy).device.waitIdle({ stableMs: 0 });
  assert.equal(first.settled, false);
  await assert.rejects(setup(busy).device.waitIdle({ until: 'done', timeout: 100 }),
    e => e.code === 'ELEMENT_NOT_FOUND' && e.snapshot.text.includes('loading'));
});

test('lost event transport falls back to bounded hash polling', async () => {
  const { device, calls } = setup(new Error('disconnect'));
  const result = await device.waitIdle({ stableMs: 0, until: 'fallback', timeout: 1000 });
  assert.equal(result.via, 'shell');
  assert.equal(result.settled, true);
  assert.equal(calls.length, 1);
});

test('legacy servers decline the new operation without corrupting the stream', async () => {
  const server = new OnDeviceServer({});
  server.cmd = async () => ({ body: Buffer.from('unknown settle') });
  assert.equal(await server.settleXml({ stableMs: 50, timeout: 200 }), null);
  server.cmd = async () => ({ body: Buffer.from('idle\n<bad>') });
  await assert.rejects(server.settleXml({ stableMs: 50, timeout: 200 }), /settle response/);
});

test('invalid timing cannot dispatch a tap or an unbounded server wait', async () => {
  const { device, calls } = setup();
  await assert.rejects(device.tap({ x: 1, y: 1 }, { stableMs: -1 }), /stableMs/);
  await assert.rejects(device.waitIdle({ timeout: Infinity }), /timeout/);
  assert.equal(calls.length, 0);
});

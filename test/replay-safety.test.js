import test from 'node:test';
import assert from 'node:assert/strict';
import { replaySteps, Device } from '../src/index.js';
import { tree } from './mock-adb.js';

test('a failed post-action wait never retries an already dispatched tap using coordinates', async () => {
  const device = new Device({ backend: 'shell' });
  const calls = [];
  device._dump = async () => tree([{ text: 'Confirm' }]);
  device.runOk = async cmd => { calls.push(cmd); };
  const step = { action: 'tap', text: 'Confirm', until: 'Complete', settleTimeout: 0,
    target: { text: 'Confirm', at: { x: 540, y: 1200 }, screen: { w: 1080, h: 2400 } } };
  const result = await replaySteps(device, { steps: [step] }, { allowCoordinates: true });
  assert.equal(result.ok, false);
  assert.equal(calls.length, 1);
});

test('stale reference cannot tap a replacement in the same slot', async () => {
  const device = new Device({ backend: 'shell' });
  let label = 'Buy';
  device._dump = async () => tree([{ text: label }]);
  device.runOk = async () => assert.fail('input reached');
  const snapshot = await device.snapshot();
  label = 'Delete';
  await assert.rejects(device.tap({ ref: snapshot.items[0].ref }, { settle: false }), { code: 'STALE_REF' });
});

test('inherited properties cannot supply replay variables', async () => {
  await assert.rejects(replaySteps({ type: async () => assert.fail('input reached') }, {
    steps: [{ action: 'type', value: '{{constructor}}' }],
  }), /missing replay variable/);
});

test('unchanged reference dispatches exactly once after a fresh read', async () => {
  const device = new Device({ backend: 'shell' });
  let reads = 0;
  device._dump = async () => { reads++; return tree([{ text: 'Buy' }]); };
  const calls = [];
  device.runOk = async cmd => { calls.push(cmd); };
  const snapshot = await device.snapshot();
  await device.tap({ ref: snapshot.items[0].ref }, { settle: false });
  assert.equal(reads, 2);
  assert.deepEqual(calls, ['input tap 540 1200']);
});

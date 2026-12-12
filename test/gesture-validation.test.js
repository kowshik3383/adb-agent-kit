import test from 'node:test';
import assert from 'node:assert/strict';
import { Device } from '../src/device.js';

test('invalid gestures never reach transport', async () => {
  const d = new Device();
  d._ensureServer = async () => { assert.fail('transport reached'); };
  for (const value of ['1; echo unexpected', NaN, Infinity, -1]) {
    await assert.rejects(d.tap({x:value,y:1}), TypeError);
    await assert.rejects(d.doubleTap({x:1,y:value}), TypeError);
    await assert.rejects(d.longPress({x:1,y:1},{ms:value}), TypeError);
    await assert.rejects(d.swipe(1,2,3,4,value), TypeError);
  }
});
test('valid fractional swipe coordinates remain supported', async () => {
  const d = new Device();
  d._ensureServer = async () => false;
  d.runOk = async (cmd) => assert.equal(cmd, 'input swipe 1 2 3 4 300');
  await d.swipe(1.1,2,3,4);
});

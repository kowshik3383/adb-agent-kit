import test from 'node:test';
import assert from 'node:assert/strict';
import { Device } from '../src/device.js';
import { AdbError } from '../src/protocol.js';

test('server screenshot rejects malformed headers with AdbError', async () => {
  for (const [format, bytes] of [['png', []], ['png', [137,80,78,71]], ['png', [137,80,78,71,0,0,0,0]], ['jpeg', [255]], ['jpeg', [255,0,0,0]]]) {
    const device = new Device();
    device.server = { ready: true, screenshot: async () => Buffer.from(bytes) };
    await assert.rejects(device.screenshot({ format }), AdbError);
  }
});

test('server screenshot accepts valid signature bytes', async () => {
  for (const [format, bytes] of [['png', [137,80,78,71,13,10,26,10]], ['jpeg', [255,216,255,224]]]) {
    const device = new Device();
    const buffer = Buffer.from(bytes);
    device.server = { ready: true, screenshot: async () => buffer };
    assert.equal(await device.screenshot({ format }), buffer);
  }
});

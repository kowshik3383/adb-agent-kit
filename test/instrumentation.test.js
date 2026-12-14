import test from 'node:test';
import assert from 'node:assert/strict';
import { Device } from '../src/device.js';
import { OnDeviceServer } from '../src/server.js';

test('only explicit instrumentation uses the installed APK', async () => {
  for (const backend of ['auto', 'server', 'instrumentation']) {
    const d = new Device({ backend });
    const server = new OnDeviceServer(d);
    assert.equal(server.instrumentation, backend === 'instrumentation');
    d.server = server;
    d.run = async () => ({ stdout: 'vendor\nmodel\n14\n34\n1080x2400' });
    assert.equal((await d.deviceInfo()).serverMode, backend === 'instrumentation' ? 'instrumentation' : 'uiautomator');
  }
});

test('denied input gives an actionable diagnostic without replaying the mutation', async () => {
  const d = new Device({ backend: 'instrumentation' });
  let attempts = 0;
  d.server = { ready: true, tap: async () => { attempts++; throw new Error('INJECT_EVENTS denied'); } };
  d.run = async () => ({ stdout: 'vendor\nmodel\n14\n34\n1080x2400' });
  await assert.rejects(d.tap({ x: 50, y: 80 }), /INJECT_EVENTS/);
  assert.equal(attempts, 1);
  assert.match((await d.deviceInfo()).serverHint, /Verify the screen/);
});

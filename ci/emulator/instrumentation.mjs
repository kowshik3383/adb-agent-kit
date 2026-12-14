import assert from 'node:assert/strict';
import { Device } from '../../src/index.js';

const serial = process.env.ANDROID_SERIAL;
assert.match(serial, /^emulator-\d+$/);
const d = await Device.connect({ serial, backend: 'instrumentation' });
try {
  await d.runOk('am force-stop io.adbk.smoke');
  await d.runOk('am start -n io.adbk.smoke/.MainActivity');
  await d.waitFor({ text: 'Fixture ready' }, { timeout: 15000 });
  const server = d.server;
  assert.equal(server.protocolVersion, 1);
  assert.equal((await d.deviceInfo()).serverMode, 'instrumentation');
  const action = await d.tap('CONFIRM FIXTURE', { until: 'Fixture confirmed', settleTimeout: 12000 });
  assert.equal(action.settled, true);
  await d.type('東京', { into: { desc: 'Fixture input' } });
  await d.waitFor({ text: '東京' });
  await d.key(123);
  await d.key('backspace');
  await d.waitFor({ text: '東' });
  assert.equal((await d.screenshot()).subarray(1, 4).toString(), 'PNG');
  assert.equal(d.server, server);
  assert.equal((await d.snapshot()).via, 'server');
  console.log('Instrumentation handshake, transition, Unicode and PNG verified', process.env.EXPECTED_API);
} finally { await d.close(); }

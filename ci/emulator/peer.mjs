import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { Device, DevicePool } from '../../src/index.js';

const serials = ['emulator-5554', 'emulator-5556'];
const labels = ['Alpha 東京', 'Beta café'];
await assert.rejects(Device.connect(), { code: 'AMBIGUOUS_DEVICE' });
const pool = await DevicePool.connect({ serials, concurrency: 2, backend: 'server' });
try {
  const outcomes = await pool.runOnAll(async device => {
    const slot = serials.indexOf(device.serial);
    assert.equal((await device.deviceInfo()).sdk, 34);
    await device.launch('io.adbk.smoke');
    await device.waitFor({ text: 'Fixture ready' });
    await device.type(labels[slot], { into: { desc: 'Fixture input' } });
    await device.waitFor({ text: labels[slot] });
    return device.server.localPort;
  });
  for (const result of outcomes.values()) assert.ok(result.ok, result.error);
  const ports = serials.map(serial => outcomes.get(serial).value);
  assert.notEqual(ports[0], ports[1]);
  const forwards = execFileSync('adb', ['forward', '--list'], { encoding: 'utf8' }).split('\n');
  for (const [slot, serial] of serials.entries()) {
    assert.ok(forwards.some(line => line.startsWith(serial + ' tcp:' + ports[slot] + ' ')));
    await pool.run(async device => {
      const snapshot = await device.snapshot();
      assert.equal(snapshot.via, 'server');
      assert.ok(snapshot.items.some(i => i.text === labels[slot]));
      assert.ok(!snapshot.items.some(i => i.text === labels[1 - slot]));
    }, { serial });
  }
  console.log('Verified independent API 34 sessions', { serials, ports });
} finally {
  await pool.close();
}

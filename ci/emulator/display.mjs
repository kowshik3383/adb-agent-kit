import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { Device } from '../../src/index.js';

const serial = process.env.ANDROID_SERIAL;
assert.equal(serial, 'emulator-5554');
assert.equal(process.env.EXPECTED_API, '34');
const shell = (...args) => execFileSync('adb', ['-s', serial, 'shell', ...args], { encoding: 'utf8', timeout: 20000 }).trim();
assert.equal(shell('getprop', 'ro.kernel.qemu'), '1');
const pkg = 'io.adbk.smoke';
for (const [size, dpi, rotation, night] of [['720x1280', 280, 0, 'no'], ['1080x2400', 420, 1, 'yes']]) {
  shell('am', 'force-stop', pkg);
  shell('wm', 'size', size);
  shell('wm', 'density', String(dpi));
  shell('wm', 'user-rotation', 'lock', String(rotation));
  shell('cmd', 'uimode', 'night', night);
  shell('am', 'start', '-W', '-n', pkg + '/.MainActivity');
  const d = await Device.connect({ serial, backend: 'server' });
  try {
    await d.waitFor({ text: 'Fixture ready' }, { timeout: 12000 });
    const capture = async state => {
      const png = await d.screenshot();
      const dims = [png.readUInt32BE(16), png.readUInt32BE(20)];
      const expected = size.split('x').map(Number);
      assert.deepEqual(dims, rotation ? expected.reverse() : expected);
      writeFileSync('.tmp/demo-' + rotation + '-' + state + '.png', png);
    };
    await capture('ready');
    await d.tap({ text: 'CONFIRM FIXTURE' }, { until: { text: 'Fixture confirmed' }, settleTimeout: 10000 });
    assert.equal(d._last.app, pkg);
    await capture('confirmed');
    console.log(JSON.stringify({ size, dpi, rotation, night, mode: shell('cmd', 'uimode', 'night') }));
  } finally { await d.close(); }
}

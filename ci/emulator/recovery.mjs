import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { Device } from '../../src/index.js';

const serial = process.env.ANDROID_SERIAL;
assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.env.EXPECTED_API, '34');
assert.equal(serial, 'emulator-5554');
const adb = (...args) => execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8', timeout: 30000 }).trim();
const shell = (...args) => adb('shell', ...args);
assert.equal(shell('getprop', 'ro.kernel.qemu'), '1');
const pkg = 'io.adbk.smoke';
const start = () => shell('am', 'start', '-W', '-n', pkg + '/.MainActivity');
const d = await Device.connect({ serial, backend: 'server', maxServerRestarts: 2 });
const ready = async () => {
  await d.waitFor({ text: 'Fixture ready' }, { timeout: 15000 });
  assert.equal(d._last.app, pkg);
  assert.equal(d._last.via, 'server');
};
try {
  shell('am', 'force-stop', pkg);
  start();
  await ready();
  for (const fault of ['server exit', 'transport reconnect', 'fixture crash']) {
    const previous = d.server;
    const t = performance.now();
    if (fault === 'fixture crash') {
      const oldPid = shell('pidof', pkg);
      assert.match(oldPid, /^\d+$/);
      shell('am', 'crash', pkg);
      shell('am', 'force-stop', pkg);
      start();
      assert.notEqual(shell('pidof', pkg), oldPid);
    } else {
      const closed = once(previous.sock, 'close', { signal: AbortSignal.timeout(30000) });
      if (fault === 'server exit') await previous.cmd('quit');
      else adb('reconnect');
      await closed;
      adb('wait-for-device');
    }
    await ready();
    if (fault !== 'fixture crash') assert.notEqual(d.server, previous);
    console.log('RECOVERY_RESULT ' + JSON.stringify({ fault, ms: performance.now() - t }));
  }
} finally {
  await d.close();
}

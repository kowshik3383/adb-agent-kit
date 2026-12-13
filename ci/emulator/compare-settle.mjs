// Run before smoke.mjs on a disposable API 34 CI emulator. The parent tree
// supplies the baseline JS and jar. Both runs use the current fixture.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const serial = process.env.ANDROID_SERIAL;
assert.match(serial ?? '', /^emulator-\d+$/);
const adb = (...args) => execFileSync('adb', ['-s', serial, 'shell', ...args], { timeout: 15000 });
const pkg = 'io.adbk.smoke';
const phase = async (dir, sha, polling = false) => {
  const { Device } = await import(pathToFileURL(resolve(dir, 'src/index.js')));
  const device = await Device.connect({ serial, backend: 'server' });
  try {
    const samples = [];
    for (let i = 0; i < 10; i++) {
      adb('am', 'force-stop', pkg);
      adb('am', 'start', '-W', '-n', pkg + '/.MainActivity');
      const target = await device.waitFor({ text: 'CONFIRM FIXTURE' });
      assert.ok(device._last.items.some(item => item.text === 'Fixture ready'));
      assert.equal(device._last.via, 'server');
      // Keep the control on polling even when both revisions support events.
      if (polling) device.server.settleXml = undefined;
      else assert.equal(typeof device.server.settleXml, 'function');
      const startCount = device.metrics.samples.snapshot.length;
      const start = performance.now(), cpu = process.cpuUsage();
      const result = await device.tap({ x: target.cx, y: target.cy }, {
        until: { text: 'Fixture confirmed' }, settleTimeout: 5000,
      });
      const elapsed = performance.now() - start, used = process.cpuUsage(cpu);
      assert.equal(result.settled, true);
      assert.equal(device._last.via, 'server');
      assert.ok(device._last.items.some(item => item.text === 'Fixture confirmed'));
      samples.push({ ms: elapsed, dumps: device.metrics.samples.snapshot.length - startCount,
        cpuUs: used.user + used.system, rss: process.memoryUsage.rss() });
    }
    console.log('SETTLE_RESULT ' + JSON.stringify({ sha, polling, serial, api: 34, node: process.version, samples }));
    return samples.reduce((sum, sample) => sum + sample.dumps, 0);
  } finally { await device.close(); }
};
const git = ref => String(execFileSync('git', ['rev-parse', ref])).trim();
const baseline = await phase('.tmp/baseline', git('HEAD^1'), true);
const candidate = await phase('.', git('HEAD'));
assert.ok(candidate < baseline, 'event settling must reduce hierarchy dumps on the delayed fixture');

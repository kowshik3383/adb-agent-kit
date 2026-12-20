import assert from 'node:assert/strict';
import { once } from 'node:events';
import { appendFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { Device, percentile } from '../../src/index.js';

const serial = process.env.ANDROID_SERIAL;
assert.equal(serial, 'emulator-5554');
assert.equal(process.env.GITHUB_ACTIONS, 'true');
const shell = (...args) => execFileSync('adb', ['-s', serial, 'shell', ...args], { timeout: 20000, encoding: 'utf8' }).trim();
assert.equal(shell('getprop', 'ro.kernel.qemu'), '1');
const report = data => appendFileSync('.tmp/endurance.jsonl', JSON.stringify(data) + '\n');
const pkg = 'io.adbk.smoke';
const device = await Device.connect({ serial, backend: 'server' });
const samples = [[], []];
const start = performance.now();
const launch = async () => {
  shell('am', 'force-stop', pkg);
  shell('am', 'start', '-W', '-n', pkg + '/.MainActivity', '--ez', 'endurance', 'true');
  await device.waitFor({ text: 'Fixture ready' }, { timeout: 12000 });
};
try {
  await launch();
  for (let i = 0; i < 1000 || performance.now() - start < 3600000; i++) {
    if (i === 250 || i === 750) {
      const t = performance.now();
      if (i === 250) {
        const old = device.server;
        const closed = once(old.sock, 'close');
        old.sock.destroy();
        await closed;
        assert.equal((await device.snapshot()).via, 'server');
        assert.notEqual(device.server, old);
      } else await launch();
      report({ recovery: i === 250 ? 'socket' : 'app restart', ms: performance.now() - t });
    }
    const button = await device.waitFor({ text: 'CONFIRM FIXTURE' });
    const group = Math.floor(i / 2) % 2;
    const until = { text: i % 2 ? 'Fixture ready' : 'Fixture confirmed' };
    const t = performance.now();
    const result = await device.tap({ x: button.cx, y: button.cy }, { until, ...(group ? { stableMs: 40 } : {}), settleTimeout: 5000 });
    assert.ok(result.settled);
    assert.equal(device._last.via, 'server');
    assert.equal(device.server.waiters.length, 0);
    const ms = performance.now() - t;
    samples[group].push(ms);
    report({ action: i + 1, group, ms, rss: process.memoryUsage.rss(), cpu: process.cpuUsage(), resources: process.getActiveResourcesInfo().length });

    await sleep(2500);
  }
  samples.forEach((rows, group) => report({ group, count: rows.length, elapsed: performance.now() - start, p95: percentile(rows, 95) }));
} finally {
  await device.close();
}

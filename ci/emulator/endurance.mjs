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
const profile = process.argv[2] === '--profile';
const hours = Number(process.env.SOAK_HOURS || 1);
assert.ok([1, 3].includes(hours));
const windows = profile ? [40, 10, 10] : [undefined, 40];
const report = data => profile ? console.log('PROFILE_RESULT ' + JSON.stringify(data)) : appendFileSync('.tmp/endurance.jsonl', JSON.stringify(data) + '\n');
const pkg = 'io.adbk.smoke';
const device = await Device.connect({ serial, backend: 'server' });
const samples = windows.map(() => []);
const start = performance.now();
const launch = async () => {
  shell('am', 'force-stop', pkg);
  shell('am', 'start', '-W', '-n', pkg + '/.MainActivity', '--ez', 'endurance', 'true');
  await device.waitFor({ text: 'Fixture ready' }, { timeout: 12000 });
};
try {
  await launch();
  for (let i = 0; profile ? i < 300 : (i < 1000 || performance.now() - start < hours * 3600000); i++) {
    if (!profile && (i === 250 || i === 750)) {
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
    const before = await device.snapshot();
    const button = before.items.find(n => n.text === 'CONFIRM FIXTURE') ?? await device.waitFor({ text: 'CONFIRM FIXTURE' });
    const group = Math.floor(i / 2) % windows.length;
    const until = { text: i % 2 ? 'Fixture ready' : 'Fixture confirmed' };
    const t = performance.now();
    const result = await device.tap({ x: button.cx, y: button.cy }, { until, before, fastTap: group === 2, stableMs: windows[group], settleTimeout: 5000 });
    assert.ok(result.settled);
    assert.equal(device._last.via, 'server');
    assert.equal(device.server.waiters.length, 0);
    const ms = performance.now() - t;
    assert.ok(device._last.items.some(item => item.text === until.text));
    samples[group].push(ms);
    report({ action: i + 1, group, ms, rss: process.memoryUsage.rss(), cpu: process.cpuUsage(), resources: process.getActiveResourcesInfo().length });

    if (!profile) await sleep(2500);
  }
  samples.forEach((rows, group) => report({ group, stableMs: windows[group] ?? 180, count: rows.length, elapsed: performance.now() - start, p95: percentile(rows, 95) }));
  if (!profile && process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, [
      '### API 34 endurance', '',
      'Verified ' + samples.flat().length + ' transitions in ' + Math.round((performance.now() - start) / 1000) + ' seconds.',
      ...samples.map((rows, group) => '- ' + (windows[group] ?? 180) + ' ms quiet interval, p95 ' + percentile(rows, 95).toFixed(1) + ' ms'),
      '',
    ].join('\n'));
  }
  if (profile) {
    const p95 = samples.map(rows => percentile(rows, 95));
    if (p95[2] >= 150 || p95[2] > p95[1]) {
      console.warn('::warning::Check destination latency. p95 (40 ms, 10 ms, fastTap) = ' + p95.join(', '));
    }
  }
} finally {
  await device.close();
}

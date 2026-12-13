import { once } from 'node:events';
import { waitForLauncher } from './readiness.mjs';
import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { Device, runSteps } from '../../src/index.js';

const serial = process.env.ANDROID_SERIAL || 'emulator-5554';
assert.match(serial, /^emulator-\d+$/, 'only run against a CI emulator');
let device;
let api = 'unknown';
let backend = 'unknown';
let verdict = 'FAIL';
try {
  device = await Device.connect({ serial, maxServerRestarts: 0 });
  const info = await device.deviceInfo();
  api = info.sdk;
  backend = info.backend;
  assert.equal(api, Number(process.env.EXPECTED_API), 'unexpected emulator API');
  if (api === 36) await waitForLauncher(device);
  const result = await runSteps(device, [
    { action: 'launch', package: 'io.adbk.smoke' },
    { action: 'wait_for', text: 'Fixture ready', timeoutMs: 12000 },
    { action: 'tap', text: 'CONFIRM FIXTURE', timeoutMs: 12000, until: { text: 'Fixture confirmed' }, settleTimeout: 12000 },
    { action: 'wait_for', text: 'Fixture confirmed', timeoutMs: 12000 },
    { action: 'assert_text', text: 'Fixture confirmed' },
  ]);
  console.log(JSON.stringify({ info, result }, null, 2));
  assert.equal(result.ok, true, result.results.find(step => !step.ok)?.error);
  backend = (await device.deviceInfo()).backend;
  assert.equal(backend, 'server');
  assert.equal(device.server.protocolVersion, 1);
  const shot = await device.screenshot();
  assert.equal(shot.subarray(1, 4).toString(), 'PNG');
  assert.ok(shot.readUInt32BE(16) > 0);
  await device.waitFor({ text: 'Fixture row 0' });
  await device.scroll('down');
  await device.waitFor({ text: 'Fixture row 0' }, { gone: true });
  const value = 'café 東京';
  await device.type(value, { into: { desc: 'Fixture input' } });
  await device.waitFor({ text: value });
  const server = device.server;
  if (api === 34) {
    const before = process.memoryUsage();
    const started = performance.now();
    for (let i = 0; i < 1000; i++) {
      const snapshot = await device.snapshot();
      assert.equal(snapshot.via, 'server');
      assert.ok(snapshot.items.some(item => item.text === value));
      assert.equal(server.waiters.length, 0);
      assert.equal(device.server, server);
    }
    console.log('Snapshot stress', JSON.stringify({ iterations: 1000, ms: performance.now() - started,
      before, after: process.memoryUsage() }));
  }
  // The real peer closes after quit. With no restarts left auto must use shell.
  const closed = once(server.sock, 'close', { signal: AbortSignal.timeout(10000) });
  await server.cmd('quit');
  await closed;
  const fallback = await device.snapshot();
  assert.equal(fallback.via, 'shell');
  assert.ok(fallback.items.some(item => item.text === 'Fixture confirmed'));
  assert.equal(device.server, null);
  console.log('Automatic fallback verified', api);
  await device.close();
  assert.equal(server.sock, null);
  assert.equal(server.localPort, null);
  device = await Device.connect({ serial, backend: 'shell' });
  const shell = await device.snapshot();
  assert.equal(shell.via, 'shell');
  assert.ok(shell.items.some(item => item.text === 'Fixture confirmed'));
  console.log('PASS', { api, protocol: server.protocolVersion, pngBytes: shot.length, shell: shell.via });
  verdict = 'PASS';
} finally {
  try { await device?.close(); }
  finally {
    if (process.env.GITHUB_STEP_SUMMARY) {
      appendFileSync(process.env.GITHUB_STEP_SUMMARY,
        `### Fixture UI smoke: ${verdict}\n\nCommit: \`${process.env.GITHUB_SHA}\` · API ${api} · primary backend: ${backend}\n\nLaunch, delayed confirmation, ADBK/1, PNG, scroll, Unicode, automatic fallback after quit, close and explicit shell hierarchy. This is not a benchmark.\n`);
    }
  }
}

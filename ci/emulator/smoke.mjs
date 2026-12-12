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
  device = await Device.connect({ serial });
  const info = await device.deviceInfo();
  api = info.sdk;
  backend = info.backend;
  assert.equal(api, Number(process.env.EXPECTED_API), 'unexpected emulator API');
  const result = await runSteps(device, [
    { action: 'launch', package: 'io.adbk.smoke' },
    { action: 'wait_for', text: 'Fixture ready', timeoutMs: 12000 },
    { action: 'tap', text: 'CONFIRM FIXTURE', timeoutMs: 12000, settle: false },
    { action: 'wait_for', text: 'Fixture confirmed', timeoutMs: 12000 },
    { action: 'assert_text', text: 'Fixture confirmed' },
  ]);
  console.log(JSON.stringify({ info, result }, null, 2));
  assert.equal(result.ok, true, result.results.find(step => !step.ok)?.error);
  backend = (await device.deviceInfo()).backend;
  verdict = 'PASS';
} finally {
  try { await device?.close(); }
  finally {
    if (process.env.GITHUB_STEP_SUMMARY) {
      appendFileSync(process.env.GITHUB_STEP_SUMMARY,
        `### Fixture UI smoke: ${verdict}\n\nCommit: \`${process.env.GITHUB_SHA}\` · API ${api} · backend at exit: ${backend}\n\nLaunch → tap Confirm fixture → assert Fixture confirmed. This is not a benchmark.\n`);
    }
  }
}

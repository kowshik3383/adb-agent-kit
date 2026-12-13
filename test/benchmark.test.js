import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

for (const [serial, iterations, pattern] of [
  ['physical', '2', /emulator/],
  ['emulator-5554', '0', /iterations/],
  ['emulator-5554', '101', /iterations/],
]) {
  test('fixture refuses unsafe target or sample count ' + serial + '/' + iterations, () => {
    const result = spawnSync(process.execPath, ['bench/fixture.mjs', 'adb', iterations], {
      env: { ...process.env, ANDROID_SERIAL: serial, PATH: '' }, encoding: 'utf8',
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, pattern);
    assert.doesNotMatch(result.stderr, /spawnSync.*ENOENT/);
  });
}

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

test('20-step comparison retains the original journey and repeats equivalent screen checks', async () => {
  const { workflow } = await import('../bench/journey.mjs');
  const short = workflow('8'), long = workflow('20');
  assert.equal(short.length, 8);
  assert.equal(long.length, 20);
  assert.deepEqual(long.slice(0, 4).concat(long.slice(-4)), short);
  assert.deepEqual(long.slice(4, 16), Array(4).fill(['hierarchy', 'lookup', 'screenshot']).flat());
  assert.throws(() => workflow('0'));
});

test('fixed token accounting includes the prompt and Unicode, excludes prior observations', () => {
  const result = spawnSync(process.execPath, ['bench/tokens.mjs', 'kit', '-'], {
    input: JSON.stringify(['Fixture ready', '東京']), encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout.slice('OBSERVATION_TOKENS '.length));
  assert.equal(data.tokenizer, 'js-tiktoken@1.0.21/cl100k_base');
  assert.deepEqual(data.samples, [{ bytes: 13, tokens: 17 }, { bytes: 6, tokens: 18 }]);
});

test('matched journeys keep the same final state and use single-flow operations', async () => {
  const { matched } = await import('../bench/journey.mjs');
  for (const size of ['5', '10', '20']) {
    const ops = matched(size);
    assert.equal(ops.length, Number(size));
    assert.equal(ops[0], 'launch');
    assert.deepEqual(ops.slice(-4), ['tap', 'screenshot', 'scroll', 'input']);
    assert.ok(ops.slice(1, -4).every(op => ['lookup', 'screenshot'].includes(op)));
  }
  assert.throws(() => matched('8'));
});

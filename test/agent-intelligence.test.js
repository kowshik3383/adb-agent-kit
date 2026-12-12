import test from 'node:test';
import assert from 'node:assert/strict';
import { Device } from '../src/device.js';
import { replaySteps } from '../src/replay.js';
import { runSteps } from '../src/steps.js';

test('replaySteps substitutes {{vars}} and errors on missing variables', async () => {
  const typed = [];
  const d = {
    _last: { text: 'ok', items: [], screen: { w: 100, h: 100 } },
    async snapshot() { return this._last; },
    async type(val) { typed.push(val); return { typed: val }; },
  };
  const rec = {
    version: 1,
    steps: [{ action: 'type', value: 'hello {{user}}' }],
  };
  const res = await replaySteps(d, rec, { heal: false, vars: { user: 'alice' } });
  assert.equal(res.ok, true);
  assert.deepEqual(typed, ['hello alice']);

  await assert.rejects(
    () => replaySteps(d, rec, { heal: false, vars: {} }),
    /missing replay variable: \{\{user\}\}/,
  );
});

test('Device _resolve reports STALE_REF on missing ref', async () => {
  const d = new Device({ persistent: false });
  d._last = { items: [] };
  await assert.rejects(
    () => d._resolve({ ref: 3 }, {}),
    (e) => e.code === 'STALE_REF' && /stale/.test(e.message),
  );
});

test('runSteps allows safe retries on non-mutating steps and rejects retries on mutating steps', async () => {
  let calls = 0;
  const d = {
    _last: null,
    async snapshot() {
      calls += 1;
      return {
        items: calls >= 2 ? [{ text: 'Ready', desc: '' }] : [],
        text: 'screen',
      };
    },
    async tap() { throw new Error('should not be called'); },
  };
  const okRes = await runSteps(d, [{ action: 'assert_text', text: 'Ready', retries: 2 }]);
  assert.equal(okRes.ok, true);
  assert.ok(calls >= 2);

  const badRes = await runSteps(d, [{ action: 'tap', text: 'Save', retries: 1 }]);
  assert.equal(badRes.ok, false);
  assert.match(badRes.results[0].error, /refusing retries on mutating action/);
});

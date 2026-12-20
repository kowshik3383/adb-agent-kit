import assert from 'node:assert/strict';
import test from 'node:test';
import { interact, menu } from '../bench/interactive.mjs';

const screen = { app: 'io.adbk.smoke', hash: 'one', items: [{ text: 'Increment' }], text: 'Increment' };
const plan = action => ({ prompt_eval_count: 10, eval_count: 5, response: JSON.stringify({ action }) });

test('interactive planner reobserves and blocks repetition after no visible change', async () => {
  const calls = [];
  const row = await interact({ goal: 'increment', observe: async () => screen,
    choose: async ({ options, history }) => {
      if (history.length) {
        assert.ok(!options.includes('increment'));
        return plan('done');
      }
      return plan('increment');
    }, execute: async step => calls.push(step.action) });
  assert.deepEqual(calls, ['increment']);
  assert.equal(row.inputTokens, 20);
  assert.equal(row.outputTokens, 10);
});

test('interactive planner fails closed on external apps and unrelated permission dialogs', () => {
  assert.throws(() => menu({ app: 'other' }, 'tap'));
  const dialog = { app: 'com.android.permissioncontroller' };
  assert.throws(() => menu(dialog, 'scroll'));
  assert.deepEqual(menu(dialog, 'deny camera'), ['done', 'deny']);
});

test('unknown outcomes stop the loop and unlisted actions never execute', async () => {
  let attempts = 0;
  const row = await interact({ goal: 'increment', observe: async () => screen,
    choose: async ({ history }) => plan(history.length ? 'increment' : 'clear'),
    execute: async () => { attempts++; throw Error('uncertain'); } });
  assert.equal(attempts, 1);
  assert.equal(row.retries, 1);
  assert.deepEqual(row.visible, []);
  assert.equal(row.error, 'Error');
});

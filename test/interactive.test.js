import assert from 'node:assert/strict';
import test from 'node:test';
import { interact, menu, goalMenu } from '../bench/interactive.mjs';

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

test('explicit completion contract stops a model that would keep tapping', async () => {
  let count = 0;
  const row = await interact({
    goal: 'Increment the counter to 2',
    observe: async () => ({ ...screen, hash: String(count), items: [...screen.items, { text: 'Count ' + count }] }),
    reached: snap => snap.items.some(n => n.text === 'Count 2'),
    choose: async ({ options }) => {
      assert.ok(options.includes('increment'));
      return plan('increment');
    },
    execute: async () => { count++; },
  });
  assert.equal(count, 2);
  assert.equal(row.executed.length, 2);
  assert.equal(row.inputTokens, 20);
});

test('contract mode refuses unrelated action requests', async () => {
  const row = await interact({
    goal: 'Open the offline page',
    observe: async () => screen,
    reached: () => false,
    choose: async () => plan('increment'),
    execute: async () => assert.fail('unexpected dispatch'),
  });
  assert.equal(row.error, 'no safe action');
});

test('autonomous policy stops at the observed count without a scoring callback', async () => {
  let count = 0;
  const result = await interact({
    goal: 'Increment the counter to 2',
    observe: async () => ({ ...screen, hash: String(count), items: [...screen.items, { text: 'Count ' + count }] }),
    choose: async ({ options }) => plan(options.find(a => a === 'increment') ?? 'done'),
    execute: async () => { count++; },
  });
  assert.equal(count, 2);
  assert.equal(result.error, undefined);
  assert.equal(result.turns.length, 2);
});

test('row matching uses complete numbers and corrects overshoot', async () => {
  let row = 120;
  const result = await interact({
    goal: 'Bring row 12 into view',
    observe: async () => ({ ...screen, hash: String(row), items: [{ text: 'Fixture row ' + row }] }),
    choose: async ({ options }) => plan(options.find(a => a !== 'done') ?? 'done'),
    execute: async step => { assert.equal(step.action, 'up'); row = 12; },
  });
  assert.equal(result.executed.length, 1);
});

test('goal constraints prevent reversing a selection or incrementing after reset', () => {
  const options = ['done', 'choiceOne', 'choiceTwo', 'increment', 'reset'];
  for (const action of ['choiceOne', 'choiceTwo']) {
    assert.deepEqual(goalMenu(options, 'Select a choice', [{ action }], screen), ['done']);
  }
  assert.deepEqual(goalMenu(options, 'Reset the counter', [{ action: 'reset' }], screen), ['done']);
});

test('explicit denial completes on the fixture permission screen', () => {
  const dialog = { app: 'com.android.permissioncontroller' };
  const goal = 'Request camera access and deny it';
  assert.deepEqual(goalMenu(menu(dialog, goal), goal, [{ action: 'camera' }], dialog), ['deny']);
});

test('a visible target row needs no final model request', async () => {
  const result = await interact({
    goal: 'Bring row 59 into view',
    observe: async () => ({ ...screen, items: [{ text: 'Fixture row 59' }] }),
    choose: async () => assert.fail('redundant inference'),
    execute: async () => assert.fail('unexpected action'),
  });
  assert.deepEqual(result.visible, ['Fixture row 59']);
  assert.equal(result.inputTokens, 0);
});

test('backspace must be positioned before removing a penultimate character', () => {
  const options = ['left', 'delete', 'signIn', 'done'];
  const goal = 'Enter abc, remove b and sign in';
  const steps = [{ action: 'type', value: 'abc' }];
  assert.deepEqual(goalMenu(options, goal, steps, screen), ['left', 'done']);
  steps.push({ action: 'left' });
  assert.deepEqual(goalMenu(options, goal, steps, screen), ['delete', 'done']);
  steps.push({ action: 'delete' });
  assert.deepEqual(goalMenu(options, goal, steps, screen), ['signIn', 'done']);
});

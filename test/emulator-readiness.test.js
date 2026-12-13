import test from 'node:test';
import assert from 'node:assert/strict';
import { waitForLauncher } from '../ci/emulator/readiness.mjs';

test('launcher preflight waits only on recognized Android startup dialogs', async () => {
  const actions = [];
  const screen = { app: 'android', items: [
    { id: 'android:id/alertTitle', text: "Quickstep isn't responding" },
    { id: 'android:id/aerr_wait', text: 'Wait', ref: 2 },
  ] };
  const device = {
    snapshot: async () => screen,
    tap: async selector => actions.push(selector),
    waitFor: async (selector, options) => actions.push([selector, options.gone]),
  };
  await waitForLauncher(device);
  assert.deepEqual(actions, [{ ref: 2 }, [{ id: 'android:id/aerr_wait' }, true]]);
  screen.app = 'io.adbk.smoke';
  await waitForLauncher(device);
  screen.app = 'android';
  screen.items[0].text = "ADBK Smoke isn't responding";
  await waitForLauncher(device);
  assert.equal(actions.length, 2);
  screen.items[0].text = "System UI isn't responding";
  screen.items.pop();
  await assert.rejects(waitForLauncher(device), /Missing system Wait/);
});

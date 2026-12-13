import test from 'node:test';
import assert from 'node:assert/strict';
import { Device } from '../src/index.js';

test('stable source screen does not satisfy a destination wait', async () => {
  const d = new Device();
  const screens = ['start', 'start', 'done', 'done'];
  d.snapshot = async () => {
    const text = screens.shift();
    return { hash: text, items: [{ text, enabled: true }] };
  };
  const result = await d.waitIdle({ until: { text: 'done' }, stableMs: 0 });
  assert.equal(result.hash, 'done');
  assert.equal(result.settled, true);
  assert.equal(screens.length, 0);
});

test('missing destination retains last snapshot in the timeout error', async () => {
  const d = new Device();
  const snapshot = { hash: 'start', items: [] };
  d.snapshot = async () => snapshot;
  await assert.rejects(d.waitIdle({ until: { text: 'done' }, timeout: 0 }),
    error => error.code === 'ELEMENT_NOT_FOUND' && error.snapshot === snapshot);
});

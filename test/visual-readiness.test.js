import test from 'node:test';
import assert from 'node:assert/strict';
import { waitForWord } from '../ci/emulator/visual.mjs';

test('Canvas readiness requires the target word in the fixture, not a focused blank frame', async () => {
  const frames = [
    { app: 'fixture', ocr: { words: [{ text: '5:14' }] } },
    { app: 'other', ocr: { words: [{ text: 'Continue' }] } },
    { app: 'fixture', ocr: { words: [{ text: 'Continue' }] } },
  ];
  const snapshot = async opts => {
    assert.deepEqual(opts, { ocr: true });
    return frames.shift();
  };
  assert.equal((await waitForWord({ snapshot }, 'fixture', 'Continue')).app, 'fixture');
  assert.equal(frames.length, 0);
});

test('a permanent blank frame fails with evidence', async () => {
  const snapshot = async () => ({ app: 'fixture', text: 'blank' });
  await assert.rejects(waitForWord({ snapshot }, 'fixture', 'Continue', 0), /Continue\nblank/);
});

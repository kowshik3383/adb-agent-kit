import assert from 'node:assert/strict';
import test from 'node:test';
import { Device } from '../src/device.js';
import { withOcr, wordsFromTsv } from '../src/ocr.js';
import { tree } from './mock-adb.js';

const line = (text, left = 10, confidence = 90) =>
  [5, 1, 1, 1, 1, 1, left, 20, 80, 40, confidence, text].join('\t');

test('OCR is opt-in and an accessible label prevents screenshot capture', async () => {
  const d = new Device({ backend: 'shell' });
  d._dump = async () => tree([]);
  d.screenshot = async () => assert.fail('unexpected screenshot');
  assert.equal((await d.snapshot()).ocr, undefined);
  await assert.rejects(d.snapshot({ ocr: 'true' }), /boolean/);
  d._dump = async () => tree([{ desc: 'Accessible' }]);
  assert.equal((await d.snapshot({ ocr: true })).ocr, undefined);
});

test('OCR estimates are isolated from selectors, cached refs and snapshot hashes', async () => {
  const snap = { text: 'app', items: [], hash: 'same' };
  const png = Buffer.alloc(24);
  png.write('IHDR', 12);
  png.writeUInt32BE(120, 16);
  png.writeUInt32BE(100, 20);
  const result = await withOcr({ screenshot: async () => png }, snap, async data => {
    assert.equal(data, png);
    return [line('Continue'), line('low', 10, 40), line('outside', 99)].join('\n');
  });
  assert.deepEqual(result.ocr.words, [{ text: 'Continue', confidence: 90, x: 50, y: 40 }]);
  assert.match(result.text, /OCR estimates.*\n"Continue" @50,40/);
  assert.deepEqual(result.items, []);
  assert.equal(result.hash, 'same');
  assert.equal(snap.text, 'app');
});

test('OCR bounds output and rejects malformed coordinates', () => {
  assert.equal(wordsFromTsv(Array(83).fill(line('ok')).join('\n'), 120, 100).length, 80);
  assert.deepEqual(wordsFromTsv([line('x', -1), line('y', 'NaN'), line('z', 10, 'NaN')].join('\n'), 120, 100), []);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { Device } from '../src/device.js';

test('openUrl rejects non-URI strings and control characters', async () => {
  const d = new Device({ persistent: false, backend: 'shell' });
  await assert.rejects(() => d.openUrl('not-a-url'), TypeError);
  await assert.rejects(() => d.openUrl('https://example.com\nrm -rf /'), TypeError);
  await assert.rejects(() => d.openUrl('https://example.com\0'), TypeError);
});

test('key rejects negative, fractional, and non-finite numeric keycodes', async () => {
  const d = new Device({ persistent: false, backend: 'shell' });
  await assert.rejects(() => d.key(-1), /unknown key/);
  await assert.rejects(() => d.key(1.5), /unknown key/);
  await assert.rejects(() => d.key(NaN), /unknown key/);
  await assert.rejects(() => d.key('enter; rm -rf /'), /unknown key/);
});

test('clear refuses protected system packages unless force: true', async () => {
  const d = new Device({ persistent: false, backend: 'shell' });
  await assert.rejects(() => d.clear('android'), /refusing to clear protected system package/);
  await assert.rejects(() => d.clear('com.android.systemui'), /refusing to clear protected system package/);
});

test('screenshot rejects invalid path with null byte or empty string', async () => {
  const d = new Device({ persistent: false, backend: 'shell' });
  d.server = { ready: true, ended: false, screenshot: async () => Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]) };
  await assert.rejects(() => d.screenshot({ path: '' }), TypeError);
  await assert.rejects(() => d.screenshot({ path: 'shot\0.png' }), TypeError);
});

test('_timing redacts typed text', () => {
  const d = new Device({ persistent: false });
  d._timing("input text 'mySecretPass'", Date.now());
  assert.equal(d.timings[0].cmd, 'input text [REDACTED]');
});

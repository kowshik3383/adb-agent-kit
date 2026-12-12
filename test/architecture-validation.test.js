import test from 'node:test';
import assert from 'node:assert/strict';
import { Device, ElementNotFound } from '../src/device.js';
import { AdbError, ShellSessionError } from '../src/protocol.js';

test('Device constructor validates backend, maxServerRestarts, and serverRetryCooldownMs', () => {
  assert.throws(() => new Device({ backend: 'invalid' }), RangeError);
  assert.throws(() => new Device({ maxServerRestarts: -1 }), RangeError);
  assert.throws(() => new Device({ maxServerRestarts: 1.5 }), RangeError);
  assert.throws(() => new Device({ serverRetryCooldownMs: -10 }), RangeError);
  assert.throws(() => new Device({ serverRetryCooldownMs: NaN }), RangeError);

  const d = new Device({ backend: 'shell', maxServerRestarts: 0, serverRetryCooldownMs: 0 });
  assert.equal(d._backendPref, 'shell');
});

test('Structured error codes are populated across error classes', () => {
  const adbErr = new AdbError('offline', { code: 'DEVICE_OFFLINE' });
  assert.equal(adbErr.code, 'DEVICE_OFFLINE');

  const sessErr = new ShellSessionError('closed');
  assert.equal(sessErr.code, 'SHELL_SESSION_ERROR');

  const notFound = new ElementNotFound({ text: 'Save' }, null, false);
  assert.equal(notFound.code, 'ELEMENT_NOT_FOUND');

  const stillPresent = new ElementNotFound({ text: 'Spinner' }, null, true);
  assert.equal(stillPresent.code, 'ELEMENT_STILL_PRESENT');
});

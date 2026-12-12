import test from 'node:test';
import assert from 'node:assert/strict';
import { Device } from '../src/device.js';
import { AdbError } from '../src/protocol.js';

test('runOk exposes command exit failures as AdbError', async () => {
  const d = new Device();
  d.run = async () => ({ code: 7, stderr: 'denied', stdout: '' });
  await assert.rejects(d.runOk('mock', 'tap'), e => e instanceof AdbError && e.exitCode === 7 && /tap failed.*denied/.test(e.message));
});

test('runOk preserves successful command results', async () => {
  const d = new Device();
  const result = { code: 0, stdout: 'ok', stderr: '' };
  d.run = async () => result;
  assert.equal(await d.runOk('mock'), result);
});

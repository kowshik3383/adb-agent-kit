import test from 'node:test';
import assert from 'node:assert/strict';
import { startMockAdb } from './mock-adb.js';
import { listDevices, runShell, AdbError } from '../src/protocol.js';

test('lists devices with state', async () => {
  const m = await startMockAdb({ devices: [{ serial: 'a', state: 'device' }, { serial: 'b', state: 'unauthorized' }] });
  assert.deepEqual(await listDevices(m.addr), [{ serial: 'a', state: 'device' }, { serial: 'b', state: 'unauthorized' }]);
  await m.close();
});

test('shell v2 returns stdout, stderr and exit code', async () => {
  const m = await startMockAdb({ handler: () => ({ stdout: 'out', stderr: 'boom', code: 3 }) });
  const r = await runShell(m.addr, 'emu-5554', 'x');
  assert.equal(r.stdout.toString(), 'out'); assert.equal(r.stderr.toString(), 'boom'); assert.equal(r.code, 3); assert.equal(r.usedV2, true);
  await m.close();
});

test('binary output survives (PNG-like bytes)', async () => {
  const bin = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff]);
  const m = await startMockAdb({ handler: () => ({ stdout: bin }) });
  assert.deepEqual((await runShell(m.addr, 'emu-5554', 'screencap -p')).stdout, bin);
  await m.close();
});

test('falls back to exec: when shell v2 is unsupported', async () => {
  const m = await startMockAdb({ v2: false, handler: () => 'legacy' });
  const r = await runShell(m.addr, 'emu-5554', 'x');
  assert.equal(r.stdout.toString(), 'legacy'); assert.equal(r.usedV2, false); assert.equal(r.code, null);
  await m.close();
});

test('unknown device gives the server message', async () => {
  const m = await startMockAdb();
  await assert.rejects(runShell(m.addr, 'nope', 'x'), (e) => e instanceof AdbError && /not found/.test(e.message));
  await m.close();
});

test('unreachable server explains how to fix it', async () => {
  await assert.rejects(listDevices({ host: '127.0.0.1', port: 1 }), /adb start-server/);
});

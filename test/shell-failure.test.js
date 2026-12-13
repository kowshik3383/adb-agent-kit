import test from 'node:test';
import assert from 'node:assert/strict';
import { Device, runShell, ShellSession } from '../src/index.js';
import { startMockAdb } from './mock-adb.js';

test('shell v2 EOF without an exit frame is a failure, even after stdout', async t => {
  const daemon = await startMockAdb({ handler: () => ({ stdout: 'partial', omitExit: true }) });
  t.after(() => daemon.close());
  await assert.rejects(runShell(daemon.addr, 'emu-5554', 'cmd'), /closed early/);
});

test('shell v2 refuses an empty exit frame', async t => {
  const daemon = await startMockAdb({ handler: () => ({ emptyExit: true }) });
  t.after(() => daemon.close());
  await assert.rejects(runShell(daemon.addr, 'emu-5554', 'cmd'), /invalid shell exit/);
});

test('persistent shell waits for a complete exit marker across frames', async t => {
  const daemon = await startMockAdb({ handler: cmd => cmd === 'split' ? { splitExit: true, code: 17, stdout: 'result' } : '' });
  t.after(() => daemon.close());
  const session = new ShellSession(daemon.addr, { serial: 'emu-5554' });
  t.after(() => session.close());
  const result = await session.exec('split');
  assert.equal(result.code, 17);
  assert.equal(String(result.stdout), 'result');
  assert.equal((await session.exec('true')).code, 0);
});

test('mid-command disconnect cannot repeat input and the next command opens a new session', async t => {
  const daemon = await startMockAdb({ handler: cmd => cmd === 'input tap 10 20' ? { disconnect: true } : 'ok' });
  t.after(() => daemon.close());
  const d = await Device.connect({ ...daemon.addr, serial: 'emu-5554' });
  t.after(() => d.close());
  await assert.rejects(d.run('input tap 10 20'), { code: 'COMMAND_OUTCOME_UNKNOWN' });
  assert.equal(daemon.log.filter(cmd => cmd === 'input tap 10 20').length, 1);
  assert.equal((await d.run('echo ok')).stdout, 'ok');
  assert.equal(daemon.log.filter(cmd => cmd === 'true').length, 2);
});

test('a new command reconnects after replacement of the mock ADB daemon', async t => {
  const first = await startMockAdb({ handler: () => 'old' });
  const device = await Device.connect({ ...first.addr, serial: 'emu-5554' });
  t.after(() => device.close());
  assert.equal((await device.run('echo old')).stdout, 'old');
  const closed = new Promise(resolve => device.session.conn.sock.once('close', resolve));
  await first.close();
  await closed;
  const second = await startMockAdb({ port: first.port, handler: () => 'new' });
  t.after(() => second.close());
  assert.equal((await device.run('echo new')).stdout, 'new');
  assert.deepEqual(second.log, ['true', 'echo new']);
});

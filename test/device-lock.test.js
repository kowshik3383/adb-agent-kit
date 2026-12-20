import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lockCommand, acquireDeviceLock } from '../src/device-lock.js';

test('device owner rejects a rival, recovers from death and releases on EOF', { timeout: 10000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'adbk-lease-'));
  const lock = join(dir, 'adbk-server.owner');
  const children = [];
  t.after(() => {
    for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill();
    rmSync(dir, { force: true, recursive: true });
  });
  async function claim(name, expected) {
    const script = lockCommand(name).replace('/data/local/tmp', dir);
    const child = spawn('sh', ['-c', script]);
    children.push(child);
    const closed = once(child, 'close');
    const [data] = await once(child.stdout, 'data');
    assert.equal(String(data), expected);
    return { child, closed };
  }
  const owner = await claim('first', 'A');
  const rival = await claim('second', 'B');
  await rival.closed;
  assert.ok(existsSync(join(lock, 'first')));
  owner.child.kill('SIGKILL');
  await owner.closed;
  const successor = await claim('third', 'A');
  successor.child.stdin.end();
  await successor.closed;
  assert.ok(!existsSync(lock));
});

test('only reconnect retries busy locks and yields to a persistent owner', async () => {
  const busy = Object.assign(new Error('busy'), { code: 'SERVER_BUSY' });
  let calls = 0;
  const occupied = async () => { calls++; throw busy; };
  await assert.rejects(acquireDeviceLock({}, occupied), busy);
  assert.equal(calls, 1);
  const device = { _serverRestarts: 1 };
  await assert.rejects(acquireDeviceLock(device, occupied), busy);
  assert.equal(calls, 6);
  const owner = {};
  assert.equal(await acquireDeviceLock(device, async () => {
    if (++calls === 7) throw busy;
    return owner;
  }), owner);
  assert.equal(calls, 8);
  await assert.rejects(acquireDeviceLock(device, async () => { calls++; throw Error('offline'); }), /offline/);
  assert.equal(calls, 9);
});

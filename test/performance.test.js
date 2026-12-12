import test from 'node:test';
import assert from 'node:assert/strict';
import { Device } from '../src/device.js';

test('Device.launch caches resolve-activity component per package and evicts on error', async () => {
  const d = new Device({ persistent: false, backend: 'shell' });
  const cmds = [];
  let failStart = false;
  d.run = async (cmd) => {
    cmds.push(cmd);
    if (cmd.startsWith('cmd package resolve-activity')) {
      return { stdout: 'com.example.app/.MainActivity\n', stderr: '', code: 0 };
    }
    if (cmd.startsWith('am start')) {
      if (failStart) return { stdout: 'Error: Activity not started', stderr: '', code: 0 };
      return { stdout: 'Status: ok', stderr: '', code: 0 };
    }
    if (cmd.startsWith('monkey')) return { stdout: 'Events injected: 1', stderr: '', code: 0 };
    return { stdout: '', stderr: '', code: 0 };
  };
  d.waitIdle = async () => ({ settled: true });

  await d.launch('com.example.app');
  await d.launch('com.example.app');
  const resolveCount = cmds.filter((c) => c.startsWith('cmd package resolve-activity')).length;
  assert.equal(resolveCount, 1);

  failStart = true;
  await d.launch('com.example.app');
  assert.equal(d._launchCache.has('com.example.app'), false);
});

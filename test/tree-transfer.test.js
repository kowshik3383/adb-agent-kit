import assert from 'node:assert/strict';
import test from 'node:test';
import { OnDeviceServer } from '../src/server.js';

test('versioned snapshots splice UTF-8 bytes and accept a fresh full baseline', async () => {
  const server = new OnDeviceServer({});
  server.incremental = true;
  const before = Buffer.from('<hierarchy>東</hierarchy>');
  const after = Buffer.from('<hierarchy>村</hierarchy>');
  const frames = [
    Buffer.concat([Buffer.from('tree 1 0 0\n'), before]),
    Buffer.concat([Buffer.from('tree 2 12 12\n'), after.subarray(12, -12)]),
    Buffer.from('tree 3 ' + after.length + ' 0\n'),
    Buffer.from('tree 8 0 0\n<hierarchy></hierarchy>'),
    before,
  ];
  const requests = [];
  server.cmd = async line => { requests.push(line); return { body: frames.shift() }; };
  assert.equal(await server.snapshotXml(), before.toString());
  assert.equal(await server.snapshotXml(), after.toString());
  assert.equal(await server.snapshotXml(), after.toString());
  assert.equal(await server.snapshotXml(), '<hierarchy></hierarchy>');
  assert.equal(await server.snapshotXml(), before.toString());
  assert.deepEqual(requests, ['snap 0', 'snap 1', 'snap 2', 'snap 3', 'snap 8']);
});

test('invalid revisions, missing baselines and overlapping byte ranges fail closed', async () => {
  for (const header of ['tree 1 1 0', 'tree 9 3 0', 'tree 4 4 4', 'tree 3 -1 1', 'bad']) {
    const server = new OnDeviceServer({});
    if (header !== 'tree 1 1 0') server.tree = { revision: 3, data: Buffer.from('abcde') };
    server.cmd = async () => ({ body: Buffer.from(header + '\n') });
    await assert.rejects(server.snapshotXml(), /invalid tree/);
  }
});

test('identical reads isolate returned nodes and preserve fresh evidence when attributes change', async () => {
  const { Device } = await import('../src/device.js');
  const { tree } = await import('./mock-adb.js');
  const d = new Device({ backend: 'shell' });
  let reads = 0;
  d._dump = async () => tree([{ text: 'same', enabled: ++reads < 3 }]);
  const first = await d.snapshot();
  first.items[0].bounds.x1 = 100;
  first.screen.w = 0;
  first.items[0].text = 'different';
  const second = await d.snapshot();
  assert.equal(second.items[0].bounds.x1, 0);
  assert.equal(second.screen.w, 1080);
  assert.equal(second.items[0].text, 'same');
  assert.equal((await d.snapshot()).items[0].enabled, false);
  assert.equal(reads, 3);
  await d.close();
  assert.equal(d._parsed, null);
});

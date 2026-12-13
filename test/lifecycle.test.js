import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { Device, OnDeviceServer, createMcpServer } from '../src/index.js';

function gate() {
  let release;
  const promise = new Promise(resolve => { release = resolve; });
  return { promise, release };
}

test('parallel startup is shared per device and close drains initialization', async t => {
  const original = OnDeviceServer.prototype.ensure;
  t.after(() => { OnDeviceServer.prototype.ensure = original; });
  const starts = [], closed = [];
  const ready = gate();
  OnDeviceServer.prototype.ensure = async function () {
    starts.push(this.d.serial);
    await ready.promise;
    this.close = async () => closed.push(this.d.serial);
  };
  const devices = ['a', 'b'].map(serial => new Device({ serial, backend: 'server', persistent: false }));
  const operations = devices.flatMap(d => Array.from({ length: 100 }, () => d._ensureServer()));
  const closing = devices.map(d => d.close());
  ready.release();
  await Promise.all([...operations, ...closing]);
  assert.deepEqual(starts.sort(), ['a', 'b']);
  assert.deepEqual(closed.sort(), ['a', 'b']);
  assert.ok(devices.every(d => !d.server));
});

test('failed startup closes the partial server and permits a retry', async t => {
  const original = OnDeviceServer.prototype.ensure;
  t.after(() => { OnDeviceServer.prototype.ensure = original; });
  let attempts = 0, closed = 0;
  OnDeviceServer.prototype.ensure = async function () {
    this.close = async () => { closed++; };
    if (++attempts === 1) throw new Error('startup failed');
  };
  const d = new Device({ backend: 'server', persistent: false, serverRetryCooldownMs: 0 });
  await assert.rejects(d._ensureServer(), /startup failed/);
  assert.equal(closed, 1);
  assert.equal(await d._ensureServer(), true);
  await d.close();
  assert.equal(closed, 2);
});

test('MCP EOF drains active calls and closes cached devices once', async t => {
  const original = Device.connect;
  t.after(() => { Device.connect = original; });
  const started = gate(), finish = gate(), events = [];
  Device.connect = async () => ({
    snapshot: async () => {
      started.release();
      await finish.promise;
      events.push('snapshot');
      return { text: 'done' };
    },
    close: async () => events.push('close'),
  });
  const input = new PassThrough(), output = new PassThrough();
  output.on('data', () => events.push('response'));
  const server = createMcpServer({ input, output });
  input.end(JSON.stringify({ id: 1, method: 'tools/call', params: { name: 'snapshot' } }) + '\n');
  await started.promise;
  const shutdown = server.close();
  finish.release();
  await shutdown;
  await server.close();
  assert.deepEqual(events, ['snapshot', 'response', 'close']);
});

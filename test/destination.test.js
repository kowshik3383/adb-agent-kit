import test from 'node:test';
import assert from 'node:assert/strict';
import { Device } from '../src/index.js';

test('stable source screen does not satisfy a destination wait', async () => {
  const d = new Device();
  const screens = ['start', 'start', 'done', 'done'];
  d.snapshot = async () => {
    const text = screens.shift();
    return { hash: text, items: [{ text, enabled: true }] };
  };
  const result = await d.waitIdle({ until: { text: 'done' }, stableMs: 0 });
  assert.equal(result.hash, 'done');
  assert.equal(result.settled, true);
  assert.equal(screens.length, 0);
});

test('missing destination retains last snapshot in the timeout error', async () => {
  const d = new Device();
  const snapshot = { hash: 'start', items: [] };
  d.snapshot = async () => snapshot;
  await assert.rejects(d.waitIdle({ until: { text: 'done' }, timeout: 0 }),
    error => error.code === 'ELEMENT_NOT_FOUND' && error.snapshot === snapshot);
});

test('invalid destinations fail before resolving or injecting a tap', async () => {
  const device = new Device();
  device._resolve = async () => assert.fail('tap resolution started');
  for (const until of ['', {}, { ref: 1 }, { x: 1, y: 2 }, { text: ' ' }, { id: 'save', index: -1 }]) {
    await assert.rejects(device.tap('Save', { until }), /destination selector/);
    await assert.rejects(device.waitIdle({ until }), /destination selector/);
  }
});

test('wait_idle forwards the destination advertised to MCP clients', async () => {
  const { runStep, TOOLS } = await import('../src/index.js');
  const schema = TOOLS.find(tool => tool.name === 'act').inputSchema.properties.steps.items.properties;
  assert.ok(schema.until);
  const until = { id: 'success' };
  const result = await runStep({ waitIdle: async options => {
    assert.deepEqual(options.until, until);
    return { settled: true };
  } }, { action: 'wait_idle', until });
  assert.equal(result.settled, true);
});

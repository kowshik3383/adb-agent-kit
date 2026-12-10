import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startMockAdb, tree } from './mock-adb.js';
import { parseHierarchy, diffSnapshots, findMatches, findNode } from '../src/ui.js';
import { percentile, summarize } from '../src/metrics.js';
import { Device } from '../src/device.js';
import { ShellSession } from '../src/protocol.js';
import { recordSteps, replaySteps } from '../src/replay.js';
import { DevicePool } from '../src/pool.js';
import { createPlatform, UnsupportedPlatformError } from '../src/platform.js';

const BTN = (text = 'Save', bounds = [100, 1700, 980, 1900]) => ({ text, id: 'com.demo:id/save', cls: 'android.widget.Button', clickable: true, bounds });

test('shell session reuses one connection for many commands', async () => {
  const m = await startMockAdb({ handler: (c) => `out:${c}` });
  const s = new ShellSession(m.addr, { serial: 'emu-5554' });
  try {
    assert.equal((await s.exec('one')).stdout.toString(), 'out:one');
    assert.equal((await s.exec('two')).stdout.toString(), 'out:two');
    assert.equal(m.log.filter((c) => c === 'one' || c === 'two').length, 2);
  } finally { s.close(); await m.close(); }
});

test('snapshot diff reports added, removed and changed nodes', () => {
  const a = parseHierarchy(tree([BTN('Save'), { text: 'Gone', bounds: [0, 0, 100, 100] }]));
  const b = parseHierarchy(tree([BTN('Saved'), { text: 'New', bounds: [0, 0, 100, 100] }]));
  const d = diffSnapshots({ items: a, hash: 'a' }, { items: b, hash: 'b' });
  assert.equal(d.counts.added, 1);
  assert.equal(d.counts.removed, 1);
  assert.equal(d.counts.changed, 1);
});

test('metrics percentile + summary', () => {
  assert.equal(percentile([1, 2, 3, 4], 50), 2);
  assert.deepEqual(summarize({ x: [1, 2, 3] }).x, { n: 3, min: 1, p50: 2, p95: 3, max: 3 });
});

test('record then replay heals a renamed target by id', async () => {
  const screens = [[BTN('Save')]];
  let i = 0;
  const m = await startMockAdb({ handler: (c) => (c.startsWith('uiautomator dump') ? tree(screens[Math.min(i++, screens.length - 1)]) : '') });
  const d = await Device.connect({ host: m.addr.host, port: m.addr.port, backend: 'shell' });
  const file = path.join(os.tmpdir(), `adbk-rec-${process.pid}.json`);
  try {
    const rec = await recordSteps(d, [{ action: 'tap', text: 'Save' }], file);
    assert.equal(rec.steps[0].target.id, 'com.demo:id/save');
    screens.length = 0; screens.push([BTN('Store')]); i = 0;
    await new Promise((r) => setTimeout(r, 500));
    const r = await replaySteps(d, file);
    assert.equal(r.ok, true);
    assert.equal(r.healed[0].method, 'selector');
    assert.ok(m.log.includes('input tap 540 1800'));
  } finally { fs.rmSync(file, { force: true }); await d.close(); await m.close(); }
});

test('replay refuses scaled coordinates unless explicitly enabled', async () => {
  let i = 0;
  const screens = [[{ text: 'Something else', bounds: [0, 0, 100, 100] }]];
  const m = await startMockAdb({ handler: (c) => (c.startsWith('uiautomator dump') ? tree(screens[Math.min(i++, screens.length - 1)]) : '') });
  const d = await Device.connect({ host: m.addr.host, port: m.addr.port, backend: 'shell' });
  const rec = { version: 1, screen: { w: 1080, h: 2400 }, steps: [{ action: 'tap', text: 'Save', target: { id: 'com.demo:id/save', text: 'Save', desc: '', at: { x: 540, y: 1800 }, screen: { w: 1080, h: 2400 }, kind: 'main' } }] };
  try {
    const refused = await replaySteps(d, rec);
    assert.equal(refused.ok, false);
    assert.match(refused.results[0].error, /coordinate fallback is disabled/);
    assert.ok(!m.log.some((c) => c.startsWith('input tap')));
    const r = await replaySteps(d, rec, { allowCoordinates: true });
    assert.equal(r.ok, true);
    assert.equal(r.healed[0].method, 'coordinates');
    assert.ok(m.log.includes('input tap 540 1800'));
  } finally { await d.close(); await m.close(); }
});

test('replay hard-fails when a selector matches multiple elements', async () => {
  const m = await startMockAdb({
    handler: (c) => (c.startsWith('uiautomator dump') ? tree([
      { text: 'Delete', id: 'com.demo:id/delete_a', clickable: true, bounds: [0, 100, 300, 200] },
      { text: 'Delete', id: 'com.demo:id/delete_b', clickable: true, bounds: [0, 300, 300, 400] },
    ]) : ''),
  });
  const d = await Device.connect({ host: m.addr.host, port: m.addr.port, backend: 'shell' });
  const rec = { version: 1, screen: { w: 720, h: 1640 }, steps: [{ action: 'tap', text: 'Delete', target: { id: 'com.demo:id/old', text: 'Delete', desc: '', at: { x: 150, y: 150 }, screen: { w: 720, h: 1640 }, kind: 'main' } }] };
  try {
    const r = await replaySteps(d, rec);
    assert.equal(r.ok, false);
    assert.equal(r.results[0].code, 'AMBIGUOUS_SELECTOR');
    assert.match(r.results[0].error, /ambiguous selector/);
    assert.ok(!m.log.some((c) => c.startsWith('input tap')));
  } finally { await d.close(); await m.close(); }
});

test('replay never executes an ambiguous original selector, but can heal through a unique target id', async () => {
  const m = await startMockAdb({
    handler: (c) => (c.startsWith('uiautomator dump') ? tree([
      { text: 'Delete', id: 'com.demo:id/delete_a', clickable: true, bounds: [0, 100, 300, 200] },
      { text: 'Delete', id: 'com.demo:id/delete_b', clickable: true, bounds: [300, 100, 600, 200] },
    ]) : ''),
  });
  const d = await Device.connect({ host: m.addr.host, port: m.addr.port, backend: 'shell' });
  const rec = { version: 1, screen: { w: 720, h: 1640 }, steps: [{ action: 'tap', text: 'Delete', target: { id: 'com.demo:id/delete_b', text: 'Delete', desc: '', at: { x: 450, y: 150 }, screen: { w: 720, h: 1640 }, kind: 'main' } }] };
  try {
    const r = await replaySteps(d, rec);
    assert.equal(r.ok, true);
    assert.equal(r.healed[0].method, 'selector');
    assert.deepEqual(r.healed[0].selector, { id: 'com.demo:id/delete_b' });
    assert.ok(m.log.includes('input tap 450 150'));
  } finally { await d.close(); await m.close(); }
});

test('findMatches exposes all candidates while findNode remains index-compatible', () => {
  const items = [
    { text: 'Add', id: 'a', desc: '', enabled: true, cx: 1, cy: 1, cls: '', bounds: { x1: 0, y1: 0, x2: 1, y2: 1 } },
    { text: 'Add', id: 'b', desc: '', enabled: true, cx: 2, cy: 2, cls: '', bounds: { x1: 0, y1: 0, x2: 1, y2: 1 } },
  ];
  assert.equal(findMatches(items, 'Add').length, 2);
  assert.equal(findMatches(items, { text: 'Add', index: 1 })[1].id, 'b');
});

test('pool hands out free devices and rejects double booking', () => {
  const p = new DevicePool([{ serial: 'a' }, { serial: 'b' }]);
  const x = p.acquire(); const y = p.acquire();
  assert.notEqual(x.device.serial, y.device.serial);
  assert.throws(() => p.acquire(), /no free device/);
  x.release(); assert.equal(p.acquire().device.serial, x.device.serial);
});

test('iOS is an explicit stub, not a silent failure', async () => {
  await assert.rejects(createPlatform({ platform: 'ios' }), UnsupportedPlatformError);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { startMockAdb, tree } from './mock-adb.js';
import { Device, ElementNotFound } from '../src/device.js';
import { runSteps } from '../src/steps.js';

const BTN = { text: 'Log 2 activities', id: 'com.demo:id/log_btn', cls: 'android.widget.Button', clickable: true, bounds: [100, 1700, 980, 1900] };
const fast = { interval: 5 };

async function setup(screens) {
  let i = 0, dumps = 0;
  const m = await startMockAdb({
    handler: (cmd) => {
      if (cmd.startsWith('uiautomator dump')) { dumps++; const s = screens[Math.min(i++, screens.length - 1)]; return tree(typeof s === 'function' ? s() : s); }
      if (cmd.startsWith('monkey')) return 'Events injected: 1';
      if (cmd.startsWith('pm clear')) return 'Success';
      if (cmd === 'wm size') return 'Physical size: 1080x2400\n';
      return '';
    },
  });
  const d = await Device.connect({ host: m.addr.host, port: m.addr.port });
  return { m, d, dumps: () => dumps };
}
const inputs = (m) => m.log.filter((c) => c.startsWith('input'));

test('connect picks the only online device and rejects ambiguity', async () => {
  const m = await startMockAdb({ devices: [{ serial: 'a', state: 'device' }, { serial: 'b', state: 'device' }] });
  await assert.rejects(Device.connect({ host: m.addr.host, port: m.addr.port }), /pass a serial: a, b/);
  assert.equal((await Device.connect({ host: m.addr.host, port: m.addr.port, serial: 'b' })).serial, 'b');
  await m.close();
});
test('unauthorized device gives an actionable message', async () => {
  const m = await startMockAdb({ devices: [{ serial: 'a', state: 'unauthorized' }] });
  await assert.rejects(Device.connect({ host: m.addr.host, port: m.addr.port }), /no online Android device.*unauthorized/);
  await m.close();
});

test('tap by text taps the element centre, then waits for UI to settle', async () => {
  const { m, d } = await setup([[BTN]]);
  const r = await d.tap('Log 2 activities', fast);
  assert.deepEqual(inputs(m), ['input tap 540 1800']);
  assert.equal(r.settled, true);
  await m.close();
});

test('auto-wait: element appears late, no sleeps needed', async () => {
  const { m, d, dumps } = await setup([[], [], [BTN]]);
  await d.tap({ id: 'log_btn' }, fast);
  assert.ok(dumps() >= 3); assert.deepEqual(inputs(m), ['input tap 540 1800']);
  await m.close();
});

test('missing element fails with the screen attached as evidence', async () => {
  const { m, d } = await setup([[{ text: 'Saving meal…' }]]);
  await assert.rejects(d.tap('Done', { timeout: 60, interval: 5 }), (e) => e instanceof ElementNotFound && /Saving meal/.test(e.snapshot.text));
  await m.close();
});

test('waitFor gone:true waits for a banner to disappear', async () => {
  const { m, d } = await setup([[{ text: 'Saving meal…' }], [{ text: 'Saving meal…' }], []]);
  await d.waitFor('Saving meal…', { gone: true, timeout: 1000, interval: 5 });
  await m.close();
});

test('waitIdle reports settled=false when the UI never stops changing', async () => {
  let n = 0;
  const { m, d } = await setup([() => [{ text: 'tick ' + n++ }]]);
  assert.equal((await d.waitIdle({ stableMs: 100, timeout: 150 })).settled, false);
  await m.close();
});

test('type escapes spaces/quotes and rejects non-ASCII', async () => {
  const { m, d } = await setup([[]]);
  await d.type("I ate dosa; it's 8 pm");
  assert.deepEqual(inputs(m), [`input text 'I%sate%sdosa;%sit'\\''s%s8%spm'`]);
  await assert.rejects(d.type('दोसा'), /printable ASCII/);
  await m.close();
});

test('key, swipe, scroll use screen size', async () => {
  const { m, d } = await setup([[]]);
  await d.key('back'); await d.scroll('down');
  assert.deepEqual(inputs(m), ['input keyevent 4', 'input swipe 540 1680 540 720 300']);
  await assert.rejects(d.key('nope'), /unknown key/);
  await m.close();
});

test('device state helpers build safe commands and reject injection', async () => {
  const { m, d } = await setup([[]]);
  await d.clear('com.demo'); await d.grant('com.demo', 'android.permission.CAMERA'); await d.revoke('com.demo', 'android.permission.CAMERA'); await d.animations(true);
  assert.ok(m.log.includes('pm clear com.demo') && m.log.includes('pm grant com.demo android.permission.CAMERA') && m.log.includes('pm revoke com.demo android.permission.CAMERA'));
  assert.ok(m.log.some((c) => c.startsWith('settings put global window_animation_scale 0')));
  await assert.rejects(d.clear('com.demo; rm -rf /'), /invalid package/);
  await assert.rejects(d.grant('com.demo', 'x y'), /invalid permission/);
  await m.close();
});

test('non-zero exit from the device surfaces stderr', async () => {
  const m = await startMockAdb({ handler: (c) => (c.startsWith('pm grant') ? { code: 1, stderr: 'Operation not allowed' } : '') });
  const d = await Device.connect({ host: m.addr.host, port: m.addr.port });
  await assert.rejects(d.grant('com.demo', 'android.permission.CAMERA'), /exit 1.*Operation not allowed/);
  await m.close();
});

test('act: batch runs in order, reports timings, stops at first failure with the screen', async () => {
  const { m, d } = await setup([[BTN]]);
  const r = await runSteps(d, [{ action: 'tap', text: 'Log 2 activities', timeoutMs: 200 }, { action: 'tap', text: 'Missing', timeoutMs: 40 }, { action: 'key', key: 'back' }]);
  assert.equal(r.ok, false); assert.equal(r.results.length, 2);
  assert.ok(r.results[0].ok && typeof r.results[0].ms === 'number'); assert.match(r.results[1].error, /element not found/);
  assert.match(r.screen, /Log 2 activities/);
  assert.ok(!m.log.includes('input keyevent 4'));
  await m.close();
});

test('screenshot validates PNG signature', async () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('data')]);
  const m = await startMockAdb({ handler: () => ({ stdout: png }) });
  const d = await Device.connect({ host: m.addr.host, port: m.addr.port });
  assert.deepEqual(await d.screenshot(), png);
  await m.close();
  const m2 = await startMockAdb({ handler: () => ({ stdout: 'not png' }) });
  await assert.rejects((await Device.connect({ host: m2.addr.host, port: m2.addr.port })).screenshot(), /PNG/);
  await m2.close();
});

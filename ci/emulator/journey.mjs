import assert from 'node:assert/strict';
import { Device, diffSnapshots, recordSteps, replaySteps, runSteps } from '../../src/index.js';

const serial = process.env.ANDROID_SERIAL;
assert.equal(serial, 'emulator-5554');
const pkg = 'io.adbk.smoke', permission = 'android.permission.CAMERA';
const device = await Device.connect({ serial, backend: 'server' });
const start = () => device.runOk('am start -W -n io.adbk.smoke/.JourneyActivity');
const wait = text => device.waitFor({ text }, { timeout: 10000 });
try {
  await device.clear(pkg);
  await device.grant(pkg, permission);
  await start();
  await wait('Permission granted');
  await device.revoke(pkg, permission);
  await device.runOk('am force-stop io.adbk.smoke');
  await start();
  await wait('Permission denied');
  await device.tap('Sign in', { until: 'Invalid name' });
  await device.type('東京', { into: { desc: 'Demo name' } });
  assert.ok((await device.snapshot()).items.some(n => n.focused && n.cls.endsWith("EditText")));
  await wait('東京');
  await device.tap('Sign in', { until: 'Welcome 東京', settleTimeout: 10000 });
  const home = await device.snapshot();
  assert.equal(home.items.filter(item => item.text === 'Select').length, 2);
  const failure = await runSteps(device, [{ action: 'assert_text', text: 'unexpected value' }]);
  assert.equal(failure.ok, false);
  assert.match(failure.screen, /Welcome/);
  const ambiguous = await replaySteps(device, { steps: [
    { action: 'tap', text: 'Select', target: { text: 'Select' } },
  ] });
  assert.equal(ambiguous.ok, false);
  assert.equal(ambiguous.results[0].code, 'AMBIGUOUS_SELECTOR');
  await wait('Welcome 東京');
  const recorded = await recordSteps(device, [{ action: 'tap', desc: 'Choice Two' }]);
  assert.equal(recorded.ok, true);
  await wait('Selected Two');
  await device.tap({ desc: 'Choice One' });
  await wait('Selected One');
  recorded.steps[0].desc = 'Obsolete description';
  const healed = await replaySteps(device, recorded);
  assert.equal(healed.ok, true);
  assert.equal(healed.healed.length, 1);
  await wait('Selected Two');
  const changed = await device.observe();
  assert.equal(changed.via, 'server');
  assert.equal(diffSnapshots(home, changed).same, false);
  await device.doubleTap('Increment');
  await wait('Count 2');
  await device.longPress('Increment', { ms: 900 });
  await wait('Counter reset');
  const target = await wait('Increment');
  const point = { x: target.cx, y: target.cy };
  const server = device.server;
  for (let i = 1; i <= 500; i++) {
    await device.tap(point, { settle: false });
    const snap = await device.waitFor({ text: 'Count ' + i });
    assert.equal(snap.text, 'Count ' + i);
    assert.equal(device.server, server);
    assert.equal(server.waiters.length, 0);
  }
  console.log('Verified 500 taps and 500 matching reads on API 34');
  await device.tap('Open page', { until: 'Page offline', settleTimeout: 15000 });
  await wait('Page offline');
  const page = await device.snapshot();
  console.log('Offline page loaded, article exposed by accessibility:', page.items.some(n => n.text === 'Fixture article'));
} finally {
  await device.close();
}

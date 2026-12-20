import { waitForWord } from './visual.mjs';
import { acquireDeviceLock } from '../../src/device-lock.js';
import assert from 'node:assert/strict';
import { Device, diffSnapshots, recordSteps, replaySteps, runSteps } from '../../src/index.js';

const serial = process.env.ANDROID_SERIAL;
assert.equal(serial, 'emulator-5554');
const pkg = 'io.adbk.smoke', permission = 'android.permission.CAMERA';
const device = await Device.connect({ serial, backend: 'server' });
// am start -W can block on activity-manager timing even after dispatch.
// Verify the launch command and wait for this activity's specific UI below.
const start = async (extra = '') => {
  const result = await device.runOk('am start -n io.adbk.smoke/.JourneyActivity' + extra);
  assert.doesNotMatch(result.stdout + result.stderr, /Error:|Exception/);
  const deadline = Date.now() + 60000;
  let focus = '';
  do {
    focus = (await device.run('dumpsys window | grep mCurrentFocus')).stdout;
    if (focus.includes('io.adbk.smoke/') && focus.includes('JourneyActivity')) return;
    await new Promise(resolve => setTimeout(resolve, 150));
  } while (Date.now() < deadline);
  console.log((await device.run('logcat -d -t 120 ActivityTaskManager:I ActivityManager:I AndroidRuntime:E "*:S"')).stdout);
  assert.fail('JourneyActivity never took window focus: ' + focus);
};
const wait = text => device.waitFor({ text }, { timeout: 10000 });
try {
  // Smoke ends with the input field focused. Finish its task and wait for
  // the launcher before clearing app data and changing runtime permissions.
  await device.runOk('am force-stop io.adbk.smoke');
  await device.runOk('am start -W -a android.intent.action.MAIN -c android.intent.category.HOME');
  console.log('Fixture clear');
  await device.clear(pkg);
  await device.runOk('am wait-for-broadcast-idle');
  console.log('Fixture grant');
  await device.grant(pkg, permission);
  await device.runOk("am wait-for-broadcast-idle");
  console.log('Launch JourneyActivity');
  await start();
  await wait('Permission granted');
  const rival = await Device.connect({ serial, backend: 'server' });
  try {
    await assert.rejects(rival.snapshot(), { code: 'SERVER_BUSY' });
    // A second host does not see the process-local listener.
    await assert.rejects(acquireDeviceLock(rival), { code: 'SERVER_BUSY' });
    assert.equal((await device.snapshot()).via, 'server');
  } finally { await rival.close(); }
  const lost = device.server;
  const closed = new Promise(resolve => lost.sock.once('close', resolve));
  lost.sock.destroy();
  await closed;
  assert.equal((await device.snapshot()).via, 'server');
  assert.notEqual(device.server, lost);
  assert.equal(lost.localPort, null);
  console.log('Verified exclusive ownership and recovery after transport loss');
  console.log('Fixture revoke');
  await device.revoke(pkg, permission);
  await device.runOk('am force-stop io.adbk.smoke');
  console.log('Launch JourneyActivity');
  await start();
  await wait('Permission denied');
  await device.tap('Request camera', { until: { id: 'permission_deny_button' }, settleTimeout: 10000 });
  const deny = await device.waitFor({ id: 'permission_deny_button' });
  assert.match(deny.pkg, /^com\.(android|google\.android)\.permissioncontroller$/);
  await device.tap({ id: deny.id }, { until: 'Dialog denied', settleTimeout: 10000 });
  await device.tap('Sign in', { until: 'Invalid name' });
  await device.type('東x京', { into: { desc: 'Demo name' } });
  assert.ok((await device.snapshot()).items.some(n => n.focused && n.cls.endsWith("EditText")));
  await wait('東x京');
  await device.key(123); // KEYCODE_MOVE_END
  await device.key('dpad_left');
  await device.key('backspace');
  await wait('東京');
  console.log('Verified Android permission denial and cursor editing');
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
  for (let i = 501; i <= 600; i++) {
    const text = 'Count ' + i;
    const start = performance.now(), cpu = process.cpuUsage();
    const result = await device.tap(point, { until: { text }, stableMs: 40 });
    const elapsed = performance.now() - start, used = process.cpuUsage(cpu);
    assert.equal(result.settled, true);
    assert.ok(device._last.items.some(item => item.text === text));
    assert.equal(device.server, server);
    console.log('COUNTER_RESULT ' + JSON.stringify([i, elapsed, used.user + used.system, process.memoryUsage.rss()]));
  }
  console.log('Verified 500 taps and 500 matching reads on API 34');
  await device.tap('Open page', { until: 'Page offline', settleTimeout: 15000 });
  await wait('Page offline');
  await device.waitFor({ text: 'Fixture article' }, { timeout: 15000 });
  const page = await device.snapshot();
  assert.ok(page.items.some(n => n.text === 'Fixture article'), 'expected native WebView accessibility on API 34');
  console.log('Offline page loaded, article exposed by accessibility:', page.items.some(n => n.text === 'Fixture article'));
  await device.runOk('am force-stop io.adbk.smoke');
  await start(' --ez canvas true');
  const deadline = Date.now() + 15000;
  let canvas;
  do {
    if (canvas) await new Promise(resolve => setTimeout(resolve, 100));
    canvas = await device.snapshot();
  } while ((canvas.app !== pkg || canvas.items.some(n => n.text || n.desc)) && Date.now() < deadline);
  assert.equal(canvas.app, pkg);
  assert.equal(canvas.ocr, undefined);
  const visual = await waitForWord(device, pkg, 'Continue');
  assert.ok(visual.ocr?.words.some(word => word.text === 'Continue'), visual.text);
  assert.ok(!visual.items.some(n => n.text === 'Continue'));
  console.log('Verified opt-in local OCR on unlabeled Canvas');
} finally {
  await device.close();
}

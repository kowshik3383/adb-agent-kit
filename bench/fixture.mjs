import { journey } from './journey.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Device, parseHierarchy, percentile } from '../src/index.js';

const [tool, count = '100'] = process.argv.slice(2);
const iterations = Number(count);
const optimized = process.env.VERIFIED_JOURNEY === 'true';
if (optimized) assert.equal(tool, 'kit');
const serial = process.env.ANDROID_SERIAL;
assert.match(serial ?? '', /^emulator-\d+$/);
assert.ok(Number.isInteger(iterations) && iterations > 0 && iterations <= 100, 'iterations must be an integer from 1 to 100');
assert.ok(['kit', 'adb', 'appium', 'maestro'].includes(tool));
const run = (bin, ...args) => execFileSync(bin, args, { timeout: 90000, maxBuffer: 16000000 });
const adb = (...args) => run('adb', '-s', serial, ...args);
const shell = (...args) => String(adb('shell', ...args)).trim();
const pkg = 'io.adbk.smoke';
const ready = 'Fixture ready', done = 'Fixture confirmed', button = 'CONFIRM FIXTURE';
const field = 'Fixture input', row = 'Fixture row 0';
const env = {
  protocol: optimized ? 'verified-kit' : process.env.MATCHED_SIZE ? "matched-flow" : "per-step", tool, serial, iterations, operations: journey.length, node: process.version, sha: String(run('git', 'rev-parse', 'HEAD')).trim(),
  api: shell('getprop', 'ro.build.version.sdk'), android: shell('getprop', 'ro.build.version.release'),
  build: shell('getprop', 'ro.build.fingerprint'), size: shell('wm', 'size'), density: shell('wm', 'density'),
  adb: String(run('adb', 'version')).split('\n')[0],
};
assert.match(env.size, /1080x2400$/);
const tmp = mkdtempSync(join(tmpdir(), 'fixture-'));
async function wait(get, check) {
  const deadline = Date.now() + 15000;
  do {
    const value = await get();
    if (check(value)) return value;
    await new Promise(resolve => setTimeout(resolve, 100));
  } while (Date.now() < deadline);
  throw new Error('fixture condition timed out');
}
const visible = text => items => items.some(item => item.text === text);
const rawXml = () => shell('uiautomator dump /data/local/tmp/fixture.xml >/dev/null && cat /data/local/tmp/fixture.xml');
const nodes = () => parseHierarchy(rawXml());
const observations = [];
function observe(text) {
  assert.ok(text.includes(ready));
  observations.push(text);
}
const tap = item => shell('input', 'tap', String(item.cx), String(item.cy));
const raw = {
  launch: async () => { shell('am', 'start', '-W', '-n', pkg + '/.MainActivity'); await wait(nodes, visible(ready)); },
  hierarchy: () => {
    const xml = rawXml();
    assert.ok(visible(ready)(parseHierarchy(xml)));
    observe(xml);
  },
  lookup: () => assert.ok(visible(button)(nodes())),
  tap: async () => { tap(nodes().find(x => x.text === button)); await wait(nodes, visible(done)); },
  input: async () => {
    tap(nodes().find(x => x.desc === field));
    shell('input', 'text', 'hello');
    await wait(nodes, visible('hello'));
  },
  screenshot: () => adb('exec-out', 'screencap', '-p'),
  scroll: async () => {
    assert.ok(visible(row)(nodes()));
    shell('input', 'swipe', '540', '1680', '540', '720', '300');
    await wait(nodes, items => visible(done)(items) && !visible(row)(items));
  },
};

let device, session = '';
const kit = {
  launch: async () => {
    device ??= await Device.connect({ serial, backend: 'server' });
    if (optimized) await device.runOk('am start -n io.adbk.smoke/.MainActivity');
    else await device.launch(pkg);
    await device.waitFor({ text: ready }, { interval: optimized ? 40 : 150 });
    if (optimized) assert.equal(device._last.app, pkg);
  },
  hierarchy: async () => {
    const snap = await device.snapshot();
    assert.equal(snap.via, 'server');
    assert.ok(visible(ready)(snap.items));
    observe(snap.text);
  },
  lookup: () => device.waitFor({ text: button }),
  tap: async () => {
    const result = await device.tap({ text: button }, {
      until: { text: done }, settleTimeout: 15000, stableMs: optimized ? 40 : undefined,
    });
    if (optimized) {
      assert.ok(result.settled);
      assert.ok(visible(done)(device._last.items));
    }
  },
  input: async () => {
    await device.type('hello', { into: { desc: field }, settle: !optimized });
    await device.waitFor({ text: 'hello' });
  },
  screenshot: () => device.screenshot(),
  scroll: async () => {
    await device.waitFor({ text: row });
    await device.swipe(540, 1680, 540, 720, 300);
    await device.waitFor({ text: row }, { gone: true });
    await device.waitFor({ text: done });
  },
};

async function request(path, body, method = body ? 'POST' : 'GET') {
  const response = await fetch('http://127.0.0.1:4723' + session + path, {
    method, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(90000),
  });
  const { value } = await response.json();
  if (!response.ok) throw new Error(value.message.slice(0, 300));
  return value;
}
const find = text => request('/elements', { using: '-android uiautomator', value: 'new UiSelector().text("' + text + '")' });
const element = async text => Object.values((await wait(() => find(text), a => a.length > 0))[0])[0];
const appium = {
  launch: async () => {
    if (!session) {
      const result = await request('/session', { capabilities: { alwaysMatch: {
        platformName: 'Android', 'appium:automationName': 'UiAutomator2', 'appium:udid': serial,
        'appium:noReset': true, 'appium:newCommandTimeout': 180,
      } } });
      session = '/session/' + result.sessionId;
    }
    await request('/appium/device/activate_app', { appId: pkg });
    await element(ready);
  },
  hierarchy: async () => observe(await request('/source')),
  lookup: () => element(button),
  tap: async () => { await request('/element/' + await element(button) + '/click', {}); await element(done); },
  input: async () => {
    const el = await request('/element', { using: 'accessibility id', value: field });
    await request('/element/' + Object.values(el)[0] + '/value', { text: 'hello' });
    await element('hello');
  },
  screenshot: async () => Buffer.from(await request('/screenshot'), 'base64'),
  scroll: async () => {
    await element(row);
    await request('/actions', { actions: [{ type: 'pointer', id: 'finger', parameters: { pointerType: 'touch' }, actions: [
      { type: 'pointerMove', duration: 0, x: 540, y: 1680 }, { type: 'pointerDown', button: 0 },
      { type: 'pointerMove', duration: 300, x: 540, y: 720 }, { type: 'pointerUp', button: 0 },
    ] }] });
    await wait(() => find(row), a => a.length === 0);
    await element(done);
  },
};

function flow(...commands) {
  const file = join(tmp, 'flow.yaml');
  writeFileSync(file, 'appId: ' + pkg + '\n---\n' + commands.map(c => '- ' + JSON.stringify(c)).join('\n'));
  run('maestro', '--device', serial, 'test', file);
}
const maestro = {
  launch: () => flow('launchApp', { assertVisible: ready }),
  hierarchy: () => observe(String(run('maestro', '--device', serial, 'hierarchy'))),
  lookup: () => flow({ assertVisible: button }),
  tap: () => flow({ tapOn: button }, { assertVisible: done }),
  input: () => flow({ tapOn: field }, { inputText: 'hello' }, { assertVisible: 'hello' }),
  screenshot: () => {
    rmSync(join(tmp, 'capture.png'), { force: true });
    flow({ takeScreenshot: join(tmp, 'capture') });
    return readFileSync(join(tmp, 'capture.png'));
  },
  scroll: () => flow({ assertVisible: row }, { swipe: { start: '50%,70%', end: '50%,30%', duration: 300 } },
    { assertNotVisible: row }, { assertVisible: done }),
};
function singleFlow() {
  const captures = [];
  const commands = journey.flatMap(op => {
    if (op === 'screenshot') {
      const path = join(tmp, 'capture-' + captures.length);
      rmSync(path + '.png', { force: true });
      captures.push(path + '.png');
      return [{ takeScreenshot: path }];
    }
    return {
      launch: ['launchApp', { assertVisible: ready }],
      lookup: [{ assertVisible: button }],
      tap: [{ tapOn: button }, { assertVisible: done }],
      scroll: [{ assertVisible: row }, { swipe: { start: '50%,70%', end: '50%,30%', duration: 300 } },
        { assertNotVisible: row }, { assertVisible: done }],
      input: [{ tapOn: field }, { inputText: 'hello' }, { assertVisible: 'hello' }],
    }[op];
  });
  flow(...commands);
  for (const file of captures) {
    const png = readFileSync(file);
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(png.readUInt32BE(16), 1080);
  }
}
const driver = { kit, adb: raw, appium, maestro }[tool];
const samples = [];
async function measure(iteration, op, action) {
  const cpu = process.cpuUsage(), start = performance.now();
  let error = null;
  try {
    const result = await action();
    if (op === 'screenshot') {
      assert.equal(result.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
      assert.equal(result.readUInt32BE(16), 1080);
    }
  } catch (e) {
    error = e.message.slice(0, 250);
    throw e;
  } finally {
    const ms = performance.now() - start, used = process.cpuUsage(cpu);
    samples.push({ iteration, op, ms, cpuUs: used.user + used.system, rss: process.memoryUsage.rss(), error });
  }
}
try {
  env.version = tool === 'kit' ? env.sha : tool === 'adb' ? env.adb : String(run(tool, '--version')).trim();
  for (let i = 0; i < iterations; i++) {
    shell('am', 'force-stop', pkg);
    try {
      await measure(i, 'journey', async () => {
        if (process.env.MATCHED_SIZE && tool === 'maestro') return singleFlow();
        for (const op of journey) {
          await measure(i, op, driver[op]);
        }
      });
    } catch { /* retain failed samples and continue with a clean launch */ }
  }
} catch (e) {
  env.blocker = e.message.slice(0, 250);
} finally {
  const summary = [];
  for (const op of new Set(samples.map(row => row.op))) {
    for (const cold of [true, false]) {
      const rows = samples.filter(r => r.op === op && (r.iteration === 0) === cold);
      const ok = rows.filter(r => !r.error);
      if (rows.length) summary.push({ op, cold, n: rows.length, failures: rows.length - ok.length,
        ms: [50, 95, 99].map(p => percentile(ok.map(r => r.ms), p)) });
    }
  }
  if (process.env.ADBK_OBSERVATIONS) {
    writeFileSync(process.env.ADBK_OBSERVATIONS, JSON.stringify(observations), { mode: 0o600 });
  }
  console.log('FIXTURE_RESULT ' + JSON.stringify({ env, summary, samples }));
  await device?.close();
  if (session) await request('', undefined, 'DELETE');
  rmSync(tmp, { recursive: true, force: true });
}
if (env.blocker || samples.some(s => s.error)) process.exitCode = 1;

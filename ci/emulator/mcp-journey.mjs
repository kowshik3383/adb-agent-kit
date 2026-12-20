import { spawn, execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { percentile } from '../../src/index.js';

const serial = process.env.ANDROID_SERIAL;
assert.equal(serial, 'emulator-5554');
assert.equal(process.env.GITHUB_ACTIONS, 'true');
const shell = (...args) => execFileSync('adb', ['-s', serial, 'shell', ...args], { encoding: 'utf8', timeout: 20000 }).trim();
assert.equal(shell('getprop', 'ro.kernel.qemu'), '1');
const child = spawn(process.execPath, ['bin/adb-agent-mcp.js'], {
  env: { ...process.env, ADBK_BACKEND: 'server', ADBK_DISABLE_FILE_PATHS: '1' },
  stdio: ['pipe', 'pipe', 'inherit'],
});
const exit = once(child, 'exit');
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
let id = 0;
async function rpc(method, params) {
  const start = performance.now();
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n');
  const line = await lines.next();
  assert.ok(!line.done);
  const msg = JSON.parse(line.value);
  assert.equal(msg.id, id);
  assert.ok(!msg.error && !msg.result.isError, method + ' failed');
  return { text: msg.result.content?.[0].text, ms: performance.now() - start };
}
const call = (name, args = {}) => rpc('tools/call', { name, arguments: { serial, ...args } });
const measurements = { journey: [], snapshot: [], signIn: [], select: [], openPage: [] };
try {
  await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'fixture', version: '1' } });
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  for (let i = 0; i < 11; i++) {
    shell('am', 'force-stop', 'io.adbk.smoke');
    shell('am', 'start', '-W', '-n', 'io.adbk.smoke/.JourneyActivity');
    const t = performance.now();
    const initial = await call('snapshot');
    assert.match(initial.text, /Sign in/);
    const login = await call('act', { steps: [
      { action: 'type', value: '東京', into: { desc: 'Demo name' } },
      { action: 'tap', text: 'Sign in', until: 'Welcome 東京', settleTimeout: 10000 },
    ] });
    assert.doesNotMatch(login.text, /東京/);
    const selected = await call('act', { steps: [{ action: 'tap', desc: 'Choice Two', until: 'Selected Two' }] });
    assert.match(selected.text, /Selected Two/);
    const page = await call('act', { steps: [{ action: 'tap', text: 'Open page', until: 'Page offline', settleTimeout: 15000 }] });
    const end = await call('snapshot');
    assert.match(end.text, /Page offline/);
    const sample = { journey: performance.now() - t, snapshot: initial.ms, signIn: login.ms, select: selected.ms, openPage: page.ms };
    console.log('MCP_SAMPLE ' + JSON.stringify({ i, ...sample }));
    if (i) for (const key of Object.keys(sample)) measurements[key].push(sample[key]);
  }
  for (const [op, rows] of Object.entries(measurements)) {
    console.log('MCP_RESULT ' + JSON.stringify({ op, n: rows.length, p50: percentile(rows, 50), p95: percentile(rows, 95) }));
  }
} finally {
  child.stdin.end();
  assert.equal((await exit)[0], 0);
}

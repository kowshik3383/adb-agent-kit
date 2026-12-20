import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { startMockAdb, tree } from './mock-adb.js';

const BTN = { text: 'Log 2 activities', id: 'com.demo:id/log_btn', cls: 'android.widget.Button', clickable: true, bounds: [100, 1700, 980, 1900] };

test('MCP server: initialize, list tools, act, snapshot, error evidence', { timeout: 30000 }, async t => {
  const m = await startMockAdb({ handler: (c) => (c.startsWith('uiautomator dump') ? tree([BTN]) : '') });
  const p = spawn('node', ['bin/adb-agent-mcp.js'], { env: { ...process.env, ADBK_DISABLE_FILE_PATHS: '1', ANDROID_ADB_SERVER_PORT: String(m.port) }, stdio: ['pipe', 'pipe', 'inherit'] });
  const exited = new Promise(resolve => p.once('exit', resolve));
  t.after(async () => {
    if (p.exitCode === null && p.signalCode === null) p.kill();
    await m.close();
  });
  const rl = readline.createInterface({ input: p.stdout }); const waiting = new Map();
  rl.on('line', (l) => { const msg = JSON.parse(l); waiting.get(msg.id)?.(msg); waiting.delete(msg.id); });
  let id = 0;
  const rpc = (method, params) => new Promise((res) => { const i = ++id; waiting.set(i, res); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: i, method, params }) + '\n'); });

  const init = await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '0' } });
  assert.equal(init.result.serverInfo.name, 'adb-agent-kit');
  p.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');

  const listed = (await rpc('tools/list')).result.tools;
  const tools = listed.map((t) => t.name);
  assert.deepEqual(tools, ['list_devices', 'snapshot', 'act', 'screenshot', 'device_info', 'controls', 'record', 'replay']);
  assert.equal(listed.find((t) => t.name === 'replay').inputSchema.properties.allowCoordinates.type, 'boolean');

  const invalid = await rpc('tools/call', { name: 'act', arguments: {
    steps: [{ action: 'back' }, { action: 'type', value: { private: 'do not echo' } }],
  } });
  assert.equal(invalid.result.isError, true);
  assert.doesNotMatch(invalid.result.content[0].text, /do not echo/);
  assert.deepEqual(m.log, []);

  const path = 'private.png';
  const steps = [{ action: 'screenshot', path }];
  for (const [name, args] of [
    ['screenshot', { path }], ['act', { steps }], ['record', { path, steps }],
    ['replay', { path }], ['replay', { recording: { steps } }],
  ]) {
    const denied = await rpc('tools/call', { name, arguments: args });
    assert.equal(denied.result.isError, true);
    assert.match(denied.result.content[0].text, /File paths disabled by host/);
    assert.deepEqual(m.log, []);
  }

  const snap = (await rpc('tools/call', { name: 'snapshot', arguments: {} })).result;
  assert.match(snap.content[0].text, /button "Log 2 activities" #log_btn \{tap\} @540,1800/);

  const ok = (await rpc('tools/call', { name: 'act', arguments: { steps: [{ action: 'tap', text: 'Log 2 activities' }] } })).result;
  assert.ok(!ok.isError); assert.match(ok.content[0].text, /^OK\n1\. tap .*✓/); assert.ok(m.log.includes('input tap 540 1800'));

  const bad = (await rpc('tools/call', { name: 'act', arguments: { steps: [{ action: 'tap', text: 'Nope', timeoutMs: 50 }] } })).result;
  assert.equal(bad.isError, true); assert.match(bad.content[0].text, /FAILED[\s\S]*Screen:[\s\S]*Log 2 activities/);

  assert.equal((await rpc('nope')).error.code, -32601);
  p.stdin.end(); assert.equal(await exited, 0);
});

test('observation-only hosts hide and deny mutating tools before ADB access', async t => {
  const m = await startMockAdb({ handler: () => '' });
  t.after(() => m.close());
  const p = spawn(process.execPath, ['bin/adb-agent-mcp.js'], {
    env: { ...process.env, ANDROID_ADB_SERVER_PORT: String(m.port), ADBK_OBSERVE_ONLY: '1' },
  });
  const result = [];
  const exit = new Promise(resolve => p.once('exit', resolve));
  const lines = readline.createInterface({ input: p.stdout });
  lines.on('line', line => result.push(JSON.parse(line)));
  const blocked = ['act', 'controls', 'record', 'replay', 'screenshot'];
  p.stdin.end([JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'tools/list' }), ...blocked.map((name, i) =>
    JSON.stringify({ jsonrpc: '2.0', id: i+1, method: 'tools/call', params: { name, arguments: {} } }))].join('\n') + '\n');
  assert.equal(await exit, 0);
  assert.equal(result.length, 6);
  assert.deepEqual(result.find(r => !r.id).result.tools.map(tool => tool.name).sort(), ['device_info', 'list_devices', 'snapshot']);
  for (const msg of result.filter(r => r.id)) assert.match(msg.result.content[0].text, /Observation-only/);
  assert.deepEqual(m.log, []);
});

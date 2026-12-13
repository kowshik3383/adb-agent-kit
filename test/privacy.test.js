import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Device, formatResult, recordSteps, replaySteps } from '../src/index.js';
import { formatReplay } from '../src/replay.js';
import { toJsonReport, toJunitXml } from '../src/reporter.js';

const value = 'secret"東京\n123';
function destination(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-private-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'result');
}

test('reporters suppress typed data, error echoes, screen and healing details without mutating results', () => {
  const result = { results: [{ step: { action: 'type', value }, error: value, ms: 1 },
    { step: { action: 'tap', text: value }, detail: value, error: value, ms: 1 }],
    screen: value, diff: value, healed: [{ method: 'text', step: 1, selector: value }] };
  for (const format of [formatResult, formatReplay, toJsonReport, toJunitXml]) assert.doesNotMatch(format(result), /secret/);
  assert.equal(result.results[0].step.value, value);
});

test('stored recordings replace typed data with replay variables', async t => {
  const file = destination(t);
  const typed = [];
  const d = { type: async input => { typed.push(input); return { echo: input }; } };
  await recordSteps(d, [{ action: 'type', value }], file);
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /secret/);
  await assert.rejects(replaySteps(d, file), /missing replay variable/);
  await replaySteps(d, file, { vars: { input1: 'replacement' } });
  assert.deepEqual(typed, [value, 'replacement']);
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test('screenshot replacement is private and refuses symlink destinations', async t => {
  const file = destination(t);
  const d = new Device({ backend: 'shell' });
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  d.server = { screenshot: async () => png };
  fs.writeFileSync(file, 'old', { mode: 0o644 });
  await d.screenshot({ path: file });
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  fs.symlinkSync(file, file + '.link');
  await assert.rejects(d.screenshot({ path: file + '.link' }), /regular file/);
  assert.deepEqual(fs.readFileSync(file), png);
});

test('missing input variables fail before any earlier mutation', async () => {
  let calls = 0;
  const steps = [{ action: 'key', key: 'home' }, { action: 'type', value: '{{input2}}' }];
  await assert.rejects(replaySteps({ key: async () => { calls++; } }, { steps }), /missing replay variable/);
  assert.equal(calls, 0);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { toJsonReport, toJunitXml } from '../src/reporter.js';

test('toJsonReport and toJunitXml format pass and failure results', () => {
  const result = {
    ok: false,
    results: [
      { step: { action: 'tap' }, ok: true, ms: 120 },
      { step: { action: 'assert_text' }, ok: false, ms: 50, error: 'missing <Login> & "Retry"' },
    ],
  };
  const json = JSON.parse(toJsonReport(result));
  assert.equal(json.ok, false);
  assert.equal(json.total, 2);
  assert.equal(json.passed, 1);
  assert.equal(json.failed, 1);

  const xml = toJunitXml(result, { suiteName: 'smoke' });
  assert.match(xml, /<testsuite name="smoke" tests="2" failures="1" time="0\.170">/);
  assert.match(xml, /<failure message="missing &lt;Login&gt; &amp; &quot;Retry&quot;">/);
});

test('adb-agent CLI --help exits 0 and prints usage', () => {
  const out = execFileSync(process.execPath, ['bin/adb-agent.js', '--help'], { encoding: 'utf8' });
  assert.match(out, /Usage:/);
  assert.match(out, /adb-agent run <flow\.json>/);
});

test('TypeScript declarations file exists and exports Device and DevicePool', () => {
  const dts = fs.readFileSync('types/index.d.ts', 'utf8');
  assert.match(dts, /export class Device/);
  assert.match(dts, /export class DevicePool/);
  assert.match(dts, /export function replaySteps/);
});

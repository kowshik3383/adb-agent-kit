import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

test('published API 34 summary is reproducible from the raw samples', () => {
  const report = JSON.parse(readFileSync('bench/results/summary.json'));
  const generated = JSON.parse(execFileSync(process.execPath, ['bench/summarize.mjs']));
  assert.deepEqual(generated, report);
  assert.equal(report.runs.length, 10);
  for (const tool of ['adb', 'kit', 'appium', 'maestro']) {
    const rows = report.summary.filter(row => row.tool === tool);
    assert.equal(rows.length, 16);
    for (const row of rows) {
      const journeys = row.mode === 'cold' ? 10 : 90;
      assert.equal(row.attempts, row.op === 'hierarchy' ? 2 * journeys : journeys);
      assert.equal(row.failures, 0);
      assert.ok(row.ms[0] > 0 && row.ms[0] <= row.ms[1] && row.ms[1] <= row.ms[2]);
    }
  }
});

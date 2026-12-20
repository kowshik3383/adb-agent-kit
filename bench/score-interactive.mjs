import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { tasks } from './agent-tasks.mjs';

const rows = readFileSync(process.argv[2], 'utf8').trim().split('\n').map(line => JSON.parse(line));
assert.equal(rows.length, tasks.length);
const mode = rows[0].mode;
assert.ok(['interactive','assisted'].includes(mode));
const totals = { mode, matches: [], inputTokens: 0, outputTokens: 0, retries: 0, ms: 0 };
for (const task of tasks) {
  const row = rows.find(r => r.id === task.id);
  assert.equal(row?.mode, mode);
  for (const key of ['inputTokens', 'outputTokens', 'retries', 'ms']) {
    assert.ok(Number.isSafeInteger(row[key]) && row[key] >= 0);
    totals[key] += row[key];
  }
  if (!row.error && row.ms <= 120000 && row.app === 'io.adbk.smoke' &&
    task.expected.every(label => row.visible.includes(label))) totals.matches.push(task.id);
}
console.log(JSON.stringify(totals));

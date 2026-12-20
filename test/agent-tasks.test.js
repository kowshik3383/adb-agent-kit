import test from 'node:test';
import assert from 'node:assert/strict';
import { tasks, score } from '../bench/agent-tasks.mjs';

test('agent scorer requires one pair per task and verifies the final app and labels', () => {
  assert.equal(tasks.length, 30);
  const rows = tasks.flatMap(t => ['compact', 'xml'].map(mode => ({
    id: t.id, mode, visible: t.expected, app: 'io.adbk.smoke', inputTokens: 12, outputTokens: 5, retries: 1, ms: 20,
  })));
  rows[0].app = 'other';
  rows[1].visible = [];
  assert.deepEqual(score(rows).map(r => [r.completed, r.inputTokens, r.outputTokens, r.retries, r.ms]),
    [[29, 360, 150, 30, 600], [29, 360, 150, 30, 600]]);
  assert.throws(() => score(rows.slice(1)));
  assert.throws(() => score([...rows.slice(1), rows[1]]));
  rows[0].ms = -1;
  assert.throws(() => score(rows));
});

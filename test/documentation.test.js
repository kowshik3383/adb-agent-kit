import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { STEP_ACTIONS } from '../src/index.js';

test('verification documents link to local evidence and valid step examples', () => {
  for (const file of ['README.md', 'ROADMAP.md', 'AGENT_HANDOFF_AND_STATUS.md',
    'bench/README.md', 'bench/API34.md', 'bench/investigation.md', 'docs/compatibility.md']) {
    const content = readFileSync(file, 'utf8');
    for (const [, target] of content.matchAll(/\]\(([^)]+)\)/g)) {
      if (/^(https?:|#)/.test(target)) continue;
      assert.ok(existsSync(resolve(dirname(file), target.split('#')[0])), file + ' links to ' + target);
    }
    for (const [, source] of content.matchAll(/```json\n([\s\S]*?)\n```/g)) {
      const example = JSON.parse(source);
      for (const step of example.steps ?? []) assert.ok(STEP_ACTIONS.includes(step.action), step.action);
    }
  }
});

test('API 34 settling figures reproduce from the recorded samples', () => {
  const runs = JSON.parse(readFileSync('bench/results/settle-api34.json', 'utf8'));
  const report = readFileSync('bench/investigation.md', 'utf8');
  assert.equal(runs.length, 2);
  for (const run of runs) {
    assert.match(run.sha, /^[0-9a-f]{40}$/);
    assert.equal(run.api, 34);
    assert.equal(run.samples.length, 10);
    const rank = (key, p) => run.samples.map(s => s[key]).sort((a, b) => a - b)[Math.ceil(p * run.samples.length) - 1];
    assert.ok(report.includes([0.5, 0.95, 0.99].map(p => rank('ms', p).toFixed(2)).join('/')));
    for (const key of ['cpuUs', 'rss']) assert.ok(report.includes(rank(key, 0.5).toLocaleString('en-US')));
  }
  const dumps = runs.map(run => run.samples.reduce((count, s) => count + s.dumps, 0));
  assert.ok(report.includes('used ' + dumps[0] + ' dumps and event settling used ' + dumps[1]));
});

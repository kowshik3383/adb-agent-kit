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

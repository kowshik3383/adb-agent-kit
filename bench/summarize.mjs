import { readdirSync, readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { percentile } from '../src/metrics.js';

const folder = new URL('./results/api34/', import.meta.url);
const runs = readdirSync(folder).filter(name => name.endsWith('.json')).sort();
assert.ok(runs.length);
const byTool = new Map();
const configs = new Set();
for (const file of runs) {
  const batch = JSON.parse(readFileSync(new URL(file, folder)));
  const tools = new Set();
  for (const { env, samples } of batch) {
    assert.ok(!tools.has(env.tool));
    tools.add(env.tool);
    configs.add(JSON.stringify([env.sha, env.build, env.density, env.size, env.node, env.api]));
    assert.equal(samples.filter(s => s.op === 'journey').length, env.iterations);
    if (!byTool.has(env.tool)) byTool.set(env.tool, []);
    byTool.get(env.tool).push(...samples);
  }
  assert.deepEqual([...tools], ['adb', 'kit', 'appium', 'maestro']);
}
assert.equal(configs.size, 1, 'Do not pool different commits or device configurations');
const summary = [];
for (const [tool, samples] of byTool) {
  for (const op of new Set(samples.map(s => s.op))) {
    for (const mode of ['cold', 'warm']) {
      const rows = samples.filter(s => s.op === op && (s.iteration === 0) === (mode === 'cold'));
      const ok = rows.filter(s => !s.error);
      const q = key => [50, 95, 99].map(p => percentile(ok.map(s => s[key]), p));
      if (rows.length) summary.push({
        tool, op, mode, attempts: rows.length, failures: rows.length - ok.length,
        failureRate: 1 - ok.length / rows.length, ms: q('ms'), cpuUs: q('cpuUs'), rss: q('rss'),
      });
    }
  }
}
console.log(JSON.stringify({ runs, summary }, null, 2));

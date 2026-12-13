import { execFileSync } from 'node:child_process';
import os from 'node:os';
import assert from 'node:assert/strict';
import { parseHierarchy } from '../src/ui.js';
import { percentile } from '../src/metrics.js';
import { tree } from '../test/mock-adb.js';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
assert.equal(git('status', '--porcelain', '--', 'src', 'test/mock-adb.js'), '');
const sha = git('rev-parse', 'HEAD');
const rows = Array.from({ length: 500 }, (_, i) => ({
  text: i % 10 ? 'Row ' + i : '東京 & "quotes"\n' + i,
  id: 'demo:id/row_' + i, clickable: true, bounds: [0, i, 1080, i + 60],
}));
const xml = tree(rows);
const samples = [];
for (let i = 0; i <= 1000; i++) {
  const cpu = process.cpuUsage();
  const start = performance.now();
  const nodes = parseHierarchy(xml);
  const ms = performance.now() - start;
  const { user, system } = process.cpuUsage(cpu);
  assert.equal(nodes.length, rows.length + 1);
  for (const [index, row] of rows.entries()) {
    assert.equal(nodes[index + 1].text, row.text);
    assert.equal(nodes[index + 1].id, row.id);
  }
  samples.push({ ms, cpuUs: user + system, rss: process.memoryUsage.rss() });
}
const warm = samples.slice(1);
const summary = Object.fromEntries(['ms', 'cpuUs', 'rss'].map(key => [
  key, [50, 95, 99].map(p => percentile(warm.map(row => row[key]), p)),
]));
console.log(JSON.stringify({ sha, node: process.version, platform: os.platform(),
  cpu: os.cpus()[0].model, bytes: Buffer.byteLength(xml), failures: 0,
  cold: samples[0], warmP50P95P99: summary, warm }));

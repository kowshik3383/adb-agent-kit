import { execFileSync } from 'node:child_process';
import { Device } from '../src/index.js';
import assert from 'node:assert/strict';
const device = new Device({ backend: 'shell' });
const xml = '<hierarchy>' + Array.from({ length: 100 }, (_, i) =>
  '<node text="東京 ' + i + '" class="android.widget.TextView" package="demo" bounds="[0,0][100,200]"/>').join('') + '</hierarchy>';
const rows = [];
for (let i = 0; i < 101; i++) {
  const start = performance.now(), cpu = process.cpuUsage();
  const snap = device._snapshotFromXml(xml, 'server', Date.now());
  const ms = performance.now() - start, used = process.cpuUsage(cpu);
  assert.equal(snap.items[0].text, '東京 0');
  assert.equal(snap.items.length, 100);
  snap.items[0].text = 'changed';
  rows.push([ms, used.user + used.system, process.memoryUsage.rss()]);
}
console.log(JSON.stringify({ sha: String(execFileSync('git', ['rev-parse', 'HEAD'])).trim(), node: process.version, rows }));

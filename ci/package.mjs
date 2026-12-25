import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const cwd = mkdtempSync(join(tmpdir(), 'adbk-consumer-'));
const npm = (args, dir) => execFileSync(process.execPath, [process.env.npm_execpath, ...args], { cwd: dir, encoding: 'utf8' });
try {
  const [pack] = JSON.parse(npm(['pack', '--json', '--pack-destination', cwd]));
  const paths = pack.files.map(file => file.path);
  for (const file of ['bin/adb-agent.js', 'bin/adb-agent-mcp.js', 'bin/launcher.js', 'README.md', 'LICENSE']) {
    assert.ok(paths.includes(file), 'Missing ' + file);
  }
  assert.deepEqual(paths.filter(path => /^(src|test|ci|crates|target|node_modules|\.github)\//.test(path)), []);
  writeFileSync(join(cwd, 'package.json'), '{}');
  npm(['install', '--offline', '--ignore-scripts', '--no-audit', './' + pack.filename], cwd);
  const manifest = JSON.parse(readFileSync(join(cwd, 'node_modules/adb-agent-kit/package.json'), 'utf8'));
  for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
    assert.deepEqual(Object.keys(manifest[field] ?? {}), []);
  }
  console.log('Validated', paths.length, 'packed files and clean offline install');
} finally {
  rmSync(cwd, { recursive: true, force: true });
}

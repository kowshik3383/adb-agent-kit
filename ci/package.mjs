import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const cwd = mkdtempSync(join(tmpdir(), 'adbk-consumer-'));
const npm = (args, dir) => execFileSync(process.execPath, [process.env.npm_execpath, ...args], { cwd: dir, encoding: 'utf8' });
try {
  const [pack] = JSON.parse(npm(['pack', '--json', '--pack-destination', cwd]));
  const paths = pack.files.map(file => file.path);
  for (const file of ['types/index.d.ts', 'assets/adbk-server.jar', 'bin/adb-agent.js', 'bin/adb-agent-mcp.js']) {
    assert.ok(paths.includes(file), 'Missing ' + file);
  }
  assert.deepEqual(paths.filter(path => /^(test|ci|node_modules|\.github)\//.test(path)), []);
  writeFileSync(join(cwd, 'package.json'), '{}');
  npm(['install', '--offline', '--ignore-scripts', '--no-audit', './' + pack.filename], cwd);
  writeFileSync(join(cwd, 'check.mjs'), `
    import assert from 'node:assert/strict';
    import { readFileSync } from 'node:fs';
    import * as kit from 'adb-agent-kit';
    const manifest = JSON.parse(readFileSync('node_modules/adb-agent-kit/package.json'));
    for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
      assert.deepEqual(Object.keys(manifest[field] ?? {}), []);
    }
    for (const key of ['.', './mcp', './platform', './metrics', './pool', './replay', './reporter']) {
      const mod = await import(manifest.name + key.slice(1));
      assert.ok(Object.keys(mod).length, key);
    }
    const types = readFileSync('node_modules/adb-agent-kit/types/index.d.ts', 'utf8');
    for (const [, name] of types.matchAll(/^export (?:class|function) (\\w+)/gm)) {
      assert.equal(typeof kit[name], 'function', name);
    }
  `);
  execFileSync(process.execPath, ['check.mjs'], { cwd, stdio: 'inherit' });
  console.log('Validated', paths.length, 'packed files and clean offline imports');
} finally {
  rmSync(cwd, { recursive: true, force: true });
}

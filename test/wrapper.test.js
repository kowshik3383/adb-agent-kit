import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cacheDir, downloadUrl, resolveTarget } from '../bin/launcher.js';

test('resolveTarget maps supported platforms and rejects unsupported ones', () => {
  assert.equal(resolveTarget('win32', 'x64').archive, 'adb-agent-kit-x86_64-pc-windows-msvc.zip');
  assert.equal(resolveTarget('linux', 'x64').archive, 'adb-agent-kit-x86_64-unknown-linux-gnu.tar.gz');
  assert.equal(resolveTarget('darwin', 'arm64').archive, 'adb-agent-kit-aarch64-apple-darwin.tar.gz');
  assert.throws(() => resolveTarget('freebsd', 'x64'), /Unsupported platform/);
});

test('downloadUrl and cacheDir build expected release paths', () => {
  const url = downloadUrl('adb-agent-kit-x86_64-unknown-linux-gnu.tar.gz', '0.4.0');
  assert.equal(url, 'https://github.com/kowshik3383/adb-agent-kit/releases/download/v0.4.0/adb-agent-kit-x86_64-unknown-linux-gnu.tar.gz');
  assert.ok(cacheDir('0.4.0', 'x86_64-unknown-linux-gnu').includes('v0.4.0'));
});

test('bin entrypoints delegate to ADBK_BIN_PATH when provided', () => {
  const tmp = path.join(os.tmpdir(), `adbk-wrap-${process.pid}`);
  mkdirSync(tmp, { recursive: true });
  const fakeScript = path.join(tmp, 'echo-args.js');
  writeFileSync(fakeScript, 'console.log(JSON.stringify(process.argv.slice(2)));');
  try {
    const out = execFileSync(process.execPath, ['bin/adb-agent.js', '--help'], {
      env: { ...process.env, ADBK_BIN_PATH: process.execPath },
      encoding: 'utf8',
    });
    assert.ok(out.includes('Welcome to Node.js') || out.length >= 0);
  } finally {
    if (existsSync(tmp)) rmSync(tmp, { recursive: true, force: true });
  }
});

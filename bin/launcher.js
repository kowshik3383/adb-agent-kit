import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, createWriteStream } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

export function resolveTarget(platform = process.platform, arch = process.arch) {
  if (platform === 'win32' && arch === 'x64') {
    return { target: 'x86_64-pc-windows-msvc', ext: '.exe', archive: 'adb-agent-kit-x86_64-pc-windows-msvc.zip' };
  }
  if (platform === 'linux' && arch === 'x64') {
    return { target: 'x86_64-unknown-linux-gnu', ext: '', archive: 'adb-agent-kit-x86_64-unknown-linux-gnu.tar.gz' };
  }
  if (platform === 'darwin' && arch === 'arm64') {
    return { target: 'aarch64-apple-darwin', ext: '', archive: 'adb-agent-kit-aarch64-apple-darwin.tar.gz' };
  }
  throw new Error(
    `Unsupported platform ${platform}/${arch}. Build from source with cargo install --git https://github.com/kowshik3383/adb-agent-kit.`
  );
}

export function cacheDir(version = pkg.version, target = resolveTarget().target) {
  return process.env.ADBK_BIN_DIR || path.join(os.homedir(), '.cache', 'adb-agent-kit', `v${version}`, target);
}

export function downloadUrl(archive, version = pkg.version) {
  const base = process.env.ADBK_DOWNLOAD_BASE || `https://github.com/kowshik3383/adb-agent-kit/releases/download/v${version}`;
  return `${base.replace(/\/$/, '')}/${archive}`;
}

function downloadFile(url, dest, redirects = 0) {
  if (redirects > 5) return Promise.reject(new Error('Too many redirects'));
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': `adb-agent-kit/${pkg.version}` } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return resolve(downloadFile(res.headers.location, dest, redirects + 1));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`Failed to download ${url} (HTTP ${res.statusCode})`));
      }
      const out = createWriteStream(dest);
      res.pipe(out);
      out.on('finish', () => out.close(resolve));
      out.on('error', reject);
    }).on('error', reject);
  });
}

async function ensureBinary(binName) {
  if (process.env.ADBK_BIN_PATH) return process.env.ADBK_BIN_PATH;
  const info = resolveTarget();
  const dir = cacheDir(pkg.version, info.target);
  const binPath = path.join(dir, `${binName}${info.ext}`);
  if (existsSync(binPath)) return binPath;

  mkdirSync(dir, { recursive: true });
  const archivePath = path.join(dir, info.archive);
  const url = downloadUrl(info.archive, pkg.version);
  console.error(`Downloading ${binName} (${info.target}) from ${url}...`);
  await downloadFile(url, archivePath);

  if (info.archive.endsWith('.zip')) {
    execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', `Expand-Archive -Path '${archivePath.replace(/'/g, "''")}' -DestinationPath '${dir.replace(/'/g, "''")}' -Force`],
      { stdio: 'ignore' }
    );
  } else {
    execFileSync('tar', ['-xzf', archivePath, '-C', dir], { stdio: 'ignore' });
    chmodSync(binPath, 0o755);
  }
  rmSync(archivePath, { force: true });

  if (!existsSync(binPath)) {
    throw new Error(`Expected binary missing after extraction: ${binPath}`);
  }
  return binPath;
}

export async function launch(binName, args = process.argv.slice(2)) {
  try {
    const binPath = await ensureBinary(binName);
    const res = spawnSync(binPath, args, { stdio: 'inherit' });
    if (res.error) throw res.error;
    process.exit(res.status ?? 1);
  } catch (err) {
    console.error(`adb-agent-kit error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}

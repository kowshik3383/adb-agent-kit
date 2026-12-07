// Minimal ADB host-protocol client (no `adb` process spawning, no dependencies).
// Talks directly to the ADB server on localhost:5037 over TCP.
import net from 'node:net';

export class AdbError extends Error {
  constructor(message) { super(message); this.name = 'AdbError'; }
}

export function adbAddress(env = process.env) {
  const m = /^tcp:([^:]+):(\d+)$/.exec(env.ADB_SERVER_SOCKET || '');
  if (m) return { host: m[1], port: +m[2] };
  return { host: env.ANDROID_ADB_SERVER_ADDRESS || '127.0.0.1', port: +(env.ANDROID_ADB_SERVER_PORT || 5037) };
}

const hex4 = (n) => n.toString(16).padStart(4, '0');
const remaining = (deadline) => Math.max(1, deadline - Date.now());

class Conn {
  constructor(sock) {
    this.sock = sock; this.buf = Buffer.alloc(0); this.ended = false; this.err = null; this.waiters = [];
    sock.on('data', (d) => { this.buf = Buffer.concat([this.buf, d]); this._wake(); });
    sock.on('end', () => { this.ended = true; this._wake(); });
    sock.on('close', () => { this.ended = true; this._wake(); });
    sock.on('error', (e) => { this.err = e; this._wake(); });
  }
  _wake() { const w = this.waiters; this.waiters = []; w.forEach((f) => f()); }
  async _until(pred, deadline) {
    for (;;) {
      if (pred()) return true;
      if (this.err) throw this.err;
      if (this.ended) return false;
      const left = deadline - Date.now();
      if (left <= 0) throw new AdbError('adb: timed out');
      await new Promise((res) => { const t = setTimeout(res, left); this.waiters.push(() => { clearTimeout(t); res(); }); });
    }
  }
  async read(n, timeout = 10000) {
    const ok = await this._until(() => this.buf.length >= n, Date.now() + timeout);
    if (!ok) throw new AdbError('adb: connection closed early');
    const out = this.buf.subarray(0, n); this.buf = this.buf.subarray(n); return out;
  }
  async readToEnd(deadline) {
    await this._until(() => false, deadline);
    const out = this.buf; this.buf = Buffer.alloc(0); return out;
  }
  async request(payload, timeout = 10000) {
    this.sock.write(hex4(Buffer.byteLength(payload)) + payload);
    const status = (await this.read(4, timeout)).toString();
    if (status === 'OKAY') return;
    if (status === 'FAIL') {
      const len = parseInt((await this.read(4, timeout)).toString(), 16);
      const e = new AdbError((await this.read(len, timeout)).toString()); e.fail = true; throw e;
    }
    throw new AdbError(`adb: unexpected reply "${status}"`);
  }
  async readLen(timeout = 10000) {
    const len = parseInt((await this.read(4, timeout)).toString(), 16);
    return (await this.read(len, timeout)).toString();
  }
  close() { this.sock.destroy(); }
}

export async function open(addr, timeout = 5000) {
  const sock = net.connect({ host: addr.host, port: addr.port });
  sock.setNoDelay(true);
  await new Promise((res, rej) => {
    const t = setTimeout(() => { sock.destroy(); rej(new AdbError(`cannot reach adb server at ${addr.host}:${addr.port}. Try: adb start-server`)); }, timeout);
    sock.once('connect', () => { clearTimeout(t); res(); });
    sock.once('error', (e) => { clearTimeout(t); rej(new AdbError(`cannot reach adb server at ${addr.host}:${addr.port} (${e.code || e.message}). Try: adb start-server`)); });
  });
  return new Conn(sock);
}

export async function hostQuery(addr, payload, timeout = 5000) {
  const c = await open(addr, timeout);
  try { await c.request(payload, timeout); return await c.readLen(timeout); } finally { c.close(); }
}

export async function listDevices(addr) {
  const t = await hostQuery(addr, 'host:devices');
  return t.split('\n').filter(Boolean).map((l) => { const [serial, state] = l.split('\t'); return { serial, state }; });
}

async function readV2(c, deadline) {
  const out = [], err = []; let code = null;
  for (;;) {
    let h;
    try { h = await c.read(5, remaining(deadline)); } catch (e) { if (/closed early/.test(e.message)) break; throw e; }
    const id = h[0], len = h.readUInt32LE(1);
    const d = len ? await c.read(len, remaining(deadline)) : Buffer.alloc(0);
    if (id === 1) out.push(d); else if (id === 2) err.push(d); else if (id === 3) { code = d[0]; break; }
  }
  return { stdout: Buffer.concat(out), stderr: Buffer.concat(err), code, usedV2: true };
}

// Runs a shell command on the device. Uses shell protocol v2 (exit code + separate stderr,
// binary-safe) and falls back to legacy `exec:` (no exit code) on very old devices.
export async function runShell(addr, serial, cmd, { timeout = 15000, v2 = true } = {}) {
  const deadline = Date.now() + timeout;
  const target = serial ? `host:transport:${serial}` : 'host:transport-any';
  if (v2) {
    const c = await open(addr, timeout);
    try {
      await c.request(target, timeout);
      let ok = true;
      try { await c.request(`shell,v2,raw:${cmd}`, timeout); }
      catch (e) { if (e instanceof AdbError && e.fail) ok = false; else throw e; }
      if (ok) return await readV2(c, deadline);
    } finally { c.close(); }
  }
  const c = await open(addr, timeout);
  try {
    await c.request(target, timeout);
    await c.request(`exec:${cmd}`, timeout);
    const out = await c.readToEnd(deadline);
    return { stdout: out, stderr: Buffer.alloc(0), code: null, usedV2: false };
  } finally { c.close(); }
}

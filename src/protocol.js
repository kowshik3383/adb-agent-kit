// Minimal ADB host-protocol client (no `adb` process spawning, no dependencies).
// Talks directly to the ADB server on localhost:5037 over TCP.
import net from 'node:net';
import crypto from 'node:crypto';
import fs from 'node:fs';

export class AdbError extends Error {
  constructor(message, { code = 'ADB_ERROR', fail = false, exitCode } = {}) {
    super(message);
    this.name = 'AdbError';
    this.code = code;
    if (fail) this.fail = true;
    if (exitCode !== undefined) this.exitCode = exitCode;
  }
}

export class ShellSessionError extends Error {
  constructor(message, { code = 'SHELL_SESSION_ERROR' } = {}) {
    super(message);
    this.name = 'ShellSessionError';
    this.code = code;
  }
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
      if (left <= 0) throw new AdbError('adb: timed out', { code: 'TIMEOUT' });
      await new Promise(resolve => {
        const done = () => {
          clearTimeout(timer);
          const index = this.waiters.indexOf(done);
          if (index !== -1) this.waiters.splice(index, 1);
          resolve();
        };
        const timer = setTimeout(done, left);
        this.waiters.push(done);
      });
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
    await this.readStatus(timeout);
  }
  async readStatus(timeout) {
    const status = (await this.read(4, timeout)).toString();
    if (status === 'OKAY') return;
    if (status === 'FAIL') {
      const len = await this._length(timeout);
      const e = new AdbError((await this.read(len, timeout)).toString()); e.fail = true; throw e;
    }
    throw new AdbError(`adb: unexpected reply "${status}"`);
  }
  async _length(timeout) {
    const header = (await this.read(4, timeout)).toString();
    if (!/^[0-9a-fA-F]{4}$/.test(header)) throw new AdbError('adb: invalid response length');
    return parseInt(header, 16);
  }
  async readLen(timeout = 10000) {
    const len = await this._length(timeout);
    return (await this.read(len, timeout)).toString();
  }
  close() { this.ended = true; this.sock.destroy(); this._wake(); }
}

export async function open(addr, timeout = 5000) {
  const sock = net.connect({ host: addr.host, port: addr.port });
  sock.setNoDelay(true);
  await new Promise((res, rej) => {
    const cleanup = () => {
      clearTimeout(timer);
      sock.off('connect', connected);
      sock.off('error', failed);
    };
    const connected = () => { cleanup(); res(); };
    const failed = (error) => {
      cleanup();
      sock.destroy();
      const detail = error ? ` (${error.code || error.message})` : '';
      rej(new AdbError(`cannot reach adb server at ${addr.host}:${addr.port}${detail}. Try: adb start-server`, { code: 'SERVER_UNAVAILABLE' }));
    };
    const timer = setTimeout(failed, timeout);
    sock.once('connect', connected);
    sock.once('error', failed);
  });
  return new Conn(sock);
}

export async function openTransport(addr, serial, timeout = 5000) {
  const c = await open(addr, timeout);
  try { await c.request(serial ? `host:transport:${serial}` : 'host:transport-any', timeout); return c; }
  catch (e) { c.close(); throw e; }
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
    const h = await c.read(5, remaining(deadline));
    const id = h[0], len = h.readUInt32LE(1);
    if (id === 3 && len !== 1 && len !== 4) throw new AdbError('invalid shell exit frame');
    if (len > 64 * 1024 * 1024) throw new AdbError('oversized shell frame');
    const d = len ? await c.read(len, remaining(deadline)) : Buffer.alloc(0);
    if (id === 1) out.push(d); else if (id === 2) err.push(d); else if (id === 3) { code = len === 4 ? d.readUInt32LE() : d[0]; break; }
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

// A long-lived `shell,v2,raw:sh` session. Commands are serialized over one socket, which
// removes the per-command adb-server handshake and process spawn cost (typically 30-150 ms).
export class ShellSession {
  constructor(addr, { serial, timeout = 15000 } = {}) {
    this.addr = addr; this.serial = serial; this.timeout = timeout;
    this.conn = null; this.opened = false; this.dead = false; this._queue = Promise.resolve();
  }

  async open() {
    if (this.opened && !this.conn.ended && !this.conn.err) return this;
    if (this.opened) this._kill();
    const c = await openTransport(this.addr, this.serial, this.timeout);
    try { await c.request('shell,v2,raw:sh', this.timeout); }
    catch (e) { c.close(); throw new ShellSessionError('device does not support an interactive shell: ' + e.message); }
    this.conn = c;
    try {
      const probe = await this._execInner('true', 3000);
      if (probe.code !== 0) throw new ShellSessionError('shell handshake failed');
      this.opened = true; this.dead = false;
      return this;
    } catch (e) {
      c.close(); this.conn = null; this.dead = true;
      throw e instanceof ShellSessionError ? e : new ShellSessionError('shell handshake failed: ' + e.message);
    }
  }

  exec(cmd, { timeout = this.timeout } = {}) {
    const run = () => this.open().then(() => this._execInner(cmd, timeout));
    const p = this._queue.then(run, run);
    this._queue = p.catch(() => {});
    return p;
  }

  async _execInner(cmd, timeout) {
    if (!this.conn) throw new ShellSessionError('shell session is not open');
    const token = 'adbk' + crypto.randomBytes(8).toString('hex');
    const begin = token + 'B';
    const end = token + 'E:';
    const script = `printf '%s\\n' '${begin}'\n(\n${cmd}\n)\nprintf '%s\\n' "${end}$?"\n`;
    const h = Buffer.alloc(5); h[0] = 0; h.writeUInt32LE(Buffer.byteLength(script), 1);
    const deadline = Date.now() + timeout;
    const out = []; const err = [];
    let exitCode = null;
    try {
      this.conn.sock.write(Buffer.concat([h, Buffer.from(script)]));
      for (;;) {
        const frame = await this._readFrame(deadline);
        if (frame.id === 1) {
          out.push(frame.data);
          const text = Buffer.concat(out).toString('utf8');
          const i = text.lastIndexOf(end);
          if (i >= 0) {
            if (text.indexOf('\n', i + end.length) < 0) continue;
            const codeText = text.slice(i + end.length).split('\n')[0].trim();
            if (!/^\d+$/.test(codeText)) throw new ShellSessionError('invalid exit marker');
            let body = text.slice(0, i);
            const b = body.indexOf(begin);
            if (b >= 0) body = body.slice(b + begin.length).replace(/^\r?\n/, '');
            body = body.replace(/\r?\n$/, '');
            return { stdout: Buffer.from(body), stderr: Buffer.concat(err), code: Number(codeText), usedV2: true };
          }
        } else if (frame.id === 2) err.push(frame.data);
        else if (frame.id === 3) { exitCode = frame.data[0]; break; }
      }
      throw new ShellSessionError(`shell session closed (exit ${exitCode ?? '?'}) before the command completed`);
    } catch (e) {
      this._kill();
      throw new ShellSessionError('shell session failed: ' + e.message, { code: 'COMMAND_OUTCOME_UNKNOWN' });
    }
  }

  async _readFrame(deadline) {
    const h = await this.conn.read(5, remaining(deadline));
    const id = h[0], len = h.readUInt32LE(1);
    if (id === 3 && len !== 1 && len !== 4) throw new AdbError('invalid shell exit frame');
    if (len > 64 * 1024 * 1024) throw new AdbError('oversized shell frame');
    const data = len ? await this.conn.read(len, remaining(deadline)) : Buffer.alloc(0);
    return { id, data };
  }

  _kill() { this.dead = true; this.opened = false; try { this.conn?.close(); } catch { /* gone */ } this.conn = null; }
  close() { this._kill(); }
}

// Push a local file through ADB's sync service (no `adb` CLI process).
export async function pushFile(addr, serial, localPath, remotePath, { timeout = 30000 } = {}) {
  const data = await fs.promises.readFile(localPath);
  const remote = Buffer.from(remotePath);
  try {
    const c = await openTransport(addr, serial, timeout);
    try {
      await c.request('sync:', timeout);
      const send = Buffer.alloc(8); send.write('SEND', 0, 'ascii'); send.writeUInt32LE(remote.length, 4);
      c.sock.write(Buffer.concat([send, remote]));
      for (let off = 0; off < data.length; off += 65536) {
        const chunk = data.subarray(off, off + 65536);
        const head = Buffer.alloc(8); head.write('DATA', 0, 'ascii'); head.writeUInt32LE(chunk.length, 4);
        c.sock.write(Buffer.concat([head, chunk]));
      }
      const done = Buffer.alloc(8); done.write('DONE', 0, 'ascii'); done.writeUInt32LE(Math.floor(Date.now() / 1000) >>> 0, 4);
      c.sock.write(done);
      const status = (await c.read(4, timeout)).toString();
      if (status === 'FAIL') {
        const len = (await c.read(4, timeout)).readUInt32LE(0);
        throw new AdbError('push failed: ' + (await c.read(len, timeout)).toString());
      }
      if (status !== 'OKAY') throw new AdbError('push failed: ' + status);
      return { pushed: remotePath, bytes: data.length, via: 'sync' };
    } finally { c.close(); }
  } catch (syncError) {
    // Android 14+ adbd added a new sync command variant that rejects the old SEND framing.
    // Fall back to a chunked base64 write over the regular shell; fine for small helper files.
    const b64 = data.toString('base64');
    const tmp = remotePath + '.b64';
    const qp = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
    await runShell(addr, serial, `rm -f ${qp(tmp)}`, { timeout });
    for (let i = 0; i < b64.length; i += 4000) {
      const chunk = b64.slice(i, i + 4000);
      await runShell(addr, serial, `printf '%s' ${qp(chunk)} >> ${qp(tmp)}`, { timeout });
    }
    const r = await runShell(addr, serial, `base64 -d ${qp(tmp)} > ${qp(remotePath)} && rm -f ${qp(tmp)}`, { timeout });
    if (r.code) throw new AdbError('push failed: ' + (r.stderr || r.stdout).toString().trim().slice(0, 200));
    return { pushed: remotePath, bytes: data.length, via: 'shell', syncError: syncError.message };
  }
}

// Serial-scoped ADB forwarding has separate service and bind statuses.
async function forwardCommand(addr, service, { serial, timeout = 5000 }) {
  const host = serial ? `host-serial:${serial}` : 'host';
  const c = await open(addr, timeout);
  try {
    await c.request(`${host}:${service}`, timeout);
    if (serial) await c.readStatus(timeout);
  } finally { c.close(); }
}

// Preserve the public helper's default rebind behavior for existing callers.
export function forward(addr, local, remote, options = {}) {
  const mode = options.noRebind ? 'norebind:' : '';
  return forwardCommand(addr, `forward:${mode}tcp:${local};tcp:${remote}`, options);
}

export function removeForward(addr, local, options = {}) {
  return forwardCommand(addr, `killforward:tcp:${local}`, options);
}

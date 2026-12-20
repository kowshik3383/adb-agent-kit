// Optional on-device UiAutomator server.
// Uses the legacy `uiautomator runtest` runner, so no Gradle/APK build is needed.
// If anything fails, the caller falls back to plain shell commands.
import { acquireDeviceLock } from './device-lock.js';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { pushFile, forward, removeForward } from './protocol.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PROTOCOL_VERSION = 1;
const APK = 'io.adbk.instrumentation';
const JAR = '/data/local/tmp/adbk-server.jar';
const PORT_FILE = '/data/local/tmp/adbk-server.port';
const TOKEN_FILE = '/data/local/tmp/adbk-server.token';
const PID_FILE = '/data/local/tmp/adbk-server.pid';
const LOG_FILE = '/data/local/tmp/adbk-server.log';
const asset = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'adbk-server.jar');

export class OnDeviceServer {
  constructor(device) {
    this.instrumentation = device._backendPref === 'instrumentation';
    this.d = device; this.sock = null; this.buf = Buffer.alloc(0); this.waiters = [];
    this.ready = false; this.ended = false; this.localPort = null; this.remotePort = null;
    this.protocolVersion = null; this._ensurePromise = null;
  }

  async ensure({ timeout = 20000 } = {}) {
    if (this.ready && !this.ended && this.sock && !this.sock.destroyed) return this;
    if (this._ensurePromise) return this._ensurePromise;
    this._ensurePromise = this._startExclusive(timeout).finally(() => { this._ensurePromise = null; });
    return this._ensurePromise;
  }

  async _startExclusive(timeout) {
    // A kernel-owned lease disappears on process death. Never probe or
    // evict another listener when the serial's port is occupied.
    if (!this.lease) {
      const { host = '127.0.0.1', port: daemon = 5037 } = this.d.addr ?? {};
      const endpoint = ['localhost', '::1'].includes(host) ? '127.0.0.1' : host;
      const key = JSON.stringify([endpoint, daemon, this.d.serial]);
      const port = 20000 + crypto.createHash('sha256').update(key).digest().readUInt16BE() % 12000;
      const lease = net.createServer(socket => socket.destroy());
      await new Promise((resolve, reject) => {
        const fail = error => {
          if (error.code === 'EADDRINUSE') reject(Object.assign(new Error('device server lease busy'), { code: 'SERVER_BUSY' }));
          else reject(error);
        };
        lease.once('error', fail);
        lease.listen({ host: '127.0.0.1', port, exclusive: true }, () => {
          lease.off('error', fail);
          lease.unref();
          resolve();
        });
      });
      this.lease = lease;
    }
    try { return await this._ensureImpl({ timeout }); }
    catch (error) {
      await this._cleanupTransport();
      if (this.launched) await this._cleanupOrphans().catch(() => {});
      await this._release();
      throw error;
    }
  }

  async _release() {
    await this.deviceLock?.release().catch(() => {});
    this.deviceLock = null;
    this.launched = false;
    this.lease?.close();
    this.lease = null;
  }

  async _cleanupOrphans() {
    if (this.deviceLock && !this.deviceLock.active) return;
    const guard = this.deviceLock ? `[ -f ${this.deviceLock.marker} ] || exit 1; ` : '';
    if (this.instrumentation) {
      await this.d.run(guard + `am force-stop ${APK} && run-as ${APK} rm -f files/adbk-server.port files/adbk-server.token`, { timeout: 8000 });
      this.launched = false;
      return;
    }
    // PID files survive abrupt exits. Refuse recycled or malformed PIDs.
    const result = await this.d.run(
      guard + `pid=$(cat ${PID_FILE} 2>/dev/null); case "$pid" in ''|0*|*[!0-9]*) ;; *) ` +
      `if [ "$pid" -gt 1 ] && tr '\\000' '\\n' < /proc/"$pid"/cmdline 2>/dev/null | grep -Fxq 'com.adbk.Server#testServer'; then ` +
      `kill "$pid" 2>/dev/null || true; fi ;; esac; rm -f ${PORT_FILE} ${TOKEN_FILE} ${PID_FILE}`,
      { timeout: 3000 },
    );
    if (result.code) throw new Error('server metadata cleanup failed');
    this.launched = false;
  }

  async _ensureImpl({ timeout = 20000 } = {}) {
    this.deviceLock = await acquireDeviceLock(this.d);
    if (this.instrumentation) {
      const installed = await this.d.run(`pm path ${APK}`);
      if (!installed.stdout.trim().startsWith('package:')) {
        throw new Error('Install the optional io.adbk.instrumentation test APK before selecting instrumentation');
      }
    } else await this._deployJar();
    await this._cleanupOrphans();
    if (!this.deviceLock.active) throw new Error('device lease disconnected');
    this.launched = true;
    const launch = this.instrumentation
      ? `am instrument -w ${APK}/com.adbk.InstrumentationServer`
      : `uiautomator runtest ${JAR} -c com.adbk.Server#testServer`;
    const started = await this.d.run(`[ -f ${this.deviceLock.marker} ] || exit 1; umask 077; setsid ${launch} >${LOG_FILE} 2>&1 < /dev/null & echo $! > ${PID_FILE}`, { timeout: 8000 });
    if (started.code) throw new Error('device lease lost before launch');
    const read = file => this.instrumentation ? `run-as ${APK} cat files/${path.basename(file)}` : `cat ${file}`;
    const end = Date.now() + timeout;
    let port = 0, token = '';
    while (Date.now() < end) {
      port = Number((await this.d.run(`${read(PORT_FILE)} 2>/dev/null`, { timeout: 3000 })).stdout.trim());
      token = (await this.d.run(`${read(TOKEN_FILE)} 2>/dev/null`, { timeout: 3000 })).stdout.trim();
      if (port && token) break;
      await sleep(100);
    }
    if (!port || !token) {
      const log = (await this.d.run(`tail -20 ${LOG_FILE} 2>/dev/null`, { timeout: 3000 })).stdout.trim();
      throw new Error(`on-device server did not start${log ? ':\n' + log : ''}`);
    }
    this.remotePort = port;
    this.localPort = await this._forward(port);
    try { await this._connect(token); }
    catch (e) {
      await this._cleanupTransport();
      throw e;
    }
    if (!this.deviceLock.active) throw new Error('device lease disconnected');
    this.incremental = true;
    this.ready = true;
    return this;
  }

  async _deployJar() {
    const jarHash = crypto.createHash('sha256').update(fs.readFileSync(asset)).digest('hex');
    let remoteHash = '';
    try { remoteHash = (await this.d.run(`sha256sum ${JAR} 2>/dev/null`, { timeout: 3000 })).stdout.trim(); } catch { /* not there */ }
    if (!remoteHash.startsWith(jarHash)) {
      await this.d.run(`mkdir -p /data/local/tmp`, { timeout: 3000 });
      const pushed = await pushFile(this.d.addr, this.d.serial, asset, JAR);
      const check = (await this.d.run(`sha256sum ${JAR} 2>/dev/null`, { timeout: 3000 })).stdout.trim();
      if (!check.startsWith(jarHash)) throw new Error(`jar push verification failed (${pushed.via || 'unknown'})`);
    }
  }

  async _forward(remotePort) {
    const base = 17474 + (parseInt(crypto.createHash('md5').update(String(this.d.serial)).digest('hex').slice(0, 4), 16) % 200);
    let last;
    for (let i = 0; i < 8; i++) {
      const local = base + i;
      try { await forward(this.d.addr, local, remotePort, { serial: this.d.serial, noRebind: true }); return local; } catch (e) { last = e; }
    }
    throw last || new Error('could not create adb forward');
  }

  async _connect(token, connectTimeout = 5000) {
    const sock = net.connect({ host: '127.0.0.1', port: this.localPort });
    sock.setNoDelay(true);
    this.tree = null; this.sock = sock; this.buf = Buffer.alloc(0); this.ended = false;
    const data = chunk => {
      if (this.sock !== sock) return;
      this.buf = Buffer.concat([this.buf, chunk]);
      this._wake();
    };
    const ended = () => {
      if (this.sock !== sock) return;
      this.ended = true;
      this._wake();
    };
    const closed = () => {
      sock.off('data', data);
      sock.off('end', ended);
      sock.off('error', ended);
      ended();
    };
    await new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        sock.off('connect', connected);
        sock.off('error', failed);
        sock.off('close', failed);
      };
      const failed = error => {
        cleanup();
        this.ended = true;
        this.sock = null;
        sock.destroy();
        reject(new Error('on-device server connect failed: ' + (error?.message || 'connection closed')));
      };
      const connected = () => {
        cleanup();
        sock.on('data', data);
        sock.on('end', ended);
        sock.once('close', closed);
        sock.on('error', ended);
        resolve();
      };
      const timer = setTimeout(() => failed(new Error('connect timeout')), connectTimeout);
      sock.once('connect', connected);
      sock.once('error', failed);
      sock.once('close', failed);
    });
    const magic = await this._readLine(5000);
    const match = /^ADBK\/(\d+)$/.exec(magic.trim());
    if (!match) throw new Error('unexpected on-device server banner: ' + magic);
    const version = Number(match[1]);
    if (version !== PROTOCOL_VERSION) {
      throw new Error(`unsupported on-device server protocol ADBK/${version} (expected ADBK/${PROTOCOL_VERSION})`);
    }
    this.protocolVersion = version;
    this.sock.write(token + '\n');
    const ready = await this._readLine(5000);
    if (ready !== 'READY') throw new Error('on-device server rejected the token');
    const pong = await this.cmd('ping');
    if (pong.body.toString() !== 'pong') throw new Error('on-device server ping failed');
  }

  _wake() { const w = this.waiters; this.waiters = []; w.splice(0).forEach((f) => f()); }

  _waitForData(timeout) {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        const index = this.waiters.indexOf(done);
        if (index !== -1) this.waiters.splice(index, 1);
        resolve();
      };
      const timer = setTimeout(done, timeout);
      this.waiters.push(done);
    });
  }

  async _read(n, timeout) {
    const end = Date.now() + timeout;
    while (this.buf.length < n) {
      if (this.ended) throw new Error('on-device server connection closed');
      const left = end - Date.now();
      if (left <= 0) throw new Error('on-device server timeout');
      await this._waitForData(left);
    }
    const out = this.buf.subarray(0, n); this.buf = this.buf.subarray(n); return out;
  }

  async _readLine(timeout) {
    const end = Date.now() + timeout;
    for (;;) {
      const i = this.buf.indexOf(10);
      if (i >= 0) { const line = this.buf.subarray(0, i).toString(); this.buf = this.buf.subarray(i + 1); return line; }
      if (this.ended) throw new Error('on-device server connection closed');
      const left = end - Date.now();
      if (left <= 0) throw new Error('on-device server timeout');
      await this._waitForData(left);
    }
  }

  cmd(line, timeout = 20000) {
    const pending = (this.commandTail || Promise.resolve()).then(() => this._command(line, timeout));
    this.commandTail = pending.catch(() => {});
    return pending;
  }

  async _command(line, timeout) {
    try { return await this._exchange(line, timeout); }
    catch (e) {
      await this._cleanupTransport();
      throw e;
    }
  }

  async _exchange(line, timeout) {
    if (this.deviceLock && !this.deviceLock.active) throw new Error('device lease disconnected');
    if (!this.sock || this.ended) throw new Error('on-device server is not connected');
    this.sock.write(line + '\n');
    const head = await this._readLine(timeout);
    const [status, len] = head.split(' ');
    if (status !== 'OK') throw new Error('on-device server: ' + head);
    if (!/^\d+$/.test(len || '') || !Number.isSafeInteger(Number(len)) || Number(len) > 64 * 1024 * 1024) throw new Error('invalid on-device server response length');
    const body = await this._read(Number(len), timeout);
    if (body.subarray(0, 4).toString() === 'ERR ') throw new Error('on-device server: ' + body.subarray(4).toString());
    return { body, head };
  }

  async snapshotXml() {
    const base = this.tree;
    const { body } = await this.cmd(this.incremental ? 'snap ' + (base?.revision ?? 0) : 'snap', 20000);
    this.lastTreeBytes = body.length;
    // Earlier servers ignore the optional argument and send full XML.
    if (body[0] === 60) return body.toString('utf8');
    const end = body.indexOf(10);
    const header = end > 0 && end < 80 && /^tree (\d+) (\d+) (\d+)$/.exec(body.toString('ascii', 0, end));
    if (!header) throw new Error('invalid tree header');
    const [, revision, prefix, suffix] = header.map(Number);
    const middle = body.subarray(end + 1);
    const length = prefix + middle.length + suffix;
    if (!Number.isSafeInteger(revision) || revision < 1 || prefix + suffix > (base?.data.length ?? 0) ||
        length > 64 * 1024 * 1024 || (prefix + suffix && revision !== base.revision + 1)) {
      throw new Error('invalid tree delta');
    }
    if (base && prefix === base.data.length && !middle.length && suffix === 0) {
      this.tree = { ...base, revision };
      return base.xml;
    }
    const data = prefix || suffix ? Buffer.concat([
      base.data.subarray(0, prefix), middle, base.data.subarray(base.data.length - suffix),
    ]) : middle;
    const xml = data.toString('utf8');
    if (!xml.includes('<hierarchy') || !xml.endsWith('</hierarchy>')) throw new Error('invalid snapshot XML');
    this.tree = length <= 4194304 ? { revision, data, xml } : null;
    return xml;
  }
  async tap(x, y, verified = false) { await this.cmd(`tap ${Math.round(x)} ${Math.round(y)}` + (verified ? ' verified' : '')); }
  async doubleTap(x, y) { await this.cmd(`dtap ${Math.round(x)} ${Math.round(y)}`); }
  async longPress(x, y, ms = 700) { await this.cmd(`long ${Math.round(x)} ${Math.round(y)} ${Math.round(ms)}`); }
  async swipe(x1, y1, x2, y2, ms = 300) { await this.cmd(`swipe ${[x1, y1, x2, y2, ms].map((v) => Math.round(v)).join(' ')}`); }
  async key(code) { await this.cmd(`key ${code}`); }
  async type(text) { await this.cmd('type b64:' + Buffer.from(text, 'utf8').toString('base64')); }
  async settleXml({ stableMs, timeout, waitForChange = false }) {
    const line = `settle ${Math.ceil(stableMs)} ${Math.ceil(timeout)} ${Number(waitForChange)}`;
    const response = (await this.cmd(line, timeout + 5000)).body.toString('utf8');
    if (response === 'unknown settle') return null;
    const xml = response.slice(5);
    if (!/^(idle|busy)\n/.test(response) || !xml.includes('<hierarchy') || !xml.endsWith('</hierarchy>')) {
      throw new Error('invalid settle response');
    }
    return { settled: response.startsWith('idle'), xml };
  }

  async idle(ms = 3000) { await this.cmd(`idle ${Math.round(ms)}`); }
  async size() {
    const t = (await this.cmd('size')).body.toString();
    const m = /^(\d+)x(\d+)$/.exec(t);
    return m ? { w: +m[1], h: +m[2] } : null;
  }
  async screenshot({ format = 'png', maxWidth = 0, quality = 80 } = {}) {
    const body = (await this.cmd(`shot ${format} ${Math.round(maxWidth)} ${Math.round(quality)}`, 30000)).body;
    if (format === 'png' && body.readUInt32BE(0) !== 0x89504e47) throw new Error('on-device server returned a non-PNG screenshot');
    if (format !== 'png' && body[0] !== 0xff) throw new Error('on-device server returned a non-JPEG screenshot');
    return body;
  }

  async _cleanupTransport() {
    this.tree = null;
    this.ready = false; this.ended = true;
    try { this.sock?.destroy(); } catch { /* gone */ }
    this.sock = null;
    this._wake();
    if (this.localPort && this.d?.addr) {
      const p = this.localPort;
      this.localPort = null;
      try { await removeForward(this.d.addr, p, { serial: this.d.serial }); } catch { /* gone */ }
    }
    this.remotePort = null;
  }

  async close() {
    await this._ensurePromise?.catch(() => {});
    try { if (this.ready && !this.ended) await this.cmd('quit', 2000); } catch { /* best effort */ }
    await this._cleanupTransport();
    if (this.launched) await this._cleanupOrphans().catch(() => {});
    await this._release();
  }
}

import { isDeepStrictEqual } from 'node:util';
import crypto from 'node:crypto';
import { withOcr } from './ocr.js';
import { writePrivate } from './privacy.js';
import { adbAddress, listDevices, runShell, AdbError, ShellSession, ShellSessionError } from './protocol.js';
import { OnDeviceServer } from './server.js';
import { Metrics } from './metrics.js';
import { parseHierarchy, isInteresting, compact, pickApp, findNode, describe, diffSnapshots } from './ui.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PKG = /^[A-Za-z0-9._]+$/;
const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
const need = (re, v, what) => { if (!re.test(v || '')) throw new Error(`invalid ${what}: ${JSON.stringify(v)}`); return v; };
const nonnegative = (v, name) => { if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) throw new TypeError(`invalid ${name}`); return v; };
const xmlOf = (text) => {
  const i = text.indexOf('<hierarchy');
  if (i < 0) return '';
  const j = text.indexOf('</hierarchy>', i);
  return j < 0 ? text.slice(i) : text.slice(i, j + 12);
};

const KEYS = { back: 4, home: 3, enter: 66, tab: 61, delete: 67, backspace: 67, search: 84, menu: 82, recents: 187, power: 26,
  volume_up: 24, volume_down: 25, dpad_up: 19, dpad_down: 20, dpad_left: 21, dpad_right: 22, escape: 111, wakeup: 224 };

function validateDestination(until) {
  if (until == null) return;
  const selector = typeof until === 'string' ? { text: until } : until;
  const fields = Object.keys(selector).filter(key => key !== 'index');
  const valid = fields.length && fields.every(key =>
    ['text', 'textContains', 'id', 'desc'].includes(key) &&
    typeof selector[key] === 'string' && selector[key].trim().length > 0);
  if (!valid || (selector.index !== undefined && (!Number.isInteger(selector.index) || selector.index < 0))) {
    throw new TypeError('invalid destination selector: use text, textContains, id or desc and an optional nonnegative index');
  }
}

export class ElementNotFound extends Error {
  constructor(sel, snapshot, gone = false) {
    super(gone ? `element still present: ${JSON.stringify(sel)}` : `element not found: ${JSON.stringify(sel)}`);
    this.name = 'ElementNotFound';
    this.code = gone ? 'ELEMENT_STILL_PRESENT' : 'ELEMENT_NOT_FOUND';
    this.snapshot = snapshot;
  }
}

const BACKENDS = new Set(['auto', 'server', 'shell', 'instrumentation']);

export class Device {
  constructor({ serial, addr, persistent = true, backend = 'auto', trace, metrics, maxServerRestarts = 2, serverRetryCooldownMs = 2000 } = {}) {
    if (!BACKENDS.has(backend)) throw new RangeError(`invalid backend: ${JSON.stringify(backend)} (expected auto, server, or shell)`);
    if (!Number.isInteger(maxServerRestarts) || maxServerRestarts < 0) throw new RangeError(`invalid maxServerRestarts: ${maxServerRestarts}`);
    if (typeof serverRetryCooldownMs !== 'number' || !Number.isFinite(serverRetryCooldownMs) || serverRetryCooldownMs < 0) throw new RangeError(`invalid serverRetryCooldownMs: ${serverRetryCooldownMs}`);
    this.serial = serial; this.addr = addr;
    this._v2 = true; this._last = null; this.timings = []; this._dumpMode = 'tty';
    this._persistent = persistent; this._backendPref = backend;
    this._initPromise = null; this.session = null; this.server = null;
    this._serverTried = false; this._serverRestarts = 0;
    this._maxServerRestarts = maxServerRestarts; this._serverRetryCooldownMs = serverRetryCooldownMs;
    this._serverNextRetryAt = 0;
    this._launchCache = new Map();
    this._sessionError = null; this._serverError = null;
    this.metrics = metrics || new Metrics({ trace });
  }

  static async connect({ serial, host, port, env, ...opts } = {}) {
    const addr = host ? { host, port: port || 5037 } : adbAddress(env || process.env);
    const devs = await listDevices(addr);
    if (serial) {
      const d = devs.find((x) => x.serial === serial);
      if (!d) throw new AdbError(`device ${serial} not found. Connected: ${devs.map((x) => x.serial).join(', ') || 'none'}`, { code: 'DEVICE_OFFLINE' });
      if (d.state !== 'device') throw new AdbError(`device ${serial} is "${d.state}" (unauthorized? accept the USB debugging prompt on the phone)`, { code: d.state === 'unauthorized' ? 'DEVICE_UNAUTHORIZED' : 'DEVICE_OFFLINE' });
    } else {
      const online = devs.filter((x) => x.state === 'device');
      if (!online.length) throw new AdbError(`no online Android device. Seen: ${devs.map((x) => `${x.serial}(${x.state})`).join(', ') || 'none'}`, { code: devs.some((x) => x.state === 'unauthorized') ? 'DEVICE_UNAUTHORIZED' : 'DEVICE_OFFLINE' });
      if (online.length > 1) throw new AdbError(`multiple devices connected, pass a serial: ${online.map((x) => x.serial).join(', ')}`, { code: 'AMBIGUOUS_DEVICE' });
      serial = online[0].serial;
    }
    return new Device({ serial, addr, ...opts });
  }

  // ---- transports ----
  async _init() {
    if (this._initPromise) return this._initPromise;
    this._initPromise = (async () => {
      if (!this._persistent || this._backendPref === 'shell') return;
      try {
        const s = new ShellSession(this.addr, { serial: this.serial });
        await s.open();
        this.session = s;
      } catch (e) { this._sessionError = e; this.session = null; }
    })();
    return this._initPromise;
  }

  async _dropServer(err) {
    if (err) {
      this._serverError = err;
      this.metrics.record('server.fallback', 0, { reason: 'server unavailable' });
    }
    const s = this.server;
    this.server = null;
    if (s && typeof s.close === 'function') {
      try { await s.close(); } catch { /* best effort */ }
    }
  }

  async _runServerMutation(fn) {
    try { return await fn(this.server); }
    catch (e) {
      await this._dropServer(e);
      throw e;
    }
  }

  _ensureServer() {
    if (!this._starting) {
      this._starting = this._startServer().finally(() => { this._starting = null; });
    }
    return this._starting;
  }

  async _startServer() {
    if (this._backendPref === 'shell') return false;
    if (this.server) {
      if (this.server.ready && !this.server.ended) return true;
      await this._dropServer(new Error('on-device server disconnected'));
    }
    if (this._serverTried) {
      if (this._serverRestarts >= this._maxServerRestarts) return false;
      if (Date.now() < this._serverNextRetryAt) return false;
      this._serverRestarts += 1;
    }
    await this._init();
    if (this._backendPref === 'auto' && !this.session) return false;
    this._serverTried = true;
    const t0 = Date.now();
    const s = new OnDeviceServer(this);
    try {
      await s.ensure();
      this.server = s;
      this.metrics.record('server.start', Date.now() - t0, { restart: this._serverRestarts });
      return true;
    } catch (e) {
      await s.close().catch(() => {});
      this._serverError = e; this.server = null;
      this._serverNextRetryAt = Date.now() + this._serverRetryCooldownMs;
      this.metrics.record('server.error', Date.now() - t0, { message: 'server startup failed' });
      if (this._backendPref !== 'auto' || e.code === 'SERVER_BUSY') {
        if (e.code === 'SERVER_BUSY') this._serverTried = false;
        throw e;
      }
      return false;
    }
  }

  async run(cmd, { timeout } = {}) {
    await this._init();
    const t0 = Date.now();
    if (this.session) {
      try {
        const r = await this.session.exec(cmd, { timeout });
        this._timing(cmd, t0);
        return { stdout: r.stdout.toString('utf8'), stderr: r.stderr.toString('utf8'), code: r.code, raw: r.stdout, via: 'session' };
      } catch (e) {
        if (!(e instanceof ShellSessionError) || e.code === 'COMMAND_OUTCOME_UNKNOWN') throw e;
        this._sessionError = e;
      }
    }
    const r = await runShell(this.addr, this.serial, cmd, { timeout, v2: this._v2 });
    if (!r.usedV2) this._v2 = false;
    this._timing(cmd, t0);
    return { stdout: r.stdout.toString('utf8'), stderr: r.stderr.toString('utf8'), code: r.code, raw: r.stdout, via: r.usedV2 ? 'shell' : 'exec' };
  }

  _timing(cmd, t0) {
    const safeCmd = cmd.startsWith('input text ') ? 'input text [REDACTED]'
      : cmd.startsWith('am start -a android.intent.action.VIEW -d ') ? 'open_url [REDACTED]' : cmd;
    this.timings.push({ cmd: safeCmd.slice(0, 60), ms: Date.now() - t0 });
    if (this.timings.length > 200) this.timings.shift();
  }

  async runOk(cmd, what) {
    const r = await this.run(cmd);
    if (r.code) {
      const error = new AdbError(`${what || cmd} failed (exit ${r.code}): ${(r.stderr || r.stdout).trim().slice(0, 200)}`, { code: 'COMMAND_FAILED', exitCode: r.code });
      throw error;
    }
    return r;
  }

  // ---- observe ----
  async _dump() {
    if (this._dumpMode === 'tty') {
      try {
        const r = await this.run('uiautomator dump /dev/tty', { timeout: 20000 });
        const xml = xmlOf(r.stdout);
        if (xml) return xml;
      } catch { /* older/newer devices need the file variant */ }
      this._dumpMode = 'file';
    }
    const path = `/data/local/tmp/adbk-${process.pid}.xml`;
    const r = await this.run(`uiautomator dump ${path} >/dev/null 2>&1; cat ${path} 2>/dev/null; rm -f ${path}`, { timeout: 20000 });
    const xml = xmlOf(r.stdout);
    if (!xml) throw new AdbError('uiautomator dump failed: ' + (r.stderr || r.stdout).trim().slice(0, 200));
    return xml;
  }

  async snapshot({ diff = false, ocr = false } = {}) {
    if (typeof ocr !== 'boolean') throw new TypeError('ocr must be boolean');
    await this._ensureServer();
    const t0 = Date.now();
    let xml = null, via = 'shell';
    if (this.server) {
      try { xml = await this.server.snapshotXml(); via = 'server'; }
      catch (e) { await this._dropServer(e); }
    }
    if (!xml) xml = await this._dump();
    const snapshot = this._snapshotFromXml(xml, via, t0, diff);
    return ocr ? withOcr(this, snapshot) : snapshot;
  }

  _snapshotFromXml(xml, via, t0, diff = false) {
    // Only reuse a parse after a new read confirms byte-for-byte equivalent XML.
    let parsed = this._parsed;
    if (!parsed || parsed.xml !== xml) {
      const nodes = parseHierarchy(xml);
      const root = nodes[0];
      const screen = root ? { w: root.bounds.x2, h: root.bounds.y2 } : { w: 0, h: 0 };
      const items = nodes.filter((n) => isInteresting(n, screen)).map((n, ref) => ({ ...n, ref }));
      const app = pickApp(nodes);
      const hash = crypto.createHash('sha1').update(items.map((n) => `${n.cls}|${n.text}|${n.desc}|${n.id}|${n.cx},${n.cy}|${n.checked}`).join('\n')).digest('hex');
      parsed = { xml, items, screen, app, hash, text: compact(items, screen, app) };
      this._parsed = xml.length <= 1024 * 1024 ? parsed : null;
    }
    const { app, hash, text } = parsed;
    const screen = { ...parsed.screen };
    const items = parsed.items.map(item => ({ ...item, bounds: { ...item.bounds } }));
    const prev = this._last;
    const ms = Date.now() - t0;
    const snap = { items, screen, app, hash, text, ms, via, at: Date.now() };
    if (diff) snap.diff = diffSnapshots(prev, snap);
    this.metrics.record('snapshot', ms, { via });
    this._last = snap;
    this._observedAt = performance.now();
    return snap;
  }

  async observe() { return this.snapshot({ diff: true }); }

  async screenshot(opts = {}) {
    await this._ensureServer();
    const format = opts.format || 'png';
    const t0 = Date.now();
    let buf = null, via = 'shell';
    if (this.server) {
      try {
        buf = await this.server.screenshot({ ...opts, format });
        via = 'server';
      } catch (e) {
        if (e instanceof AdbError) throw e;
        await this._dropServer(e);
      }
    }
    if (buf) {
      if (format === 'png' ? buf.length < 8 || !buf.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) : buf.length < 3 || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) throw new AdbError(`screenshot is not ${format.toUpperCase()}`);
    } else {
      const r = await runShell(this.addr, this.serial, 'screencap -p', { timeout: 20000, v2: this._v2 });
      if (!r.usedV2) this._v2 = false;
      buf = r.stdout;
      if (buf.length < 8 || buf.readUInt32BE(0) !== 0x89504e47) throw new AdbError('screencap did not return a PNG');
    }
    this.metrics.record('screenshot', Date.now() - t0, { via, format, bytes: buf.length });
    if (opts.path != null) {
      if (typeof opts.path !== 'string' || !opts.path || opts.path.includes('\0')) throw new TypeError('invalid screenshot path');
      writePrivate(opts.path, buf);
      return buf;
    }
    return buf;
  }

  async screenSize() {
    if (this._last?.screen.w) return this._last.screen;
    await this._ensureServer();
    if (this.server) {
      try { const s = await this.server.size(); if (s?.w) return s; }
      catch (e) { await this._dropServer(e); }
    }
    const r = await this.run('wm size');
    const m = [...r.stdout.matchAll(/(\d+)x(\d+)/g)].pop();
    if (!m) throw new AdbError('could not read screen size');
    return { w: +m[1], h: +m[2] };
  }

  // ---- waiting (replaces sleeps) ----
  async waitFor(sel, { timeout = 5000, interval = 150, gone = false } = {}) {
    const end = Date.now() + timeout; let snap;
    for (;;) {
      snap = await this.snapshot();
      const node = findNode(snap.items, sel);
      if (gone ? !node : node) return node || null;
      if (Date.now() >= end) throw new ElementNotFound(sel, snap, gone);
      await sleep(interval);
    }
  }

  async waitIdle({ stableMs = 300, timeout = 3000, minDelay = 0, until, recheckOnce = false } = {}) {
    validateDestination(until);
    nonnegative(stableMs, 'stableMs');
    nonnegative(timeout, 'timeout');
    if (minDelay) await sleep(minDelay);
    const end = Date.now() + timeout;
    let prev = null, since = 0, snap;
    let events = true, reads = 0;
    for (;;) {
      const start = Date.now();
      const server = this.server;
      if (events && server?.ready && !server.ended && server.settleXml && end > start) {
        let result;
        try {
          result = await server.settleXml({
            stableMs, timeout: end - start, waitForChange: !!snap && !(recheckOnce && reads === 1),
          });
        } catch (error) {
          if (this.server === server) await this._dropServer(error);
        }
        if (result) {
          snap = this._snapshotFromXml(result.xml, 'server', start);
          snap.settled = result.settled && Date.now() <= end;
          if (until == null || findNode(snap.items, until)) return snap;
          if (!snap.settled || Date.now() >= end) throw new ElementNotFound(until, snap);
          // A transition can finish between the first hierarchy and event registration.
          // Give fastTap one more quiet-window read before waiting for a new event.
          reads++;
          continue;
        }
        events = false;
      }
      snap = await this.snapshot();
      if (until != null && !findNode(snap.items, until)) {
        if (Date.now() >= end) throw new ElementNotFound(until, snap);
        prev = null;
      } else if (snap.hash === prev) { if (Date.now() - since >= stableMs) { snap.settled = true; return snap; } }
      else { prev = snap.hash; since = Date.now(); }
      if (Date.now() >= end) { snap.settled = false; return snap; }
      await sleep(40);
    }
  }

  async _resolve(sel, o) {
    if (sel && typeof sel === 'object' && sel.x != null && sel.y != null) return { cx: nonnegative(sel.x, 'x'), cy: nonnegative(sel.y, 'y'), text: '', desc: `(${sel.x},${sel.y})` };
    if (sel && typeof sel === 'object' && sel.ref != null) {
      const n = Number.isSafeInteger(sel.ref) && this._last?.items[sel.ref];
      const current = n && (await this.snapshot()).items[sel.ref];
      if (!n || !isDeepStrictEqual(n, current)) {
        const err = new Error(`ref ${sel.ref} is stale or not in the last snapshot (items: ${this._last?.items.length ?? 0}); take a new snapshot or use text/id`);
        err.code = 'STALE_REF';
        throw err;
      }
      return n;
    }
    return this.waitFor(sel, { timeout: o.timeout, interval: o.interval });
  }

  // ---- act ----
  async tap(sel, o = {}) {
    validateDestination(o.until);
    if (o.fastTap === true) {
      if (o.settle === false || o.until == null) throw new TypeError('fastTap requires settling with a destination');
      o = { ...o, stableMs: o.stableMs ?? 10 };
    }
    nonnegative(o.stableMs ?? 180, 'stableMs');
    nonnegative(o.settleTimeout ?? 2000, 'settleTimeout');
    const n = await this._resolve(sel, o);
    if (o.fastTap === true) {
      // Resolve refs against the caller's observation before refreshing it.
      // Named selectors and refs already took a fresh snapshot in _resolve.
      let before = this._last;
      if (sel?.x != null && sel?.y != null) {
        const reuse = before && before === o.before && performance.now() - this._observedAt <= 50;
        if (!reuse) before = await this.snapshot();
      }
      this._observedAt = -Infinity;
      if (findNode(before.items, o.until)) throw new Error('fastTap destination is already visible');
    }
    await this._ensureServer();
    if (this.server) await this._runServerMutation((s) => s.tap(n.cx, n.cy, o.fastTap === true));
    else await this.runOk(`input tap ${n.cx} ${n.cy}`, 'tap');
    const snap = o.settle === false ? null : await this.waitIdle({ until: o.until, recheckOnce: o.fastTap === true, minDelay: this.server?.settleXml && o.until != null && o.stableMs != null ? 0 : 80, stableMs: o.stableMs ?? 180, timeout: o.settleTimeout ?? 2000 });
    return { tapped: n.ref != null ? describe(n) : n.desc, settled: snap ? snap.settled : undefined, via: this.server ? 'server' : 'shell' };
  }

  async doubleTap(sel, o = {}) {
    const n = await this._resolve(sel, o);
    await this._ensureServer();
    if (this.server) await this._runServerMutation((s) => s.doubleTap(n.cx, n.cy));
    else { await this.runOk(`input tap ${n.cx} ${n.cy}`, 'tap'); await sleep(90); await this.runOk(`input tap ${n.cx} ${n.cy}`, 'tap'); }
    const snap = o.settle === false ? null : await this.waitIdle({ minDelay: 80, stableMs: o.stableMs ?? 180, timeout: o.settleTimeout ?? 2000 });
    return { doubleTapped: describe(n), settled: snap ? snap.settled : undefined };
  }

  async longPress(sel, o = {}) {
    const n = await this._resolve(sel, o);
    const ms = nonnegative(o.ms ?? 700, 'duration');
    await this._ensureServer();
    if (this.server) await this._runServerMutation((s) => s.longPress(n.cx, n.cy, ms));
    else await this.runOk(`input swipe ${n.cx} ${n.cy} ${n.cx} ${n.cy} ${ms}`, 'long_press');
    const snap = o.settle === false ? null : await this.waitIdle({ minDelay: 80, stableMs: o.stableMs ?? 180, timeout: o.settleTimeout ?? 2000 });
    return { longPressed: describe(n), settled: snap ? snap.settled : undefined };
  }

  async type(value, { into, submit = false, timeout, settle = true } = {}) {
    if (into != null) { await this.tap(into, { settle: false, timeout }); await sleep(80); }
    await this._ensureServer();
    if (this.server) await this._runServerMutation((s) => s.type(value));
    else {
      if (/[^\x20-\x7e]/.test(value)) throw new Error('type(): non-ASCII needs the on-device server (automatic when available) or an ADB keyboard; shell `input text` only supports printable ASCII');
      await this.runOk(`input text ${q(value.replace(/ /g, '%s'))}`, 'type');
    }
    if (submit) await this.key('enter');
    const snap = settle && this.server ? await this.waitIdle({ minDelay: 0, stableMs: 120, timeout: 1200 }) : null;
    return { typed: value.length + ' chars', via: this.server ? 'server' : 'shell', settled: snap ? snap.settled : undefined };
  }

  async key(name) {
    const code = typeof name === 'number'
      ? (Number.isInteger(name) && name >= 0 ? name : null)
      : KEYS[String(name).toLowerCase()] ?? (/^KEYCODE_[A-Z0-9_]+$/.test(name) ? name : null);
    if (code == null) throw new Error(`unknown key ${name}. Known: ${Object.keys(KEYS).join(', ')}`);
    await this._ensureServer();
    if (this.server) await this._runServerMutation((s) => s.key(code));
    else await this.runOk(`input keyevent ${code}`, 'key');
    return { key: name };
  }

  async swipe(x1, y1, x2, y2, ms = 300) {
    [x1, y1, x2, y2, ms].forEach((v) => nonnegative(v, 'swipe coordinate or duration'));
    await this._ensureServer();
    if (this.server) await this._runServerMutation((s) => s.swipe(x1, y1, x2, y2, ms));
    else await this.runOk(`input swipe ${[x1, y1, x2, y2, ms].map((v) => Math.round(v)).join(' ')}`, 'swipe');
    return { swiped: [x1, y1, x2, y2] };
  }

  async scroll(direction = 'down', { amount = 0.5 } = {}) {
    const { w, h } = await this.screenSize();
    const cx = w / 2, cy = h / 2, dy = h * amount * 0.4, dx = w * amount * 0.4;
    const m = { down: [cx, cy + dy, cx, cy - dy], up: [cx, cy - dy, cx, cy + dy], left: [cx - dx, cy, cx + dx, cy], right: [cx + dx, cy, cx - dx, cy] }[direction];
    if (!m) throw new Error(`unknown scroll direction ${direction}`);
    return this.swipe(...m);
  }

  // ---- app / device state (the bits human testers do before a scenario) ----
  async launch(pkg) {
    need(PKG, pkg, 'package');
    let component = this._launchCache.get(pkg) || '';
    if (!component) {
      try {
        const r = await this.run(`cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER ${pkg}`, { timeout: 5000 });
        component = (r.stdout || '').trim().split('\n').filter(Boolean).pop() || '';
        if (component.includes('/') && /^[A-Za-z0-9._/$]+$/.test(component)) this._launchCache.set(pkg, component);
      } catch { /* older Android: use monkey */ }
    }
    let started = false;
    if (component.includes('/') && /^[A-Za-z0-9._/$]+$/.test(component)) {
      try {
        const r = await this.run(`am start -W -n ${q(component)}`, { timeout: 15000 });
        started = !/\bError\b|Exception/.test(r.stdout + r.stderr);
        if (!started) this._launchCache.delete(pkg);
      } catch { this._launchCache.delete(pkg); }
    }
    if (!started) {
      const r = await this.run(`monkey -p ${pkg} -c android.intent.category.LAUNCHER 1`, { timeout: 15000 });
      if (!/Events injected: 1/.test(r.stdout)) throw new Error(`could not launch ${pkg}: ${(r.stderr || r.stdout).trim().slice(0, 200)}`);
    }
    const snap = await this.waitIdle({ minDelay: 100, timeout: 4000 });
    return { launched: pkg, settled: snap.settled };
  }

  async openUrl(url) {
    if (typeof url !== 'string' || !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url) || /[\r\n\0]/.test(url)) {
      throw new TypeError('invalid URL');
    }
    await this.runOk(`am start -a android.intent.action.VIEW -d ${q(url)}`, 'open_url');
    return { opened: url };
  }

  async clear(pkg, { force = false } = {}) {
    need(PKG, pkg, 'package');
    if (!force && (pkg === 'android' || pkg === 'com.android.systemui' || pkg === 'com.android.providers.settings')) {
      throw new Error(`refusing to clear protected system package ${pkg} without { force: true }`);
    }
    const r = await this.run(`pm clear ${pkg}`);
    if (!/Success/.test(r.stdout)) throw new Error(`pm clear ${pkg} failed: ${(r.stderr || r.stdout).trim()}`);
    return { cleared: pkg };
  }

  async grant(pkg, perm) { await this.runOk(`pm grant ${need(PKG, pkg, 'package')} ${need(PKG, perm, 'permission')}`, 'grant'); return { granted: perm }; }
  async revoke(pkg, perm) { await this.runOk(`pm revoke ${need(PKG, pkg, 'package')} ${need(PKG, perm, 'permission')}`, 'revoke'); return { revoked: perm }; }

  async animations(off = true) {
    const v = off ? 0 : 1;
    await this.runOk(['window_animation_scale', 'transition_animation_scale', 'animator_duration_scale'].map((k) => `settings put global ${k} ${v}`).join('; '), 'animations');
    return { animations: off ? 'off' : 'on' };
  }

  async stayAwake(on = true) {
    await this.runOk(`svc power stayon ${on ? 'true' : 'false'}`, 'stay_awake');
    return { stayAwake: !!on };
  }

  async wake() {
    await this.runOk('input keyevent 224', 'wake');
    return { awake: true };
  }

  async unlock() {
    await this.runOk('wm dismiss-keyguard', 'unlock');
    await sleep(150);
    return { unlocked: true };
  }

  async orientation(mode) {
    const r = mode === 'landscape' ? 1 : mode === 'portrait' ? 0 : null;
    if (r == null) throw new Error(`orientation must be portrait or landscape, got ${mode}`);
    await this.runOk(`settings put system accelerometer_rotation 0; settings put system user_rotation ${r}`, 'orientation');
    return { orientation: mode };
  }

  async immersive(on = true) {
    await this.runOk(`settings put global policy_control ${on ? 'immersive.full=*' : 'null'}`, 'immersive');
    return { immersive: !!on };
  }

  async controls(opts = {}) {
    const out = {};
    if (opts.animations != null) out.animations = (await this.animations(opts.animations)).animations;
    if (opts.stayAwake != null) out.stayAwake = (await this.stayAwake(opts.stayAwake)).stayAwake;
    if (opts.wake) out.wake = (await this.wake()).awake;
    if (opts.unlock) out.unlock = (await this.unlock()).unlocked;
    if (opts.orientation) out.orientation = (await this.orientation(opts.orientation)).orientation;
    if (opts.immersive != null) out.immersive = (await this.immersive(opts.immersive)).immersive;
    return out;
  }

  async deviceInfo() {
    const r = await this.run('getprop ro.product.manufacturer; getprop ro.product.model; getprop ro.build.version.release; getprop ro.build.version.sdk; wm size');
    const lines = r.stdout.split('\n').map((s) => s.trim()).filter(Boolean);
    const size = [...r.stdout.matchAll(/(\d+)x(\d+)/g)].pop();
    return {
      serial: this.serial, manufacturer: lines[0] || '', model: lines[1] || '', android: lines[2] || '', sdk: Number(lines[3]) || null,
      screen: size ? { w: +size[1], h: +size[2] } : null, backend: this.server ? 'server' : 'shell', persistent: !!this.session,
      serverMode: this.server ? (this.server.instrumentation ? 'instrumentation' : 'uiautomator') : null,
      serverHint: /INJECT_EVENTS|injection denied|SecurityException/i.test(this._serverError?.message ?? '')
        ? 'Android denied input. Check device debugging policy and test permissions. Verify the screen before retrying.'
        : this._serverError && this._backendPref !== 'instrumentation'
          ? 'If the legacy runner is restricted, install the optional test APK and select backend instrumentation.'
          : null,
      serverError: this._serverError ? String(this._serverError.message).slice(0, 300) : null,
      sessionError: this._sessionError ? String(this._sessionError.message).slice(0, 300) : null,
    };
  }

  async close() {
    await Promise.allSettled([this._starting, this._initPromise]);
    try { await this.server?.close(); } catch { /* best effort */ }
    try { this.session?.close(); } catch { /* best effort */ }
    this.server = null; this.session = null; this._parsed = null;
  }
}

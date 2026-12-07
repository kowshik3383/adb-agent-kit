import crypto from 'node:crypto';
import { adbAddress, listDevices, runShell, AdbError } from './protocol.js';
import { parseHierarchy, isInteresting, compact, pickApp, findNode, describe } from './ui.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PKG = /^[A-Za-z0-9._]+$/;
const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
const need = (re, v, what) => { if (!re.test(v || '')) throw new Error(`invalid ${what}: ${JSON.stringify(v)}`); return v; };

const KEYS = { back: 4, home: 3, enter: 66, tab: 61, delete: 67, backspace: 67, search: 84, menu: 82, recents: 187, power: 26,
  volume_up: 24, volume_down: 25, dpad_up: 19, dpad_down: 20, dpad_left: 21, dpad_right: 22, escape: 111 };

export class ElementNotFound extends Error {
  constructor(sel, snapshot, gone = false) {
    super(gone ? `element still present: ${JSON.stringify(sel)}` : `element not found: ${JSON.stringify(sel)}`);
    this.name = 'ElementNotFound'; this.snapshot = snapshot;
  }
}

export class Device {
  constructor({ serial, addr }) { this.serial = serial; this.addr = addr; this._v2 = true; this._last = null; this.timings = []; }

  static async connect({ serial, host, port, env } = {}) {
    const addr = host ? { host, port: port || 5037 } : adbAddress(env || process.env);
    const devs = await listDevices(addr);
    if (serial) {
      const d = devs.find((x) => x.serial === serial);
      if (!d) throw new AdbError(`device ${serial} not found. Connected: ${devs.map((x) => x.serial).join(', ') || 'none'}`);
      if (d.state !== 'device') throw new AdbError(`device ${serial} is "${d.state}" (unauthorized? accept the USB debugging prompt on the phone)`);
    } else {
      const online = devs.filter((x) => x.state === 'device');
      if (!online.length) throw new AdbError(`no online Android device. Seen: ${devs.map((x) => `${x.serial}(${x.state})`).join(', ') || 'none'}`);
      if (online.length > 1) throw new AdbError(`multiple devices connected, pass a serial: ${online.map((x) => x.serial).join(', ')}`);
      serial = online[0].serial;
    }
    return new Device({ serial, addr });
  }

  // ---- low level ----
  async run(cmd, { timeout } = {}) {
    const t0 = Date.now();
    const r = await runShell(this.addr, this.serial, cmd, { timeout, v2: this._v2 });
    if (!r.usedV2) this._v2 = false;
    this.timings.push({ cmd: cmd.slice(0, 60), ms: Date.now() - t0 });
    if (this.timings.length > 200) this.timings.shift();
    return { stdout: r.stdout.toString('utf8'), stderr: r.stderr.toString('utf8'), code: r.code, raw: r.stdout };
  }
  async runOk(cmd, what) {
    const r = await this.run(cmd);
    if (r.code) throw new Error(`${what || cmd} failed (exit ${r.code}): ${(r.stderr || r.stdout).trim().slice(0, 200)}`);
    return r;
  }

  // ---- observe ----
  async snapshot() {
    const t0 = Date.now();
    const r = await this.run('uiautomator dump /dev/tty', { timeout: 20000 });
    if (!r.stdout.includes('<hierarchy')) throw new AdbError('uiautomator dump failed: ' + (r.stderr || r.stdout).trim().slice(0, 200));
    const nodes = parseHierarchy(r.stdout);
    const root = nodes[0];
    const screen = root ? { w: root.bounds.x2, h: root.bounds.y2 } : { w: 0, h: 0 };
    const items = nodes.filter((n) => isInteresting(n, screen)).map((n, ref) => ({ ...n, ref }));
    const app = pickApp(nodes);
    const hash = crypto.createHash('sha1').update(items.map((n) => `${n.cls}|${n.text}|${n.desc}|${n.id}|${n.cx},${n.cy}|${n.checked}`).join('\n')).digest('hex');
    const snap = { items, screen, app, hash, text: compact(items, screen, app), ms: Date.now() - t0, at: Date.now() };
    this._last = snap;
    return snap;
  }

  async screenshot() {
    const r = await this.run('screencap -p', { timeout: 20000 });
    const png = r.raw;
    if (png.length < 8 || png.readUInt32BE(0) !== 0x89504e47) throw new AdbError('screencap did not return a PNG');
    return png;
  }

  async screenSize() {
    if (this._last?.screen.w) return this._last.screen;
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

  async waitIdle({ stableMs = 300, timeout = 3000, minDelay = 0 } = {}) {
    if (minDelay) await sleep(minDelay);
    const end = Date.now() + timeout; let prev = null, since = 0, snap;
    for (;;) {
      snap = await this.snapshot();
      if (snap.hash === prev) { if (Date.now() - since >= stableMs) { snap.settled = true; return snap; } }
      else { prev = snap.hash; since = Date.now(); }
      if (Date.now() >= end) { snap.settled = false; return snap; }
    }
  }

  async _resolve(sel, o) {
    if (sel && typeof sel === 'object' && sel.x != null && sel.y != null) return { cx: sel.x, cy: sel.y, text: '', desc: `(${sel.x},${sel.y})` };
    if (sel && typeof sel === 'object' && sel.ref != null) {
      const n = this._last?.items[sel.ref];
      if (!n) throw new Error(`ref ${sel.ref} not in the last snapshot; take a new snapshot`);
      return n;
    }
    return this.waitFor(sel, { timeout: o.timeout, interval: o.interval });
  }

  // ---- act ----
  async tap(sel, o = {}) {
    const n = await this._resolve(sel, o);
    await this.runOk(`input tap ${n.cx} ${n.cy}`, 'tap');
    const snap = o.settle === false ? null : await this.waitIdle({ minDelay: 120 });
    return { tapped: n.ref != null ? describe(n) : n.desc, settled: snap ? snap.settled : undefined };
  }

  async type(value, { into, submit = false, timeout } = {}) {
    if (/[^\x20-\x7e]/.test(value)) throw new Error('type(): only printable ASCII is supported by `input text` (non-ASCII needs an on-device keyboard; on the roadmap)');
    if (into != null) await this.tap(into, { settle: false, timeout });
    await this.runOk(`input text ${q(value.replace(/ /g, '%s'))}`, 'type');
    if (submit) await this.key('enter');
    return { typed: value.length + ' chars' };
  }

  async key(name) {
    const code = typeof name === 'number' ? name : KEYS[String(name).toLowerCase()] ?? (/^KEYCODE_[A-Z0-9_]+$/.test(name) ? name : null);
    if (code == null) throw new Error(`unknown key ${name}. Known: ${Object.keys(KEYS).join(', ')}`);
    await this.runOk(`input keyevent ${code}`, 'key');
    return { key: name };
  }

  async swipe(x1, y1, x2, y2, ms = 300) {
    await this.runOk(`input swipe ${[x1, y1, x2, y2, ms].map((v) => Math.round(v)).join(' ')}`, 'swipe');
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
    const r = await this.run(`monkey -p ${pkg} -c android.intent.category.LAUNCHER 1`);
    if (!/Events injected: 1/.test(r.stdout)) throw new Error(`could not launch ${pkg}: ${(r.stderr || r.stdout).trim().slice(0, 200)}`);
    const snap = await this.waitIdle({ minDelay: 200, timeout: 5000 });
    return { launched: pkg, settled: snap.settled };
  }
  async openUrl(url) { await this.runOk(`am start -a android.intent.action.VIEW -d ${q(url)}`, 'open_url'); return { opened: url }; }
  async clear(pkg) {
    need(PKG, pkg, 'package');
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
}

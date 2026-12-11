import { Device } from './device.js';

function validateConcurrency(value) {
  if (!Number.isSafeInteger(value) || value < 1) throw new RangeError('concurrency must be a positive integer');
}

export class DevicePool {
  constructor(devices) {
    this.devices = [...devices];
    if (new Set(this.devices.map(d => d.serial)).size !== this.devices.length) throw new Error('duplicate device serial');
    this.busy = new Set();
    this.cursor = 0;
    this.closed = false;
  }

  static async connect({ serials = [], concurrency = undefined, ...opts } = {}) {
    if (!Array.isArray(serials) || !serials.length || serials.some(s => typeof s !== 'string' || !s.trim())) throw new Error('DevicePool.connect needs serials: [serial, ...]');
    if (new Set(serials).size !== serials.length) throw new Error('duplicate device serial');
    const limit = concurrency === undefined ? serials.length : concurrency;
    validateConcurrency(limit);
    const devices = new Array(serials.length);
    let next = 0;
    let failed = false;
    let failure;
    await Promise.all(Array.from({ length: Math.min(limit, serials.length) }, async () => {
      while (!failed && next < serials.length) {
        const i = next++;
        try { devices[i] = await Device.connect({ serial: serials[i], ...opts }); }
        catch (e) { if (!failed) { failed = true; failure = e; } }
      }
    }));
    if (failed) {
      await Promise.allSettled(devices.filter(Boolean).map(async d => d.close()));
      throw failure;
    }
    return new DevicePool(devices);
  }

  get size() { return this.devices.length; }
  get available() { return this.closed ? [] : this.devices.filter(d => !this.busy.has(d.serial)); }

  acquire({ serial } = {}) {
    if (this.closed) throw new Error('device pool is closed');
    let d;
    if (serial) d = this.devices.find(x => x.serial === serial);
    else {
      for (let i = 0; i < this.size; i++) {
        const index = (this.cursor + i) % this.size;
        const candidate = this.devices[index];
        if (!this.busy.has(candidate.serial)) {
          d = candidate;
          this.cursor = (index + 1) % this.size;
          break;
        }
      }
    }
    if (!d) throw new Error(serial ? `device ${serial} is not in the pool` : 'no free device in the pool');
    if (this.busy.has(d.serial)) throw new Error(`device ${d.serial} is busy`);
    this.busy.add(d.serial);
    let released = false;
    return {
      device: d,
      release: () => {
        if (released) return;
        released = true;
        this.busy.delete(d.serial);
        if (!this.busy.size && this.resolveDrain) {
          const resolve = this.resolveDrain;
          this.resolveDrain = undefined;
          resolve();
        }
      },
    };
  }

  async run(fn, opts) {
    const { device, release } = this.acquire(opts);
    try { return await fn(device); } finally { release(); }
  }

  async runOnAll(fn, { concurrency = Math.max(1, this.size) } = {}) {
    validateConcurrency(concurrency);
    if (this.closed) throw new Error('device pool is closed');
    const queue = [...this.devices];
    const out = new Map();
    await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
      for (;;) {
        const d = queue.shift();
        if (!d) return;
        try { out.set(d.serial, { ok: true, value: await this.run(fn, { serial: d.serial }) }); }
        catch (e) { out.set(d.serial, { ok: false, error: e instanceof Error ? e.message : String(e) }); }
      }
    }));
    return out;
  }

  async close() {
    if (!this.closePromise) {
      this.closed = true;
      const drained = this.busy.size
        ? new Promise(resolve => { this.resolveDrain = resolve; })
        : Promise.resolve();
      this.closePromise = drained.then(async () => {
        await Promise.allSettled(this.devices.map(async d => d.close()));
      });
    }
    await this.closePromise;
  }
}

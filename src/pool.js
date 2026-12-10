// Runs the same scenario on several devices without sharing a device between jobs.
import { Device } from './device.js';

export class DevicePool {
  constructor(devices) {
    this.devices = devices;
    this.busy = new Set();
  }

  static async connect({ serials = [], concurrency, ...opts } = {}) {
    const list = serials.length ? serials : [];
    if (!list.length) throw new Error('DevicePool.connect needs serials: [serial, ...]');
    const devices = await Promise.all(list.map((serial) => Device.connect({ serial, ...opts })));
    return new DevicePool(devices);
  }

  get size() { return this.devices.length; }
  get available() { return this.devices.filter((d) => !this.busy.has(d.serial)); }

  acquire({ serial } = {}) {
    let d;
    if (serial) d = this.devices.find((x) => x.serial === serial);
    else d = this.available[0];
    if (!d) throw new Error(serial ? `device ${serial} is not in the pool` : 'no free device in the pool');
    if (this.busy.has(d.serial)) throw new Error(`device ${d.serial} is busy`);
    this.busy.add(d.serial);
    let released = false;
    return {
      device: d,
      release: () => { if (!released) { released = true; this.busy.delete(d.serial); } },
    };
  }

  async run(fn, opts) {
    const { device, release } = this.acquire(opts);
    try { return await fn(device); } finally { release(); }
  }

  async runOnAll(fn, { concurrency = this.devices.length } = {}) {
    const queue = [...this.devices];
    const out = new Map();
    const workers = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
      for (;;) {
        const d = queue.shift();
        if (!d) return;
        try { out.set(d.serial, { ok: true, value: await fn(d) }); }
        catch (e) { out.set(d.serial, { ok: false, error: e.message }); }
      }
    });
    await Promise.all(workers);
    return out;
  }

  async close() { await Promise.all(this.devices.map((d) => d.close().catch(() => {}))); }
}

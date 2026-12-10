// Platform-neutral facade. Android is implemented; iOS is intentionally a stub with the
// same surface so a future driver does not require changes in callers.
import { Device } from './device.js';
import { runSteps, formatResult } from './steps.js';

export class UnsupportedPlatformError extends Error {
  constructor(message) { super(message); this.name = 'UnsupportedPlatformError'; }
}

export class Platform {
  get capabilities() { return { snapshot: true, tap: true, type: true, screenshot: true, multiDevice: true }; }
  async snapshot() { throw new Error('not implemented'); }
  async act() { throw new Error('not implemented'); }
  async screenshot() { throw new Error('not implemented'); }
  async info() { throw new Error('not implemented'); }
  async controls() { throw new Error('not implemented'); }
  async close() {}
}

export class AndroidPlatform extends Platform {
  constructor(device) { super(); this.device = device; }
  static async connect(opts) { return new AndroidPlatform(await Device.connect(opts)); }
  get serial() { return this.device.serial; }
  get capabilities() { return { ...super.capabilities, persistentShell: true, onDeviceServer: !!this.device.server }; }
  async snapshot(opts) { return this.device.snapshot(opts); }
  async act(steps, opts) { return runSteps(this.device, steps, opts); }
  async screenshot(opts) { return this.device.screenshot(opts); }
  async observe() { return this.device.observe(); }
  async info() { return this.device.deviceInfo(); }
  async controls(opts) { return this.device.controls(opts); }
  async close() { return this.device.close(); }
  format(result) { return formatResult(result); }
}

export class IosPlatform extends Platform {
  static async connect() {
    throw new UnsupportedPlatformError('iOS is not implemented yet. The Android driver is the reference; implement a WebDriverAgent/XCUITest transport with the same Platform interface. See the roadmap.');
  }
  get capabilities() { return { snapshot: false, tap: false, type: false, screenshot: false, multiDevice: false, stub: true }; }
}

export async function createPlatform({ platform = 'android', ...opts } = {}) {
  if (platform === 'android') return AndroidPlatform.connect(opts);
  if (platform === 'ios') return IosPlatform.connect(opts);
  throw new UnsupportedPlatformError(`unknown platform: ${platform}. Known: android, ios (stub)`);
}

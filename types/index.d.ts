export type BackendPreference = 'auto' | 'server' | 'shell' | 'instrumentation';

export interface Selector {
  text?: string;
  textContains?: string;
  id?: string;
  desc?: string;
  ref?: number;
  x?: number;
  y?: number;
  index?: number;
}

type DestinationFields = Pick<Selector, 'text' | 'textContains' | 'id' | 'desc'>;
export type Destination = string | (DestinationFields & { index?: number } & {
  [K in keyof DestinationFields]-?: Required<Pick<DestinationFields, K>>
}[keyof DestinationFields]);

export interface ScreenSize {
  w: number;
  h: number;
}

export interface Snapshot {
  ocr?: {
    width: number;
    height: number;
    words: Array<{ text: string; confidence: number; x: number; y: number }>;
  };
  items: Array<Record<string, unknown>>;
  screen: ScreenSize;
  app: string | null;
  hash: string;
  text: string;
  ms: number;
  via: 'server' | 'shell';
  at: number;
  diff?: Record<string, unknown>;
}

export class AdbError extends Error {
  code: string;
  fail?: boolean;
  exitCode?: number;
}

export class ShellSessionError extends Error {
  code: string;
}

export class ElementNotFound extends Error {
  code: string;
  snapshot: Snapshot | null;
}

export class AmbiguousSelectorError extends Error {
  code: string;
  matchCount: number;
  matches: Array<Record<string, unknown>>;
}

export class Metrics {
  events: Array<Record<string, unknown>>;
  constructor(opts?: { trace?: string });
  record(op: string, ms: number, extra?: Record<string, unknown>): void;
  summary(): Record<string, unknown>;
}

export class Device {
  serial: string;
  metrics: Metrics;
  constructor(opts?: {
    serial?: string;
    addr?: { host: string; port: number };
    persistent?: boolean;
    backend?: BackendPreference;
    trace?: string;
    metrics?: Metrics;
    maxServerRestarts?: number;
    serverRetryCooldownMs?: number;
  });
  static connect(opts?: {
    serial?: string;
    host?: string;
    port?: number;
    env?: Record<string, string | undefined>;
    maxServerRestarts?: number;
    serverRetryCooldownMs?: number;
    persistent?: boolean;
    backend?: BackendPreference;
  }): Promise<Device>;
  run(cmd: string, opts?: { timeout?: number }): Promise<{ stdout: string; stderr: string; code: number | null; raw: Buffer; via: string }>;
  runOk(cmd: string, what?: string): Promise<{ stdout: string; stderr: string; code: number | null; raw: Buffer; via: string }>;
  snapshot(opts?: { diff?: boolean; ocr?: boolean }): Promise<Snapshot>;
  observe(): Promise<Snapshot>;
  screenshot(opts?: { format?: 'png' | 'jpeg'; maxWidth?: number; quality?: number; path?: string }): Promise<Buffer>;
  screenSize(): Promise<ScreenSize>;
  waitFor(sel: Selector | string, opts?: { timeout?: number; interval?: number; gone?: boolean }): Promise<Record<string, unknown> | null>;
  waitIdle(opts?: { stableMs?: number; timeout?: number; minDelay?: number; until?: Destination }): Promise<Snapshot & { settled: boolean }>;
  tap(sel: Selector | string, opts?: { fastTap?: boolean; before?: Snapshot; settle?: boolean; until?: Destination; stableMs?: number; settleTimeout?: number; timeout?: number; interval?: number }): Promise<Record<string, unknown>>;
  doubleTap(sel: Selector | string, opts?: { settle?: boolean; stableMs?: number; settleTimeout?: number; timeout?: number }): Promise<Record<string, unknown>>;
  longPress(sel: Selector | string, opts?: { ms?: number; settle?: boolean; stableMs?: number; settleTimeout?: number; timeout?: number }): Promise<Record<string, unknown>>;
  type(value: string, opts?: { into?: Selector | string; submit?: boolean; timeout?: number; settle?: boolean }): Promise<Record<string, unknown>>;
  key(name: string | number): Promise<{ key: string | number }>;
  swipe(x1: number, y1: number, x2: number, y2: number, ms?: number): Promise<{ swiped: number[] }>;
  scroll(direction?: 'up' | 'down' | 'left' | 'right', opts?: { amount?: number }): Promise<{ swiped: number[] }>;
  launch(pkg: string): Promise<{ launched: string; settled: boolean }>;
  openUrl(url: string): Promise<{ opened: string }>;
  clear(pkg: string, opts?: { force?: boolean }): Promise<{ cleared: string }>;
  grant(pkg: string, perm: string): Promise<{ granted: string }>;
  revoke(pkg: string, perm: string): Promise<{ revoked: string }>;
  controls(opts?: Record<string, unknown>): Promise<Record<string, unknown>>;
  deviceInfo(): Promise<Record<string, unknown>>;
  close(): Promise<void>;
}

export type PoolResult<T> = { ok: true; value: T } | { ok: false; error: string };

export class DevicePool {
  constructor(devices: Iterable<Device>);
  static connect(opts: Omit<NonNullable<Parameters<typeof Device.connect>[0]>, 'serial'> & {
    serials: string[];
    concurrency?: number;
  }): Promise<DevicePool>;
  readonly size: number;
  readonly available: Device[];
  readonly closed: boolean;
  acquire(opts?: { serial?: string }): { device: Device; release: () => void };
  run<T>(fn: (d: Device) => T | Promise<T>, opts?: { serial?: string }): Promise<T>;
  runOnAll<T>(fn: (d: Device) => T | Promise<T>, opts?: { concurrency?: number }): Promise<Map<string, PoolResult<T>>>;
  close(): Promise<void>;
}

export function runSteps(d: Device, steps: Array<Record<string, unknown>>, opts?: { stopOnError?: boolean }): Promise<{ ok: boolean; results: Array<Record<string, unknown>>; screen?: string | null }>;
export function recordSteps(d: Device, steps: Array<Record<string, unknown>>, file?: string, opts?: { stopOnError?: boolean }): Promise<Record<string, unknown>>;
export function replaySteps(d: Device, recording: string | Record<string, unknown>, opts?: { heal?: boolean; allowCoordinates?: boolean; stopOnError?: boolean; vars?: Record<string, unknown> }): Promise<Record<string, unknown>>;
export function createMcpServer(opts?: { input?: NodeJS.ReadableStream; output?: NodeJS.WritableStream; env?: Record<string, string | undefined>; idleTimeoutMs?: number }): { close: () => Promise<void> };

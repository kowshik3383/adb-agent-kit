// Tiny latency recorder. No dependencies; used by benchmarks and the MCP trace.
import fs from 'node:fs';

export function percentile(values, p) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.max(0, Math.ceil((p / 100) * s.length) - 1)];
}

export function summarize(samples) {
  const out = {};
  for (const [op, values] of Object.entries(samples)) {
    if (!values.length) continue;
    out[op] = {
      n: values.length,
      min: Math.round(Math.min(...values) * 10) / 10,
      p50: Math.round(percentile(values, 50) * 10) / 10,
      p95: Math.round(percentile(values, 95) * 10) / 10,
      max: Math.round(Math.max(...values) * 10) / 10,
    };
  }
  return out;
}

export class Metrics {
  constructor({ trace = process.env.ADBK_TRACE } = {}) {
    this.samples = {}; this.events = []; this.trace = trace || null;
  }
  record(op, ms, meta = {}) {
    (this.samples[op] ||= []).push(ms);
    const event = { at: Date.now(), op, ms: Math.round(ms * 10) / 10, ...meta };
    this.events.push(event);
    if (this.events.length > 5000) this.events.shift();
    if (this.trace) { try { fs.appendFileSync(this.trace, JSON.stringify(event) + '\n'); } catch { /* best effort */ } }
    return event;
  }
  summary() { return summarize(this.samples); }
  reset() { this.samples = {}; this.events = []; }
}

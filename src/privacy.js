import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

// Write beside the destination so rename cannot follow a swapped final symlink.
// Callers must choose a trusted parent directory.
export function writePrivate(file, data) {
  const target = path.resolve(file);
  const tmp = path.join(path.dirname(target), '.adbk-' + randomUUID());
  const existing = fs.lstatSync(target, { throwIfNoEntry: false });
  if (existing && !existing.isFile()) throw new Error('output must be a regular file');
  const fd = fs.openSync(tmp, 'wx', 0o600);
  try {
    try { fs.writeFileSync(fd, data); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, target);
  } catch (error) {
    fs.rmSync(tmp, { force: true });
    throw error;
  }
}

// A value can reappear truncated, escaped, or transformed in later UI text.
// Keep structured outcomes only for flows that type into a device.
export function publicResult(result) {
  if (!result.results?.some(r => r.step?.action === 'type')) return result;
  return {
    ok: result.ok,
    results: result.results.map(({ step, ok, ms, code }) => ({
      step: { action: step.action }, ok, ms, code,
      ...(!ok && { error: code || 'step failed (private flow)' }),
    })),
    healed: (result.healed || []).map(({ step, method }) => ({ step, method })),
  };
}

export function storedRecording(rec) {
  const inputs = new Map();
  const steps = rec.steps.map((original, index) => {
    const step = { ...original };
    delete step.screenAtFailure;
    delete step.error;
    delete step.detail;
    if (step.action === 'type' && step.value) {
      const variable = '{{input' + (index + 1) + '}}';
      inputs.set(String(step.value), variable);
      step.value = variable;
    }
    return step;
  });
  const values = [...inputs.keys()].sort((a, b) => b.length - a.length);
  // Replace exact echoes in selector strings without rewriting keys or markers.
  function scrub(value) {
    if (Array.isArray(value)) return value.map(scrub);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k,v]) => [k, scrub(v)]));
    if (typeof value !== 'string') return value;
    let output = '';
    while (value) {
      const match = values.find(input => value.startsWith(input));
      output += match ? inputs.get(match) : value[0];
      value = value.slice(match?.length ?? 1);
    }
    return output;
  }
  for (const step of steps) {
    for (const key of ['text', 'textContains', 'desc', 'into', 'until', 'target']) {
      if (Object.hasOwn(step, key) && values.length) step[key] = scrub(step[key]);
    }
  }
  return { ...rec, steps };
}

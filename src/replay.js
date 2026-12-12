// Record steps with stable targets, replay them, and self-heal when layouts move.
import fs from 'node:fs';
import path from 'node:path';
import { runStep } from './steps.js';
import { findNode, findMatches, describe, AmbiguousSelectorError } from './ui.js';

const SEL = ['text', 'textContains', 'id', 'desc', 'index'];
const MUTATING = new Set(['tap', 'double_tap', 'long_press', 'type', 'key', 'scroll', 'swipe', 'launch', 'open_url', 'clear', 'grant', 'revoke', 'controls', 'animations']);

const selectorOf = (o) => {
  const sel = {};
  for (const k of SEL) if (o && o[k] != null) sel[k] = o[k];
  return Object.keys(sel).length ? sel : null;
};

function targetOf(step) {
  if (step.action === 'type' && step.into != null) {
    const s = typeof step.into === 'string' ? { text: step.into } : step.into;
    return { kind: 'into', selector: selectorOf(s) };
  }
  const s = selectorOf(step);
  return s ? { kind: 'main', selector: s } : null;
}

function makeTarget(node, screen) {
  return {
    id: node.id || '', text: node.text || '', desc: node.desc || '', cls: node.cls || '',
    at: { x: node.cx, y: node.cy }, screen: { ...screen },
  };
}

async function ensureSnapshot(d) {
  if (!d._last || Date.now() - d._last.at > 400) await d.snapshot();
  return d._last;
}

export async function recordSteps(device, steps, file, { stopOnError = false } = {}) {
  const rec = {
    version: 1, createdAt: new Date().toISOString(), serial: device.serial,
    screen: null, steps: [],
  };
  let ok = true;
  for (const original of steps) {
    const step = { ...original };
    const aim = targetOf(step);
    if (aim) {
      const snap = await ensureSnapshot(device);
      if (!rec.screen) rec.screen = { ...snap.screen };
      const node = findNode(snap.items, aim.selector);
      if (node) step.target = { ...makeTarget(node, snap.screen), kind: aim.kind };
    }
    try {
      const detail = await runStep(device, original);
      step.ok = true; step.detail = detail;
    } catch (e) {
      ok = false; step.ok = false; step.error = e.message;
      if (e.snapshot) step.screenAtFailure = e.snapshot.text;
    }
    rec.steps.push(step);
    if (!ok && stopOnError) break;
  }
  rec.ok = ok;
  if (file) {
    fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
    fs.writeFileSync(path.resolve(file), JSON.stringify(rec, null, 2));
  }
  return rec;
}

function clearAim(step, kind) {
  if (kind === 'into') {
    step.into = null;
  } else {
    for (const k of [...SEL, 'ref', 'x', 'y']) delete step[k];
  }
}

function applyAim(step, kind, aim) {
  if (kind === 'into') step.into = aim;
  else Object.assign(step, aim);
}

function selectorCandidates(target) {
  const out = [];
  if (target.id) { out.push({ id: target.id }); out.push({ id: target.id.split('/').pop() }); }
  if (target.text) { out.push({ text: target.text }); out.push({ textContains: target.text }); }
  if (target.desc) out.push({ desc: target.desc });
  return out;
}

function uniqueMatch(items, sel) {
  const matches = findMatches(items, sel);
  if (!matches.length) return { node: null };
  if (sel && sel.index != null) {
    if (!matches[sel.index]) return { error: new Error(`selector index ${sel.index} is out of range (${matches.length} matches)`) };
    return { node: matches[sel.index] };
  }
  if (matches.length > 1) return { error: new AmbiguousSelectorError(sel, matches) };
  return { node: matches[0] };
}

function healAim(step, target, snap, recScreen, { allowCoordinates = false } = {}) {
  const kind = target.kind || 'main';
  const original = kind === 'into'
    ? (typeof step.into === 'string' ? { text: step.into } : selectorOf(step.into))
    : selectorOf(step);
  let ambiguous = null;
  if (original) {
    const found = uniqueMatch(snap.items, original);
    if (found.error) ambiguous = found.error;
    else if (found.node) return null;
  }
  for (const candidate of selectorCandidates(target)) {
    const found = uniqueMatch(snap.items, candidate);
    if (found.error) { ambiguous ||= found.error; continue; }
    if (found.node) {
      clearAim(step, kind);
      applyAim(step, kind, candidate);
      return { method: 'selector', selector: candidate, matched: describe(found.node) };
    }
  }
  if (ambiguous) throw ambiguous;
  if (allowCoordinates && target.at && recScreen?.w && snap.screen.w) {
    const x = Math.round(target.at.x * (snap.screen.w / recScreen.w));
    const y = Math.round(target.at.y * (snap.screen.h / recScreen.h));
    clearAim(step, kind);
    applyAim(step, kind, { x, y });
    return { method: 'coordinates', at: { x, y } };
  }
  throw new Error('replay target not found; coordinate fallback is disabled (pass allowCoordinates:true to opt in)');
}

function coordinateAim(step, target, snap, recScreen) {
  const kind = target.kind || 'main';
  if (!target.at || !recScreen?.w || !snap.screen.w) return false;
  const x = Math.round(target.at.x * (snap.screen.w / recScreen.w));
  const y = Math.round(target.at.y * (snap.screen.h / recScreen.h));
  clearAim(step, kind);
  applyAim(step, kind, { x, y });
  return true;
}

function substituteVars(val, vars) {
  if (typeof val === 'string') {
    return val.replace(/\{\{([A-Za-z0-9_.-]+)\}\}/g, (_, k) => {
      if (!(k in vars)) throw new Error(`missing replay variable: {{${k}}}`);
      return String(vars[k]);
    });
  }
  if (Array.isArray(val)) return val.map((v) => substituteVars(v, vars));
  if (val && typeof val === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(val)) out[k] = substituteVars(v, vars);
    return out;
  }
  return val;
}

export async function replaySteps(device, recording, { heal = true, allowCoordinates = false, stopOnError = true, vars = {} } = {}) {
  const rec = typeof recording === 'string' ? JSON.parse(fs.readFileSync(recording, 'utf8')) : recording;
  if (!rec || !Array.isArray(rec.steps)) throw new Error('not a recording: expected { version, steps: [...] }');
  const results = []; const healed = []; let ok = true;
  for (let i = 0; i < rec.steps.length; i++) {
    const saved = rec.steps[i];
    const rawStep = { ...saved };
    delete rawStep.ok; delete rawStep.detail; delete rawStep.error; delete rawStep.screenAtFailure; delete rawStep.target; delete rawStep.targetKind;
    const step = substituteVars(rawStep, vars);
    const target = saved.target;
    let snap = null;
    if (heal && target) {
      snap = await ensureSnapshot(device);
      try {
        const h = healAim(step, target, snap, target.screen || rec.screen, { allowCoordinates });
        if (h) healed.push({ step: i, action: step.action, ...h });
      } catch (e) {
        ok = false;
        results.push({ step, ok: false, ms: 0, error: e.message, ...(e.code ? { code: e.code } : {}) });
        if (stopOnError) break;
        continue;
      }
    }
    const t0 = Date.now();
    try {
      const detail = await runStep(device, step);
      results.push({ step, ok: true, ms: Date.now() - t0, detail });
    } catch (e) {
      if (heal && allowCoordinates && target && !step.x && !step.y && coordinateAim(step, target, snap || await ensureSnapshot(device), target.screen || rec.screen)) {
        try {
          const detail = await runStep(device, step);
          healed.push({ step: i, action: step.action, method: 'coordinates-retry', at: { x: step.x, y: step.y } });
          results.push({ step, ok: true, ms: Date.now() - t0, detail, retried: true });
          if (i < rec.steps.length - 1 && rec.steps[i + 1].target) await device.snapshot();
          continue;
        } catch (e2) { /* report the retry failure below */ void e2; }
      }
      ok = false;
      results.push({ step, ok: false, ms: Date.now() - t0, error: e.message });
      if (stopOnError) break;
    }
    if (i < rec.steps.length - 1 && rec.steps[i + 1].target) await device.snapshot();
  }
  let screen = device._last?.text || null;
  if (!screen) { try { screen = (await device.snapshot()).text; } catch { /* best effort */ } }
  return { ok, healed, results, screen };
}

export function formatReplay(r) {
  const lines = r.results.map((x, i) => {
    const { action } = x.step;
    return `${i + 1}. ${action} ${x.ok ? '✓' : '✗ ' + x.error} (${x.ms} ms)${x.retried ? ' [coordinate retry]' : ''}`;
  });
  const h = r.healed.length
    ? '\nHealed:\n' + r.healed.map((x) => `- step ${x.step + 1} via ${x.method}${x.selector ? ' ' + JSON.stringify(x.selector) : x.at ? ` @${x.at.x},${x.at.y}` : ''}`).join('\n')
    : '';
  return `${r.ok ? 'OK' : 'FAILED'}\n${lines.join('\n')}${h}${r.screen ? '\n\nScreen:\n' + r.screen : ''}`;
}

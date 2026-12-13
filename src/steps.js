import { publicResult } from './privacy.js';
// One step vocabulary shared by scripts (library) and agents (MCP `act` tool).
import { SEL_KEYS, diffSnapshots, formatDiff } from './ui.js';

export const STEP_ACTIONS = ['tap', 'double_tap', 'long_press', 'type', 'key', 'back', 'scroll', 'swipe', 'launch', 'open_url',
  'clear', 'grant', 'revoke', 'wait_for', 'wait_idle', 'animations', 'controls', 'observe', 'assert_text', 'screenshot'];

const sel = (s) => { const o = {}; for (const k of SEL_KEYS) if (s[k] != null) o[k] = s[k]; return o; };
const t = (s) => (s.timeoutMs != null ? { timeout: s.timeoutMs } : {});
const MUTATING = new Set(['tap', 'double_tap', 'long_press', 'type', 'key', 'back', 'scroll', 'swipe', 'launch', 'open_url', 'clear', 'grant', 'revoke', 'animations', 'controls']);

export async function runStep(d, s) {
  switch (s.action) {
    case 'tap': return d.tap(sel(s), { until: s.until, settle: s.settle, stableMs: s.stableMs, settleTimeout: s.settleTimeout, ...t(s) });
    case 'double_tap': return d.doubleTap(sel(s), { settle: s.settle, ...t(s) });
    case 'long_press': return d.longPress(sel(s), { ms: s.ms, settle: s.settle, ...t(s) });
    case 'type': return d.type(s.value ?? '', { into: s.into, submit: !!s.submit, settle: s.settle !== false, ...t(s) });
    case 'key': return d.key(s.key);
    case 'back': return d.key('back');
    case 'scroll': return d.scroll(s.direction || 'down', { amount: s.amount });
    case 'swipe': return d.swipe(s.x1, s.y1, s.x2, s.y2, s.ms);
    case 'launch': return d.launch(s.package);
    case 'open_url': return d.openUrl(s.url);
    case 'clear': return d.clear(s.package);
    case 'grant': return d.grant(s.package, s.permission);
    case 'revoke': return d.revoke(s.package, s.permission);
    case 'wait_for': await d.waitFor(sel(s), { gone: !!s.gone, ...t(s) }); return { ok: s.gone ? 'gone' : 'present' };
    case 'wait_idle': { const r = await d.waitIdle({ until: s.until, stableMs: s.stableMs, ...t(s) }); return { settled: r.settled }; }
    case 'animations': return d.animations(s.off !== false);
    case 'controls': return d.controls(s);
    case 'observe': { const r = await d.observe(); return { diff: r.diff ? formatDiff(r.diff) : null, text: r.text }; }
    case 'assert_text': {
      const snap = await d.snapshot();
      const needle = String(s.text ?? s.textContains ?? '').toLowerCase();
      const found = snap.items.some((n) => (n.text + ' ' + n.desc).toLowerCase().includes(needle));
      if (!found) { const e = new Error(`assert_text failed: ${JSON.stringify(s.text ?? s.textContains)} not on screen`); e.snapshot = snap; throw e; }
      return { asserted: s.text ?? s.textContains };
    }
    case 'screenshot': {
      const buf = await d.screenshot({ format: s.format, maxWidth: s.maxWidth, quality: s.quality, path: s.path });
      return { bytes: buf.length, format: s.format || 'png', path: s.path || null };
    }
    default: throw new Error(`unknown action "${s.action}". Known: ${STEP_ACTIONS.join(', ')}`);
  }
}

// Runs steps in order, stops at the first failure, and always returns the screen + per-step timings.
// Actions that settle (tap/launch/type) leave a fresh snapshot behind, so the diff is usually free.
export async function runSteps(d, steps, { stopOnError = true } = {}) {
  const results = []; let ok = true, evidence = null;
  const first = d._last;
  for (const step of steps) {
    const before = d._last;
    const t0 = Date.now();
    try {
      const maxAttempts = step.retries ? (MUTATING.has(step.action) ? (() => { throw new Error(`refusing retries on mutating action "${step.action}"`); })() : Math.max(1, Math.min(5, step.retries + 1))) : 1;
      let detail;
      for (let attempt = 1; ; attempt++) {
        try {
          detail = await runStep(d, step);
          break;
        } catch (err) {
          if (attempt >= maxAttempts) throw err;
        }
      }
      const after = d._last;
      const r = { step, ok: true, ms: Date.now() - t0, detail };
      if (MUTATING.has(step.action) && before && after && before !== after) {
        const diff = diffSnapshots(before, after);
        if (diff && !diff.same) r.diff = formatDiff(diff);
      }
      results.push(r);
    } catch (e) {
      ok = false; evidence = e.snapshot || d._last || null;
      results.push({ step, ok: false, ms: Date.now() - t0, error: e.message });
      if (stopOnError) break;
    }
  }
  let snap = evidence || (d._last && Date.now() - d._last.at < 400 ? d._last : null);
  if (!snap) { try { snap = await d.snapshot(); } catch { /* best effort */ } }
  let diff = null;
  if (first && snap && first !== snap) {
    const d0 = diffSnapshots(first, snap);
    if (d0 && !d0.same) diff = formatDiff(d0);
  }
  return { ok, results, screen: snap ? snap.text : null, diff };
}

export function formatResult(r) {
  r = publicResult(r);
  const lines = r.results.map((x, i) => {
    const { action, ...rest } = x.step;
    const args = Object.entries(rest).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(' ');
    return `${i + 1}. ${action} ${args} ${x.ok ? '✓' : '✗ ' + x.error} (${x.ms} ms)`;
  });
  return `${r.ok ? 'OK' : 'FAILED'}\n${lines.join('\n')}${r.diff ? '\n\nChange:\n' + r.diff : ''}${r.screen ? '\n\nScreen:\n' + r.screen : ''}`;
}

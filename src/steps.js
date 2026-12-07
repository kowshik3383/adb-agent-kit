// One step vocabulary shared by scripts (library) and agents (MCP `act` tool).
import { SEL_KEYS } from './ui.js';

export const STEP_ACTIONS = ['tap', 'type', 'key', 'scroll', 'swipe', 'launch', 'open_url', 'clear', 'grant', 'revoke', 'wait_for', 'wait_idle', 'animations'];

const sel = (s) => { const o = {}; for (const k of SEL_KEYS) if (s[k] != null) o[k] = s[k]; return o; };
const t = (s) => (s.timeoutMs != null ? { timeout: s.timeoutMs } : {});

export async function runStep(d, s) {
  switch (s.action) {
    case 'tap': return d.tap(sel(s), t(s));
    case 'type': return d.type(s.value ?? '', { into: s.into, submit: !!s.submit, ...t(s) });
    case 'key': return d.key(s.key);
    case 'scroll': return d.scroll(s.direction || 'down', { amount: s.amount });
    case 'swipe': return d.swipe(s.x1, s.y1, s.x2, s.y2, s.ms);
    case 'launch': return d.launch(s.package);
    case 'open_url': return d.openUrl(s.url);
    case 'clear': return d.clear(s.package);
    case 'grant': return d.grant(s.package, s.permission);
    case 'revoke': return d.revoke(s.package, s.permission);
    case 'wait_for': await d.waitFor(sel(s), { gone: !!s.gone, ...t(s) }); return { ok: s.gone ? 'gone' : 'present' };
    case 'wait_idle': { const r = await d.waitIdle({ stableMs: s.stableMs, ...t(s) }); return { settled: r.settled }; }
    case 'animations': return d.animations(s.off !== false);
    default: throw new Error(`unknown action "${s.action}". Known: ${STEP_ACTIONS.join(', ')}`);
  }
}

// Runs steps in order, stops at the first failure, and always returns the screen + per-step timings.
export async function runSteps(d, steps, { stopOnError = true } = {}) {
  const results = []; let ok = true, evidence = null;
  for (const step of steps) {
    const t0 = Date.now();
    try { results.push({ step, ok: true, ms: Date.now() - t0, detail: await runStep(d, step) }); }
    catch (e) {
      ok = false; evidence = e.snapshot || null;
      results.push({ step, ok: false, ms: Date.now() - t0, error: e.message });
      if (stopOnError) break;
    }
  }
  let snap = evidence || (d._last && Date.now() - d._last.at < 400 ? d._last : null);
  if (!snap) { try { snap = await d.snapshot(); } catch { /* best effort */ } }
  return { ok, results, screen: snap ? snap.text : null };
}

export function formatResult(r) {
  const lines = r.results.map((x, i) => {
    const { action, ...rest } = x.step;
    const args = Object.entries(rest).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(' ');
    return `${i + 1}. ${action} ${args} ${x.ok ? '✓' : '✗ ' + x.error} (${x.ms} ms)`;
  });
  return `${r.ok ? 'OK' : 'FAILED'}\n${lines.join('\n')}${r.screen ? '\n\nScreen:\n' + r.screen : ''}`;
}

import { publicResult } from './privacy.js';
const escapeXml = (s) => String(s)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&apos;');

export function toJsonReport(result) {
  result = publicResult(result);
  return JSON.stringify({
    ok: !!result.ok,
    total: (result.results || []).length,
    passed: (result.results || []).filter((r) => r.ok).length,
    failed: (result.results || []).filter((r) => !r.ok).length,
    results: result.results || [],
    healed: result.healed || [],
  }, null, 2);
}

export function toJunitXml(result, { suiteName = 'adb-agent-kit' } = {}) {
  const results = publicResult(result).results || [];
  const failures = results.filter((r) => !r.ok).length;
  const totalSec = (results.reduce((a, r) => a + (r.ms || 0), 0) / 1000).toFixed(3);
  const cases = results.map((r, i) => {
    const action = r.step?.action || 'step';
    const name = `${i + 1}. ${action}`;
    const time = ((r.ms || 0) / 1000).toFixed(3);
    if (r.ok) return `  <testcase classname="${escapeXml(suiteName)}" name="${escapeXml(name)}" time="${time}"/>`;
    const msg = escapeXml(r.error || 'step failed');
    return `  <testcase classname="${escapeXml(suiteName)}" name="${escapeXml(name)}" time="${time}">\n    <failure message="${msg}">${msg}</failure>\n  </testcase>`;
  }).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="${escapeXml(suiteName)}" tests="${results.length}" failures="${failures}" time="${totalSec}">\n${cases}\n</testsuite>\n`;
}

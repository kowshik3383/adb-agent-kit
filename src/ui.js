// uiautomator XML -> compact, agent-friendly snapshot + element selectors.
const ENT = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" };
const dec = (s) => s.replace(/&(?:amp|lt|gt|quot|apos);|&#(\d+);|&#x([0-9a-f]+);/gi,
  (m, d, h) => (d ? String.fromCodePoint(+d) : h ? String.fromCodePoint(parseInt(h, 16)) : ENT[m.toLowerCase()]));

function attrs(s) { const o = {}, re = /([\w:.-]+)="([^"]*)"/g; let m; while ((m = re.exec(s))) o[m[1]] = dec(m[2]); return o; }

export function parseHierarchy(xml) {
  const end = xml.indexOf('</hierarchy>');
  const body = end >= 0 ? xml.slice(0, end + 12) : xml;
  const nodes = [], re = /<node\b((?:[^>"]|"[^"]*")*)>/g; let m;
  while ((m = re.exec(body))) {
    const a = attrs(m[1]);
    const b = /\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/.exec(a.bounds || '');
    if (!b) continue;
    const [x1, y1, x2, y2] = b.slice(1).map(Number);
    nodes.push({
      text: a.text || '', desc: a['content-desc'] || '', id: a['resource-id'] || '', cls: a.class || '', pkg: a.package || '',
      clickable: a.clickable === 'true', enabled: a.enabled !== 'false', scrollable: a.scrollable === 'true',
      checkable: a.checkable === 'true', checked: a.checked === 'true', focused: a.focused === 'true',
      bounds: { x1, y1, x2, y2 }, cx: Math.round((x1 + x2) / 2), cy: Math.round((y1 + y2) / 2),
    });
  }
  return nodes;
}

const ROLES = { Button: 'button', ImageButton: 'button', EditText: 'input', TextView: 'text', ImageView: 'image', CheckBox: 'checkbox',
  Switch: 'switch', SwitchCompat: 'switch', RadioButton: 'radio', ScrollView: 'scroll', RecyclerView: 'list', ListView: 'list',
  Spinner: 'dropdown', ToggleButton: 'toggle', WebView: 'web' };
export const role = (cls) => { const last = (cls || '').split('.').pop(); return ROLES[last] || (last.replace(/View$/, '').toLowerCase() || 'view'); };

export function isInteresting(n, screen) {
  const area = (n.bounds.x2 - n.bounds.x1) * (n.bounds.y2 - n.bounds.y1);
  if (area <= 0 || n.cx < 0 || n.cy < 0 || n.cx > screen.w || n.cy > screen.h) return false;
  return !!(n.text || n.desc || n.clickable || n.scrollable || n.checkable);
}

export function pickApp(nodes) {
  const n = nodes.find((x) => x.pkg && x.pkg !== 'com.android.systemui') || nodes[0];
  return n ? n.pkg : '';
}

const trunc = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
export function describe(n) {
  const label = n.text || n.desc;
  const flags = [n.clickable && 'tap', n.scrollable && 'scroll', n.checked && 'checked', !n.enabled && 'disabled', n.focused && 'focused'].filter(Boolean);
  const shortId = n.id ? n.id.split('/').pop() : '';
  return `[${n.ref}] ${role(n.cls)}${label ? ' ' + JSON.stringify(trunc(label, 60)) : ''}${shortId ? ' #' + shortId : ''}${flags.length ? ' {' + flags.join(',') + '}' : ''} @${n.cx},${n.cy}`;
}

export function compact(items, screen, app) {
  return [`app: ${app || '?'}  screen: ${screen.w}x${screen.h}`, ...items.map(describe)].join('\n');
}

export const SEL_KEYS = ['text', 'textContains', 'id', 'desc', 'ref', 'x', 'y', 'index'];

// sel: string (exact text/desc, falling back to "contains") or {text,textContains,id,desc,index}
export function findNode(items, sel) {
  const loose = typeof sel === 'string';
  if (loose) sel = { text: sel };
  const has = SEL_KEYS.some((k) => k !== 'index' && sel[k] != null);
  if (!has) throw new Error('empty selector: give text, textContains, id, desc, ref or x/y');
  const norm = (s) => (s || '').trim().toLowerCase();
  let c = items;
  if (sel.id) c = c.filter((n) => n.id && (n.id === sel.id || n.id.endsWith('/' + sel.id)));
  if (sel.desc) c = c.filter((n) => norm(n.desc) === norm(sel.desc));
  if (sel.textContains) c = c.filter((n) => norm(n.text + ' ' + n.desc).includes(norm(sel.textContains)));
  if (sel.text) {
    const exact = c.filter((n) => norm(n.text) === norm(sel.text) || norm(n.desc) === norm(sel.text));
    c = exact.length || !loose ? exact : c.filter((n) => norm(n.text + ' ' + n.desc).includes(norm(sel.text)));
  }
  c = [...c.filter((n) => n.enabled), ...c.filter((n) => !n.enabled)];
  return c[sel.index || 0] || null;
}

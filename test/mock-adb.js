// A fake ADB server speaking the real host protocol (smart sockets + shell v2 framing).
import net from 'node:net';
const hex4 = (n) => n.toString(16).padStart(4, '0');

export function node(o) {
  const b = o.bounds || [0, 0, 1080, 2400];
  const a = { text: o.text || '', 'resource-id': o.id || '', class: o.cls || 'android.widget.TextView', package: o.pkg || 'com.demo', 'content-desc': o.desc || '',
    checkable: String(!!o.checkable), checked: String(!!o.checked), clickable: String(!!o.clickable), enabled: String(o.enabled !== false), scrollable: String(!!o.scrollable), focused: 'false', bounds: `[${b[0]},${b[1]}][${b[2]},${b[3]}]` };
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;').replace(/\n/g, '&#10;');
  return `<node ${Object.entries(a).map(([k, v]) => `${k}="${esc(v)}"`).join(' ')} />`;
}
export const tree = (nodes) => `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?><hierarchy rotation="0">${node({ cls: 'android.widget.FrameLayout' })}${nodes.map(node).join('')}</hierarchy>UI hierchary dumped to: /dev/tty`;

export async function startMockAdb({ devices = [{ serial: 'emu-5554', state: 'device' }], handler = () => ({ stdout: '' }), v2 = true } = {}) {
  const log = [];
  const server = net.createServer((sock) => {
    let buf = Buffer.alloc(0);
    sock.on('error', () => {});
    sock.on('data', (d) => { buf = Buffer.concat([buf, d]); pump(); });
    const okay = () => sock.write('OKAY');
    const fail = (m) => { sock.write('FAIL' + hex4(m.length) + m); sock.end(); };
    const lp = (s) => { sock.write('OKAY' + hex4(Buffer.byteLength(s)) + s); sock.end(); };
    const frame = (id, data) => { const h = Buffer.alloc(5); h[0] = id; h.writeUInt32LE(data.length, 1); sock.write(Buffer.concat([h, data])); };
    const norm = (r) => (typeof r === 'string' || Buffer.isBuffer(r) ? { stdout: r } : r || {});
    function pump() {
      while (buf.length >= 4) {
        const len = parseInt(buf.subarray(0, 4).toString(), 16);
        if (buf.length < 4 + len) return;
        const req = buf.subarray(4, 4 + len).toString(); buf = buf.subarray(4 + len); handle(req);
      }
    }
    async function handle(req) {
      if (req === 'host:version') return lp('0029');
      if (req === 'host:devices') return lp(devices.map((d) => `${d.serial}\t${d.state}\n`).join(''));
      if (req.startsWith('host:transport')) {
        const s = req.split(':')[2];
        if (s && !devices.find((d) => d.serial === s)) return fail(`device '${s}' not found`);
        return okay();
      }
      if (req.startsWith('shell,v2,raw:')) {
        if (!v2) return fail('unknown service');
        const cmd = req.slice(13); log.push(cmd);
        const r = norm(await handler(cmd)); okay();
        frame(1, Buffer.from(r.stdout || '')); if (r.stderr) frame(2, Buffer.from(r.stderr));
        frame(3, Buffer.from([r.code ?? 0])); return sock.end();
      }
      if (req.startsWith('exec:')) {
        const cmd = req.slice(5); log.push(cmd); const r = norm(await handler(cmd)); okay(); sock.write(Buffer.from(r.stdout || '')); return sock.end();
      }
      fail('unknown service: ' + req);
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { port: server.address().port, addr: { host: '127.0.0.1', port: server.address().port }, log, close: () => new Promise((r) => { server.close(r); server.closeAllConnections?.(); }) };
}

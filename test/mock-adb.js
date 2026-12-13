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

export async function startMockAdb({ port = 0, devices = [{ serial: 'emu-5554', state: 'device' }], handler = () => ({ stdout: '' }), v2 = true } = {}) {
  const log = [];
  const sockets = new Set();
  const server = net.createServer((sock) => {
    sockets.add(sock); sock.on('close', () => sockets.delete(sock));
    let buf = Buffer.alloc(0);
    let interactive = false;
    sock.on('error', () => {});
    sock.on('data', (d) => { buf = Buffer.concat([buf, d]); pump(); });
    const okay = () => sock.write('OKAY');
    const fail = (m) => { sock.write('FAIL' + hex4(m.length) + m); sock.end(); };
    const lp = (s) => { sock.write('OKAY' + hex4(Buffer.byteLength(s)) + s); sock.end(); };
    const frame = (id, data) => { const h = Buffer.alloc(5); h[0] = id; h.writeUInt32LE(data.length, 1); sock.write(Buffer.concat([h, data])); };
    const norm = (r) => (typeof r === 'string' || Buffer.isBuffer(r) ? { stdout: r } : r || {});
    function pump() {
      if (interactive) {
        while (buf.length >= 5) {
          const len = buf.readUInt32LE(1);
          if (buf.length < 5 + len) return;
          const data = buf.subarray(5, 5 + len).toString(); buf = buf.subarray(5 + len);
          handleInteractive(data);
        }
        return;
      }
      while (buf.length >= 4) {
        const len = parseInt(buf.subarray(0, 4).toString(), 16);
        if (buf.length < 4 + len) return;
        const req = buf.subarray(4, 4 + len).toString(); buf = buf.subarray(4 + len); handle(req);
      }
    }
    async function handleInteractive(script) {
      const b = /'([a-z0-9]+B)'/.exec(script);
      if (!b) return;
      const begin = b[1];
      const end = begin.slice(0, -1) + 'E:';
      const m = /\(\n([\s\S]*?)\n\)\nprintf/.exec(script);
      const cmd = m ? m[1] : '';
      log.push(cmd);
      const r = norm(await handler(cmd));
      const out = Buffer.from(r.stdout || '');
      if (r.stderr) frame(2, Buffer.from(r.stderr));
      const body = Buffer.concat([Buffer.from(begin + '\n'), out, Buffer.from((out.length && out[out.length - 1] === 10 ? '' : '\n') + end + (r.code ?? 0) + '\n')]);
      if (r.disconnect) return sock.end();
      if (r.splitExit) { frame(1, body.subarray(0, -2)); frame(1, body.subarray(-2)); }
      else frame(1, body);
    }
    async function handle(req) {
      if (req === 'host:version') return lp('0029');
      if (req === 'host:devices') return lp(devices.map((d) => `${d.serial}\t${d.state}\n`).join(''));
      if (req.startsWith('host:transport')) {
        const s = req.split(':')[2];
        if (s && !devices.find((d) => d.serial === s)) return fail(`device '${s}' not found`);
        return okay();
      }
      if (req === 'shell,v2,raw:sh') {
        if (!v2) return fail('unknown service');
        okay(); interactive = true; pump(); return;
      }
      if (req.startsWith('shell,v2,raw:')) {
        if (!v2) return fail('unknown service');
        const cmd = req.slice(13); log.push(cmd);
        const r = norm(await handler(cmd)); okay();
        frame(1, Buffer.from(r.stdout || '')); if (r.stderr) frame(2, Buffer.from(r.stderr));
        if (!r.omitExit) frame(3, r.emptyExit ? Buffer.alloc(0) : Buffer.from([r.code ?? 0])); return sock.end();
      }
      if (req.startsWith('exec:')) {
        const cmd = req.slice(5); log.push(cmd); const r = norm(await handler(cmd)); okay(); sock.write(Buffer.from(r.stdout || '')); return sock.end();
      }
      fail('unknown service: ' + req);
    }
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  return { port: server.address().port, addr: { host: '127.0.0.1', port: server.address().port }, log, close: () => new Promise((r) => { for (const s of sockets) s.destroy(); server.close(r); }) };
}

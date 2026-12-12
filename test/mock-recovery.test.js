import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { OnDeviceServer } from '../src/server.js';
import { Device } from '../src/device.js';
import { AdbError, runShell } from '../src/protocol.js';

function startTcpServer(handler) {
  const srv = net.createServer(handler);
  return new Promise((resolve) => {
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port }));
  });
}

test('OnDeviceServer handles fragmented partial packets across header and body', async () => {
  const { srv, port } = await startTcpServer((sock) => {
    sock.write('ADBK/1\n');
    let buf = '';
    sock.on('data', async (d) => {
      buf += d.toString();
      if (buf.includes('tok\n')) {
        buf = buf.replace('tok\n', '');
        sock.write('READY\n');
      }
      if (buf.includes('ping\n')) {
        buf = buf.replace('ping\n', '');
        sock.write('OK 4\npong');
      }
      if (buf.includes('snap\n')) {
        buf = buf.replace('snap\n', '');
        const payload = '<hierarchy><node text="ok"/></hierarchy>';
        const msg = `OK ${Buffer.byteLength(payload)}\n${payload}`;
        for (let i = 0; i < msg.length; i += 3) {
          sock.write(msg.slice(i, i + 3));
          await new Promise((r) => setTimeout(r, 2));
        }
      }
    });
  });

  const s = new OnDeviceServer({});
  s.localPort = port;
  try {
    await s._connect('tok');
    const xml = await s.snapshotXml();
    assert.equal(xml, '<hierarchy><node text="ok"/></hierarchy>');
  } finally {
    s.sock?.destroy();
    srv.close();
  }
});

test('OnDeviceServer rejects mid-body disconnect and invalidates transport', async () => {
  const { srv, port } = await startTcpServer((sock) => {
    sock.write('ADBK/1\n');
    let buf = '';
    sock.on('data', (d) => {
      buf += d.toString();
      if (buf.includes('tok\n')) {
        buf = buf.replace('tok\n', '');
        sock.write('READY\n');
      }
      if (buf.includes('ping\n')) {
        buf = buf.replace('ping\n', '');
        sock.write('OK 4\npong');
      }
      if (buf.includes('snap\n')) {
        buf = buf.replace('snap\n', '');
        sock.write('OK 100\n<hier');
        sock.end();
      }
    });
  });

  const s = new OnDeviceServer({});
  s.localPort = port;
  try {
    await s._connect('tok');
    s.ready = true;
    await assert.rejects(() => s.snapshotXml(), /connection closed/);
    assert.equal(s.ready, false);
    assert.equal(s.ended, true);
  } finally {
    s.sock?.destroy();
    srv.close();
  }
});

test('Device.connect reports structured DEVICE_OFFLINE and DEVICE_UNAUTHORIZED codes', async () => {
  let state = 'offline';
  const { srv, port } = await startTcpServer((sock) => {
    let buf = Buffer.alloc(0);
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      if (buf.length >= 4) {
        const len = parseInt(buf.subarray(0, 4).toString(), 16);
        if (buf.length >= 4 + len) {
          buf = buf.subarray(4 + len);
          const list = `emu-5554\t${state}\n`;
          const hex = list.length.toString(16).padStart(4, '0');
          sock.write('OKAY' + hex + list);
        }
      }
    });
  });

  try {
    await assert.rejects(
      () => Device.connect({ host: '127.0.0.1', port }),
      (e) => e instanceof AdbError && e.code === 'DEVICE_OFFLINE',
    );
    state = 'unauthorized';
    await assert.rejects(
      () => Device.connect({ host: '127.0.0.1', port }),
      (e) => e instanceof AdbError && e.code === 'DEVICE_UNAUTHORIZED',
    );
  } finally {
    srv.close();
  }
});

test('runShell times out with structured TIMEOUT code when device hangs', async () => {
  const { srv, port } = await startTcpServer((sock) => {
    let buf = Buffer.alloc(0);
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 4) {
        const len = parseInt(buf.subarray(0, 4).toString(), 16);
        if (buf.length < 4 + len) break;
        const cmd = buf.subarray(4, 4 + len).toString();
        buf = buf.subarray(4 + len);
        sock.write('OKAY');
        if (cmd.startsWith('shell,v2,raw:')) {
          // Intentionally hang without sending stdout or exit frame
        }
      }
    });
  });

  try {
    await assert.rejects(
      () => runShell({ host: '127.0.0.1', port }, 'emu-5554', 'sleep 10', { timeout: 60 }),
      (e) => e instanceof AdbError && e.code === 'TIMEOUT',
    );
  } finally {
    srv.close();
  }
});

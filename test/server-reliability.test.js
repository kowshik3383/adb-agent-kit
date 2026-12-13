import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { OnDeviceServer } from '../src/server.js';
import { Device } from '../src/device.js';

function startFakeAdbServer(onCmd) {
  const srv = net.createServer((sock) => {
    let buf = Buffer.alloc(0);
    sock.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 4) {
        const len = parseInt(buf.subarray(0, 4).toString('ascii'), 16);
        if (buf.length < 4 + len) break;
        const payload = buf.subarray(4, 4 + len).toString('utf8');
        buf = buf.subarray(4 + len);
        onCmd(payload, sock);
      }
    });
  });
  return new Promise((resolve) => {
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port }));
  });
}

test('OnDeviceServer rejects unsupported protocol versions and accepts ADBK/1', async () => {
  const serverSock = net.createServer((sock) => {
    sock.write('ADBK/99\n');
  });
  await new Promise((r) => serverSock.listen(0, '127.0.0.1', r));
  const port = serverSock.address().port;

  const s = new OnDeviceServer({});
  s.localPort = port;
  try {
    await assert.rejects(() => s._connect('tok'), /unsupported on-device server protocol ADBK\/99/);
  } finally {
    s.sock?.destroy();
    serverSock.close();
  }

  const okSock = net.createServer((sock) => {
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
    });
  });
  await new Promise((r) => okSock.listen(0, '127.0.0.1', r));
  const okPort = okSock.address().port;
  const s2 = new OnDeviceServer({});
  s2.localPort = okPort;
  try {
    await s2._connect('tok');
    assert.equal(s2.protocolVersion, 1);
  } finally {
    s2.sock?.destroy();
    okSock.close();
  }
});

test('OnDeviceServer removes adb forward on command failure and close', async () => {
  const adbCommands = [];
  const { srv, port: adbPort } = await startFakeAdbServer((cmd, sock) => {
    adbCommands.push(cmd);
    sock.write('OKAY');
  });

  const s = new OnDeviceServer({ addr: { host: '127.0.0.1', port: adbPort } });
  s.ready = true;
  s.localPort = 17999;
  s.remotePort = 7474;
  s.sock = { write: () => {}, destroy: () => {} };
  s._readLine = async () => { throw new Error('socket reset'); };

  await assert.rejects(() => s.cmd('ping'), /socket reset/);
  assert.equal(s.ready, false);
  assert.equal(s.localPort, null);
  assert.ok(adbCommands.includes('host:killforward:tcp:17999'));

  s.localPort = 17998;
  await s.close();
  assert.equal(s.localPort, null);
  assert.ok(adbCommands.includes('host:killforward:tcp:17998'));

  srv.close();
});

test('Device drops dead server on read-only fallback and never retries failed mutations', async () => {
  const device = new Device({ persistent: false });
  let closed = 0;
  let tapCalls = 0;
  device.server = {
    ready: true,
    ended: false,
    tap: async () => {
      tapCalls += 1;
      throw new Error('broken pipe');
    },
    close: async () => { closed += 1; },
  };

  await assert.rejects(() => device.tap({ x: 10, y: 20 }, { settle: false }), /broken pipe/);
  assert.equal(tapCalls, 1);
  assert.equal(closed, 1);
  assert.equal(device.server, null);
  assert.match(device._serverError.message, /broken pipe/);
  assert.ok(device.metrics.events.some((e) => e.op === 'server.fallback'));
});

test('Device screenshot falls back to shell on server transport crash', async () => {
  const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
  const { srv, port: adbPort } = await startFakeAdbServer((cmd, sock) => {
    if (cmd.startsWith('host:transport') || cmd.startsWith('shell,v2,raw:')) {
      sock.write('OKAY');
      if (cmd.startsWith('shell,v2,raw:')) {
        const hdr = Buffer.alloc(5);
        hdr[0] = 1;
        hdr.writeUInt32LE(pngBytes.length, 1);
        const exitHdr = Buffer.alloc(5);
        exitHdr[0] = 3;
        exitHdr.writeUInt32LE(1, 1);
        sock.write(Buffer.concat([hdr, pngBytes, exitHdr, Buffer.from([0])]));
      }
    }
  });

  const device = new Device({ serial: 'emu-5554', addr: { host: '127.0.0.1', port: adbPort }, persistent: false });
  device.server = {
    ready: true,
    ended: false,
    screenshot: async () => { throw new Error('on-device server connection closed'); },
    close: async () => {},
  };

  try {
    const out = await device.screenshot();
    assert.deepEqual(out, pngBytes);
    assert.equal(device.server, null);
    assert.ok(device.metrics.events.some((e) => e.op === 'server.fallback'));
    assert.ok(device.metrics.events.some((e) => e.op === 'screenshot' && e.via === 'shell'));
  } finally {
    srv.close();
  }
});

test('Device _ensureServer bounds reconnect attempts', async () => {
  const device = new Device({ persistent: false, backend: 'auto', maxServerRestarts: 1, serverRetryCooldownMs: 0 });
  device._serverTried = true;
  device._serverRestarts = 0;
  device._serverNextRetryAt = 0;
  // session is null and backend is auto, so first reconnect attempt increments restarts and returns false
  assert.equal(await device._ensureServer(), false);
  assert.equal(device._serverRestarts, 1);
  // Second attempt exceeds maxServerRestarts
  assert.equal(await device._ensureServer(), false);
  assert.equal(device._serverRestarts, 1);
});

test('two serials cannot steal each other’s ADB forwards on a shared host', async t => {
  const commands = [];
  const { srv, port } = await startFakeAdbServer((cmd, socket) => {
    commands.push(cmd);
    // The daemon accepts the service before it reports a bind conflict.
    socket.end(commands.length === 1 ? 'OKAYFAIL0004busy' : 'OKAYOKAY');
  });
  t.after(() => srv.close());
  const addr = { host: '127.0.0.1', port };
  const first = new OnDeviceServer({ serial: 'emulator-5554', addr });
  const second = new OnDeviceServer({ serial: 'emulator-5556', addr });
  first.localPort = await first._forward(7474);
  second.localPort = await second._forward(7474);
  await Promise.all([first.close(), second.close()]);
  assert.match(commands[0], /^host-serial:emulator-5554:forward:norebind:tcp:\d+;tcp:7474$/);
  const occupied = Number(commands[0].split('tcp:')[1].split(';')[0]);
  assert.equal(commands[1], 'host-serial:emulator-5554:forward:norebind:tcp:' + (occupied + 1) + ';tcp:7474');
  assert.match(commands[2], /^host-serial:emulator-5556:forward:norebind:tcp:\d+;tcp:7474$/);
  for (const index of [1, 2]) {
    const remove = commands[index].replace('forward:norebind:', 'killforward:').split(';')[0];
    assert.ok(commands.includes(remove), remove);
  }
});

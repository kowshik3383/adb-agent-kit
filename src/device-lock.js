import { randomUUID } from 'node:crypto';
import { openTransport, AdbError } from './protocol.js';

// One shell process owns the lock for the life of its ADB stream. A nonce
// names the marker so two contenders cannot remove a successor's marker.
export const lockCommand = token => `
owner=${token}
umask 077
lock=/data/local/tmp/adbk-server.owner
busy() { printf B; exit 0; }
if ! mkdir "$lock" 2>/dev/null; then
  [ ! -L "$lock" ] || busy
  for file in "$lock"/*; do
    [ -f "$file" ] && [ ! -L "$file" ] || busy
    pid=$(cat "$file") || busy
    case "$pid" in ''|0*|*[!0-9]*) busy ;; esac
    [ ! -d "/proc/$pid" ] || busy
    rm "$file" 2>/dev/null || busy
  done
  rmdir "$lock" 2>/dev/null && mkdir "$lock" 2>/dev/null || busy
fi
release() { rm -f "$lock/$owner"; rmdir "$lock" 2>/dev/null; }
trap release EXIT
trap 'exit 0' HUP INT TERM
echo "$$" > "$lock/$owner" || exit 1
printf A
read -r done
`;

async function claim(device) {
  const conn = await openTransport(device.addr, device.serial);
  try {
    const token = randomUUID();
    await conn.request('shell,v2,raw:' + lockCommand(token), 5000);
    const header = await conn.read(5, 5000);
    if (header[0] !== 1 || header.readUInt32LE(1) !== 1) throw new Error('unexpected device lock response');
    const status = String(await conn.read(1, 5000));
    if (status === 'B') throw new AdbError('device server owned by another client', { code: 'SERVER_BUSY' });
    if (status !== 'A') throw new Error('device lock unavailable');
    return {
      marker: `/data/local/tmp/adbk-server.owner/${token}`,
      get active() { return !conn.ended && !conn.err; },
      async release() {
        try {
          if (!conn.ended && !conn.err) {
            conn.sock.write(Buffer.from([0, 1, 0, 0, 0, 10]));
            await conn.readToEnd(Date.now() + 3000);
          }
        } finally { conn.close(); }
      },
    };
  } catch (error) {
    conn.close();
    throw error;
  }
}

// After ADB reconnects, the old shell may still be processing EOF.
// Retry only ownership acquisition, never server launch or UI commands.
export async function acquireDeviceLock(device, attempt = claim) {
  const delays = device._serverRestarts > 0 ? [50, 100, 200, 400] : [];
  for (;;) {
    try { return await attempt(device); }
    catch (error) {
      if (error.code !== 'SERVER_BUSY' || !delays.length) throw error;
      await new Promise(resolve => setTimeout(resolve, delays.shift()));
    }
  }
}

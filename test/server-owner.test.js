import test from 'node:test';
import assert from 'node:assert/strict';
import { OnDeviceServer } from '../src/server.js';

test('independent clients fail before touching a leased device and can acquire after close', async t => {
  const first = new OnDeviceServer({ serial: 'owner-test' });
  const second = new OnDeviceServer({ serial: 'owner-test' });
  t.after(() => Promise.all([first.close(), second.close()]));
  let starts = 0;
  first._ensureImpl = second._ensureImpl = async () => { starts++; };
  await first.ensure();
  await assert.rejects(second.ensure(), { code: 'SERVER_BUSY' });
  assert.equal(starts, 1);
  await first.close();
  await second.ensure();
  assert.equal(starts, 2);
});

test('failed startup releases ownership without a caller close', async () => {
  const first = new OnDeviceServer({ serial: 'failed-owner' });
  const second = new OnDeviceServer({ serial: 'failed-owner' });
  first._ensureImpl = async () => { throw new Error('handshake'); };
  second._ensureImpl = async () => {};
  await assert.rejects(first.ensure(), /handshake/);
  try { await second.ensure(); } finally { await second.close(); }
});

test('cleanup never uses broad process matching or unchecked pid substitution', async () => {
  const calls = [];
  const server = new OnDeviceServer({ run: async command => { calls.push(command); return {stdout:''}; } });
  await server._cleanupOrphans();
  assert.doesNotMatch(calls.join(' '), /pkill|kill \$\(cat/);
  assert.match(calls.join(' '), /cmdline/);
});

test('same serial on two independent ADB endpoints does not contend', async t => {
  const servers = [5037, 5038].map(port => new OnDeviceServer({ serial: 'emu-5554', addr: { host: '127.0.0.1', port } }));
  for (const server of servers) server._ensureImpl = async () => {};
  t.after(() => Promise.all(servers.map(server => server.close())));
  await Promise.all(servers.map(server => server.ensure()));
});

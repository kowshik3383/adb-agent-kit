// Minimal MCP server over stdio (newline-delimited JSON-RPC 2.0). No SDK dependency.
import readline from 'node:readline';
import fs from 'node:fs';
import { Device } from './device.js';
import { listDevices, adbAddress } from './protocol.js';
import { runSteps, formatResult, STEP_ACTIONS } from './steps.js';

const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const serialProp = { serial: { type: 'string', description: 'Device serial. Optional if exactly one device is connected.' } };

export const TOOLS = [
  { name: 'list_devices', description: 'List Android devices/emulators visible to the ADB server.', inputSchema: { type: 'object', properties: {} } },
  { name: 'snapshot', description: 'Read the current screen as compact text: one line per visible element with [ref], role, label, #id, flags and tap coordinates. Cheap; use it instead of screenshots.', inputSchema: { type: 'object', properties: serialProp } },
  {
    name: 'act',
    description: 'Run one or more UI steps in order, like a human tester, and get the resulting screen back in the same call. Batch steps to save round trips. Every tap/launch auto-waits for the UI to settle; wait_for auto-waits for an element (use gone:true to wait for it to disappear). Stops at the first failure and returns the screen at that moment. Prefer text/id selectors; use ref only with the latest snapshot.',
    inputSchema: {
      type: 'object',
      properties: {
        ...serialProp,
        steps: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              action: { type: 'string', enum: STEP_ACTIONS },
              text: { type: 'string', description: 'Exact visible text or content-description (case-insensitive; falls back to contains for tap).' },
              textContains: { type: 'string' }, id: { type: 'string', description: 'resource-id or its short name' }, desc: { type: 'string' },
              ref: { type: 'number' }, x: { type: 'number' }, y: { type: 'number' }, index: { type: 'number', description: 'Pick the nth match' },
              value: { type: 'string', description: 'type: text to enter' }, into: { description: 'type: selector (string text or object) of the field to focus first' }, submit: { type: 'boolean' },
              key: { type: 'string', description: 'back, home, enter, tab, delete, search, menu, recents, ...' },
              direction: { type: 'string', enum: ['up', 'down', 'left', 'right'] }, amount: { type: 'number' },
              x1: { type: 'number' }, y1: { type: 'number' }, x2: { type: 'number' }, y2: { type: 'number' }, ms: { type: 'number' },
              package: { type: 'string' }, permission: { type: 'string', description: 'e.g. android.permission.CAMERA' }, url: { type: 'string' },
              gone: { type: 'boolean', description: 'wait_for: wait until the element disappears' }, timeoutMs: { type: 'number' }, stableMs: { type: 'number' }, off: { type: 'boolean' },
            },
            required: ['action'],
          },
        },
      },
      required: ['steps'],
    },
  },
  { name: 'screenshot', description: 'Take a PNG screenshot. Use only when the text snapshot is ambiguous (images, colours, layout).', inputSchema: { type: 'object', properties: serialProp } },
];

export function createMcpServer({ input = process.stdin, output = process.stdout, env = process.env } = {}) {
  const devices = new Map();
  const getDevice = async (serial) => {
    const k = serial || '';
    if (!devices.has(k)) devices.set(k, Device.connect({ serial, env }));
    try { return await devices.get(k); } catch (e) { devices.delete(k); throw e; }
  };
  const send = (m) => output.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
  const text = (s) => ({ content: [{ type: 'text', text: s }] });

  async function callTool(name, a = {}) {
    try {
      if (name === 'list_devices') {
        const l = await listDevices(adbAddress(env));
        return text(l.length ? l.map((d) => `${d.serial}\t${d.state}`).join('\n') : 'No devices. Start an emulator or connect a phone with USB debugging on.');
      }
      const d = await getDevice(a.serial);
      if (name === 'snapshot') return text((await d.snapshot()).text);
      if (name === 'act') { const r = await runSteps(d, a.steps || []); const o = text(formatResult(r)); if (!r.ok) o.isError = true; return o; }
      if (name === 'screenshot') return { content: [{ type: 'image', data: (await d.screenshot()).toString('base64'), mimeType: 'image/png' }] };
      return { ...text(`unknown tool ${name}`), isError: true };
    } catch (e) {
      return { ...text(`Error: ${e.message}${e.snapshot ? '\n\nScreen:\n' + e.snapshot.text : ''}`), isError: true };
    }
  }

  const rl = readline.createInterface({ input });
  rl.on('line', async (line) => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return send({ id: null, error: { code: -32700, message: 'parse error' } }); }
    if (msg.id === undefined) return; // notification
    const { id, method, params } = msg;
    if (method === 'initialize') return send({ id, result: { protocolVersion: params?.protocolVersion || '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: pkg.name, version: pkg.version } } });
    if (method === 'ping') return send({ id, result: {} });
    if (method === 'tools/list') return send({ id, result: { tools: TOOLS } });
    if (method === 'tools/call') return send({ id, result: await callTool(params?.name, params?.arguments) });
    send({ id, error: { code: -32601, message: `method not found: ${method}` } });
  });
  return { close: () => rl.close() };
}

// Minimal MCP server over stdio (newline-delimited JSON-RPC 2.0). No SDK dependency.
import readline from 'node:readline';
import fs from 'node:fs';
import { Device } from './device.js';
import { listDevices, adbAddress } from './protocol.js';
import { runSteps, formatResult, STEP_ACTIONS } from './steps.js';
import { formatDiff } from './ui.js';
import { recordSteps, replaySteps, formatReplay } from './replay.js';

const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const serialProp = { serial: { type: 'string', pattern: '\\S', description: 'Device serial. Optional if exactly one device is connected.' } };
const pathProp = { type: 'string', pattern: '\\S', description: 'Local file path.' };

const destinationKeys = ['text', 'textContains', 'id', 'desc'];
const nonblank = { type: 'string', pattern: '\\S' };
const destination = {
  description: 'tap or wait_idle: require this destination before reporting a stable screen.',
  anyOf: [nonblank, {
    type: 'object', additionalProperties: false,
    properties: {
      ...Object.fromEntries(destinationKeys.map(key => [key, nonblank])),
      index: { type: 'integer', minimum: 0 },
    },
    anyOf: destinationKeys.map(key => ({ required: [key] })),
  }],
};

export const TOOLS = [
  { name: 'list_devices', description: 'List Android devices/emulators visible to the ADB server.', inputSchema: { type: 'object', properties: {} } },
  {
    name: 'snapshot',
    description: 'Read the current screen as compact text: one line per visible element with [ref], role, label, #id, flags and tap coordinates. Set diff:true to also get added/removed/changed elements since the previous snapshot. Cheap; use instead of screenshots.',
    inputSchema: { type: 'object', properties: { ...serialProp, ocr: { type: 'boolean', description: 'Request local OCR only for an unlabeled screen. Requires host ADBK_OCR=1 and Tesseract.' }, diff: { type: 'boolean', description: 'Include a change summary vs. the previous snapshot.' } } },
  },
  {
    name: 'act',
    description: 'Run one or more UI steps in order, like a human tester, and get the resulting screen + change summary back in the same call. Batch steps to save round trips. Every tap/launch/type auto-waits for the UI to settle. Stops at the first failure and returns the screen at that moment. Prefer text/id selectors; use ref only with the latest snapshot.',
    inputSchema: {
      type: 'object',
      properties: {
        ...serialProp,
        steps: {
          type: 'array', minItems: 1,
          items: {
            type: 'object',
            properties: {
              action: { type: 'string', enum: STEP_ACTIONS },
              text: { type: 'string', description: 'Exact visible text or content-description (case-insensitive).' },
              textContains: { type: 'string' }, id: { type: 'string', description: 'resource-id or its short name' }, desc: { type: 'string' },
              ref: { type: 'integer', minimum: 0 }, x: { type: 'number', minimum: 0 }, y: { type: 'number', minimum: 0 }, index: { type: 'integer', minimum: 0, description: 'Pick the nth match' },
              value: { type: 'string', description: 'type: text to enter' }, into: { description: 'type: selector (string text or object) of the field to focus first' }, submit: { type: 'boolean' },
              key: { type: 'string', description: 'back, home, enter, tab, delete, search, menu, recents, ...' },
              direction: { type: 'string', enum: ['up', 'down', 'left', 'right'] }, amount: { type: 'number' },
              x1: { type: 'number', minimum: 0 }, y1: { type: 'number', minimum: 0 }, x2: { type: 'number', minimum: 0 }, y2: { type: 'number', minimum: 0 }, ms: { type: 'number', minimum: 0 },
              package: { type: 'string' }, permission: { type: 'string', description: 'e.g. android.permission.CAMERA' }, url: { type: 'string' },
              gone: { type: 'boolean', description: 'wait_for: wait until the element disappears' }, timeoutMs: { type: 'number', minimum: 0 }, stableMs: { type: 'number', minimum: 0 }, off: { type: 'boolean' },
              until: destination, settleTimeout: { type: 'number', minimum: 0 },
              settle: { type: 'boolean', description: 'tap/type: set false to skip waiting for the UI to settle' },
              format: { type: 'string', enum: ['png', 'jpeg'], description: 'screenshot: output format' }, maxWidth: { type: 'number', minimum: 0 }, quality: { type: 'number', minimum: 0 }, path: pathProp,
              animations: { type: 'boolean' }, stayAwake: { type: 'boolean' }, wake: { type: 'boolean' }, unlock: { type: 'boolean' },
              orientation: { type: 'string', enum: ['portrait', 'landscape'] }, immersive: { type: 'boolean' },
            },
            required: ['action'],
          },
        },
      },
      required: ['steps'],
    },
  },
  {
    name: 'screenshot',
    description: 'Take a screenshot. PNG by default; use format:"jpeg", maxWidth:360, quality:70 for a small image. Use only when the text snapshot is ambiguous (images, colours, layout).',
    inputSchema: { type: 'object', properties: { ...serialProp, format: { type: 'string', enum: ['png', 'jpeg'] }, maxWidth: { type: 'number', minimum: 0 }, quality: { type: 'number', minimum: 0 }, path: pathProp } },
  },
  { name: 'device_info', description: 'Model, Android version, screen size, and which fast backend (on-device server vs. shell) is active.', inputSchema: { type: 'object', properties: { ...serialProp } } },
  {
    name: 'controls',
    description: 'Set test conditions before a scenario: animations off, stay awake, wake/unlock, orientation, immersive mode.',
    inputSchema: {
      type: 'object',
      properties: {
        ...serialProp, animations: { type: 'boolean' }, stayAwake: { type: 'boolean' }, wake: { type: 'boolean' }, unlock: { type: 'boolean' },
        orientation: { type: 'string', enum: ['portrait', 'landscape'] }, immersive: { type: 'boolean' },
      },
    },
  },
  {
    name: 'record',
    description: 'Run steps once and save them with stable targets (id/text/desc + screen coordinates) to a JSON file. Use replay later to self-heal when the layout changes.',
    inputSchema: {
      type: 'object',
      properties: {
        ...serialProp, path: { ...pathProp, description: 'Where to save the recording (required).' },
        steps: { type: 'array', items: { type: 'object', properties: { action: { type: 'string', enum: STEP_ACTIONS } }, required: ['action'] } },
      },
      required: ['path', 'steps'],
    },
  },
  {
    name: 'replay',
    description: 'Replay a recording. Heals unique id/text/desc targets and reports every healing action. Ambiguous selectors are never executed: replay tries a unique saved target and fails if none exists. Scaled-coordinate fallback is disabled unless allowCoordinates:true.',
    inputSchema: {
      type: 'object',
      properties: {
        ...serialProp, vars: { type: 'object', additionalProperties: { type: 'string' } }, path: pathProp, recording: { type: 'object', description: 'Inline recording (alternative to path).' },
        heal: { type: 'boolean' }, allowCoordinates: { type: 'boolean', description: 'Opt in to scaled-coordinate fallback when no unique selector is found. Off by default for safety.' }, stopOnError: { type: 'boolean' },
      },
    },
  },
];

// Validate the subset of JSON Schema used by the built-in tools before ADB access.
// Errors identify fields without echoing their values.
function validate(schema, value, field) {
  const invalid = () => { throw new TypeError('invalid ' + field); };
  if (schema.anyOf && !schema.anyOf.some(option => {
    try { validate(option, value, field); return true; } catch { return false; }
  })) invalid();
  if (schema.enum && !schema.enum.includes(value)) invalid();
  if (schema.type === 'object' || schema.required) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
    for (const key of schema.required ?? []) {
      if (!Object.hasOwn(value, key)) throw new TypeError('missing ' + field + '.' + key);
    }
    for (const [key, child] of Object.entries(value)) {
      if (Object.hasOwn(schema.properties ?? {}, key)) validate(schema.properties[key], child, field + '.' + key);
      else if (schema.additionalProperties === false) invalid();
      else if (schema.additionalProperties) validate(schema.additionalProperties, child, field + ' entry');
    }
  } else if (schema.type === 'array') {
    if (!Array.isArray(value) || value.length < (schema.minItems ?? 0)) invalid();
    value.forEach((item, index) => validate(schema.items, item, field + '[' + index + ']'));
  } else if (schema.type === 'integer' || schema.type === 'number') {
    if (!Number.isFinite(value) || (schema.type === 'integer' && !Number.isSafeInteger(value)) ||
        value < schema.minimum || value > schema.maximum) invalid();
  } else if (schema.type && typeof value !== schema.type) invalid();
  if (schema.pattern && !new RegExp(schema.pattern).test(value)) invalid();
}

const stepsSchema = TOOLS.find(tool => tool.name === 'act').inputSchema.properties.steps;
TOOLS.find(tool => tool.name === 'record').inputSchema.properties.steps = stepsSchema;

export function validateToolCall(name, args) {
  const tool = TOOLS.find(tool => tool.name === name);
  if (!tool) throw new TypeError('unknown tool');
  validate(tool.inputSchema, args, 'arguments');
  if (name === 'replay') {
    if (!!args.path === !!args.recording) throw new TypeError('provide exactly one recording or path');
    if (args.recording) validate(stepsSchema, args.recording.steps, 'recording.steps');
  }
  const batch = name === 'replay' ? args.recording?.steps : ['act', 'record'].includes(name) ? args.steps : null;
  for (const [i, step] of (batch ?? []).entries()) {
    const field = 'steps[' + i + ']';
    const required = {
      type: ['value'], swipe: ['x1', 'y1', 'x2', 'y2'], key: ['key'], launch: ['package'],
      clear: ['package'], grant: ['package', 'permission'], revoke: ['package', 'permission'], open_url: ['url'],
    }[step.action] ?? [];
    for (const key of required) {
      if (!Object.hasOwn(step, key)) throw new TypeError('missing ' + field + '.' + key);
    }
    if (step.action === 'assert_text' && !(step.text ?? step.textContains)?.trim()) {
      throw new TypeError('missing ' + field + ' assertion text');
    }
    if (['tap', 'double_tap', 'long_press', 'wait_for'].includes(step.action)) {
      const locator = destinationKeys.some(key => step[key]?.trim());
      const point = step.x != null && step.y != null;
      if (!locator && (step.action === 'wait_for' || (!point && step.ref == null))) {
        throw new TypeError('missing ' + field + ' selector');
      }
    }
  }
}

export function createMcpServer({ input = process.stdin, output = process.stdout, env = process.env, idleTimeoutMs = Number(env.ADBK_IDLE_TIMEOUT_MS ?? 300000) } = {}) {
  const observeOnly = env.ADBK_OBSERVE_ONLY === '1';
  const tools = observeOnly ? TOOLS.filter(tool => ['list_devices', 'device_info', 'snapshot'].includes(tool.name)) : TOOLS;
  const devices = new Map();
  let idleTimer = null;
  const closeDevices = async () => {
    if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
    const pending = [...devices.values()];
    devices.clear();
    await Promise.all(pending.map(async (p) => { try { await (await p).close(); } catch { /* ignore */ } }));
  };
  const touchIdle = () => {
    if (idleTimer) clearTimeout(idleTimer);
    if (idleTimeoutMs > 0) {
      idleTimer = setTimeout(() => { closeDevices(); }, idleTimeoutMs);
      if (typeof idleTimer.unref === 'function') idleTimer.unref();
    }
  };
  const getDevice = async (serial) => {
    const k = serial || '';
    if (!devices.has(k)) devices.set(k, Device.connect({ serial, env, backend: env.ADBK_BACKEND || 'auto' }));
    try { return await devices.get(k); } catch (e) { devices.delete(k); throw e; }
  };
  const send = (m) => output.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
  const text = (s) => ({ content: [{ type: 'text', text: s }] });
  const json = (v) => text(JSON.stringify(v, null, 2));

  async function callTool(name, a = {}) {
    try {
      if (observeOnly && !tools.some(tool => tool.name === name)) throw new Error('Observation-only mode');
      validateToolCall(name, a);
      if (env.ADBK_DISABLE_FILE_PATHS === '1') {
        const steps = name === 'replay' ? a.recording?.steps : a.steps;
        if (a.path != null || (Array.isArray(steps) && steps.some(step => step?.path != null))) {
          throw new Error('File paths disabled by host');
        }
      }
      if (name === 'snapshot' && a.ocr && env.ADBK_OCR !== '1') throw new Error('OCR disabled by host');
      if (name === 'list_devices') {
        const l = await listDevices(adbAddress(env));
        return text(l.length ? l.map((d) => `${d.serial}\t${d.state}`).join('\n') : 'No devices. Start an emulator or connect a phone with USB debugging on.');
      }
      if (name === 'replay' && a.path) {
        let recording;
        try { recording = JSON.parse(fs.readFileSync(a.path, 'utf8')); }
        catch { throw new TypeError('invalid recording file'); }
        a = { ...a, recording };
        delete a.path;
        validateToolCall(name, a);
      }
      const d = await getDevice(a.serial);
      if (name === 'snapshot') {
        const s = await d.snapshot({ diff: !!a.diff, ocr: a.ocr });
        return text(s.text + (s.diff ? '\n\nChange:\n' + formatDiff(s.diff) : ''));
      }
      if (name === 'act') { const r = await runSteps(d, a.steps || []); const o = text(formatResult(r)); if (!r.ok) o.isError = true; return o; }
      if (name === 'screenshot') {
        const format = a.format || 'png';
        const buf = await d.screenshot({ format, maxWidth: a.maxWidth, quality: a.quality, path: a.path });
        return { content: [{ type: 'image', data: buf.toString('base64'), mimeType: format === 'jpeg' ? 'image/jpeg' : 'image/png' }] };
      }
      if (name === 'device_info') return json(await d.deviceInfo());
      if (name === 'controls') return json(await d.controls(a));
      if (name === 'record') {
        if (!a.path) throw new Error('record needs path');
        const rec = await recordSteps(d, a.steps || [], a.path);
        return text(`Recorded ${rec.steps.length} steps to ${a.path}${rec.ok ? '' : ' (some steps failed)'}`);
      }
      if (name === 'replay') {
        const r = await replaySteps(d, a.recording, { vars: a.vars, heal: a.heal !== false, allowCoordinates: a.allowCoordinates === true, stopOnError: a.stopOnError !== false });
        const o = text(formatReplay(r)); if (!r.ok) o.isError = true; return o;
      }
      return { ...text(`unknown tool ${name}`), isError: true };
    } catch (e) {
      return { ...text(`Error: ${e.message}${e.snapshot ? '\n\nScreen:\n' + e.snapshot.text : ''}`), isError: true };
    }
  }

  const rl = readline.createInterface({ input });
  async function handleLine(line) {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return send({ id: null, error: { code: -32700, message: 'parse error' } }); }
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
      return send({ id: null, error: { code: -32600, message: 'invalid request' } });
    }
    if (msg.id === undefined) return; // notification
    const { id, method, params } = msg;
    if (method === 'initialize') return send({ id, result: { protocolVersion: params?.protocolVersion || '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: pkg.name, version: pkg.version } } });
    if (method === 'ping') return send({ id, result: {} });
    if (method === 'tools/list') return send({ id, result: { tools } });
    if (method === 'tools/call') return send({ id, result: await callTool(params?.name, params?.arguments) });
    send({ id, error: { code: -32601, message: `method not found: ${method}` } });
  }

  const active = new Set();
  let shutdown;
  rl.on('line', line => {
    clearTimeout(idleTimer);
    const task = handleLine(line);
    active.add(task);
    const finished = () => {
      active.delete(task);
      if (!shutdown && !active.size && devices.size) touchIdle();
    };
    task.then(finished, finished);
  });
  const drain = () => {
    shutdown ??= Promise.allSettled([...active]).then(closeDevices);
    return shutdown;
  };
  rl.once('close', drain);
  return { close() { rl.close(); return drain(); } };
}

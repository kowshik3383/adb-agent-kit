// Only run on a disposable CI emulator. The model selects fixed fixture operations.
import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { Device } from '../src/index.js';
import { interact } from './interactive.mjs';
import { tasks } from './agent-tasks.mjs';

const serial = process.env.ANDROID_SERIAL;
assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(serial, 'emulator-5554');
let d;
const pkg = 'io.adbk.smoke';
const interactive = process.env.INTERACTIVE === 'true';
const assisted = process.env.ASSISTED === 'true';
const model = interactive ? 'qwen2.5:3b' : 'qwen2.5:0.5b';
const url = 'http://127.0.0.1:11434/api/';
const rows = [];
const wait = text => d.waitFor({ text }, { timeout: 12000 });
const tap = text => d.tap({ text }, { timeout: 1500 });
const actions = {
  confirm: () => tap('CONFIRM FIXTURE'),
  signIn: () => tap('Sign in'),
  camera: () => tap('Request camera'),
  allow: () => d.tap({ id: 'permission_allow_foreground_only_button' }, { timeout: 2000 }),
  deny: () => d.tap({ id: 'permission_deny_button' }, { timeout: 2000 }),
  increment: () => tap('Increment'),
  reset: () => d.longPress('Increment', { ms: 900, timeout: 1500 }),
  choiceOne: () => d.tap({ desc: 'Choice One' }, { timeout: 1500 }),
  choiceTwo: () => d.tap({ desc: 'Choice Two' }, { timeout: 1500 }),
  openPage: () => tap('Open page'),
  left: () => d.key('dpad_left'),
  delete: () => d.key('backspace'),
  down: () => d.scroll('down'),
  up: () => d.scroll('up'),
};
const schema = { type: 'object', required: ['steps'], properties: { steps: {
  type: 'array', minItems: 1, maxItems: 30, items: { type: 'object', required: ['action', 'value'],
    properties: { action: { type: 'string', enum: [...Object.keys(actions), 'type'] }, value: { type: 'string' } } },
} } };
async function setup(start) {
  await d.runOk('am force-stop io.adbk.smoke');
  await d.clear(pkg);
  await d.runOk('am wait-for-broadcast-idle');
  const main = start === 'main';
  await d.runOk('am start -n io.adbk.smoke/.' + (main ? 'MainActivity' : 'JourneyActivity'));
  await wait(main ? 'Fixture ready' : 'Permission denied');
  if (start === 'home') {
    await d.type('東京', { into: { desc: 'Demo name' } });
    await tap('Sign in');
    await wait('Welcome 東京');
  }
}
async function trial(task, mode) {
  // Only retry a failed fixture reset, never a model response or its actions.
  for (let attempt = 1; ; attempt++) {
    await d?.close();
    d = await Device.connect({ serial, backend: 'server' });
    assert.equal((await d.runOk('getprop ro.kernel.qemu')).stdout.trim(), '1');
    try {
      await setup(task.start);
      assert.equal(d._last.via, 'server');
      break;
    } catch (error) {
      if (attempt === 3) throw error;
      console.warn('Reset failed before inference', task.id, mode, attempt, error.name);
    }
  }
  if (interactive) {
    const row = await interact({
      reached: assisted ? snap => snap.app === pkg && task.expected.every(label => snap.items.some(n => n.text === label)) : undefined,
      goal: task.prompt, observe: () => d.snapshot(),
      choose: async ({ goal, screen, history, options, remaining }) => {
        const prompt = [
          'Choose the next unfinished action in instruction order. Check current text and action history before choosing. If the goal has been achieved, choose done now. Never repeat completed steps.',
          'type enters the specified text. Use the exact input from the goal. For other actions use empty value.',
          'Type a specified name before signIn. To remove an interior character move left from the end then delete. For first or second choice use choiceOne or choiceTwo. down reveals higher row numbers. reset holds Increment.',
          'Goal: ' + goal, 'Previous actions: ' + JSON.stringify(history), 'Current screen: ' + screen,
          'Choices: ' + options.join(', '),
        ].join('\n');
        const instruction = assisted ? 'Choose one listed action. Use type before signIn when a name is specified. For type use the entire requested literal. For higher row numbers use down. For smaller numbers use up.\n' + prompt.slice(prompt.indexOf('Goal: ')) : prompt;
        const format = { type: 'object', required: ['action','value'], properties: {
          action: { type: 'string', enum: options }, value: { type: 'string' },
        } };
        if (assisted || interactive) {
          const literal = goal.match(/(?:type|enter|sign(?:ing)? in as) ([a-zA-Z0-9東京]+)/i)?.[1];
          format.properties.value.enum = literal ? ['', literal] : [''];
        }
        const res = await fetch(url + 'generate', { method: 'POST', signal: AbortSignal.timeout(remaining + 60000),
          body: JSON.stringify({ model, prompt: instruction, stream: false, format,
            options: { temperature: 0, seed: 42, num_ctx: 4096, num_predict: 64, num_thread: 3 } }) });
        assert.ok(res.ok);
        return res.json();
      },
      execute: async ({ action, value }) => {
        if (action === 'type') await d.type(value, { into: { desc: task.start === 'main' ? 'Fixture input' : 'Demo name' } });
        else await actions[action]();
        await sleep(650);
      },
    });
    Object.assign(row, { id: task.id, mode: assisted ? 'assisted' : 'interactive' });
    rows.push(row);
    appendFileSync('.tmp/results/trials.jsonl', JSON.stringify(row) + '\n');
    console.log('TRIAL ' + JSON.stringify(row));
    return;
  }
  const t = performance.now();
  const snap = await d.snapshot();
  assert.equal(snap.app, pkg);
  const prompt = 'Plan Android actions for the goal. Output steps in order. Each step executes once. Repeat increment or down as needed. type focuses the input field and inserts value. For all other actions value is empty. Available actions: ' +
    [...Object.keys(actions), 'type'].join(', ') + '\nGoal: ' + task.prompt + '\nScreen: ' + (mode === 'xml' ? d._parsed.xml : snap.text);
  const res = await fetch(url + 'generate', { method: 'POST', signal: AbortSignal.timeout(240000),
    body: JSON.stringify({ model, prompt, stream: false, format: schema, options: { temperature: 0, seed: 42, num_ctx: 8192, num_predict: 384, num_thread: 3 } }) });
  assert.ok(res.ok, 'Model HTTP ' + res.status);
  const out = await res.json();
  const row = { stop: out.done_reason, id: task.id, mode, inputTokens: out.prompt_eval_count, outputTokens: out.eval_count, retries: 0, executed: [] };
  try {
    const { steps } = JSON.parse(out.response);
    assert.ok(Array.isArray(steps) && steps.length > 0 && steps.length <= 30);
    for (const { action, value } of steps) {
      if (performance.now() - t > 116000) throw Error('timeout');
      const app = (await d.snapshot()).app;
      if (action === 'allow' || action === 'deny') assert.equal(app, 'com.android.permissioncontroller');
      else assert.equal(app, pkg);
      if (action === 'type') {
        assert.match(value, /^[a-zA-Z0-9東京 ]{1,32}$/);
        await d.type(value, { into: { desc: task.start === 'main' ? 'Fixture input' : 'Demo name' }, timeout: 1500 });
      } else {
        assert.ok(Object.hasOwn(actions, action));
        await actions[action]();
      }
      row.executed.push({ action, ...(action === 'type' && { value }) });
      await sleep(650);
    }
  } catch (e) { row.error = e.name; }
  const final = await d.snapshot();
  row.ms = Math.round(performance.now() - t);
  row.app = final.app;
  row.visible = row.error || row.ms > 120000 ? [] : final.items.map(n => n.text).filter(Boolean);
  rows.push(row);
  appendFileSync('.tmp/results/trials.jsonl', JSON.stringify(row) + '\n');
  console.log('TRIAL ' + JSON.stringify(row));
}
try {
  console.log('MODEL', (await (await fetch(url + 'tags')).json()).models.map(m => [m.name, m.digest]));
  const shard = Number(process.env.MODEL_SHARD);
  assert.ok(Number.isInteger(shard) && shard >= 0 && shard < 6);
  for (const task of tasks.filter(t => Math.floor(t.id / 5) === shard)) {
    if (interactive) await trial(task, "interactive");
    else for (const mode of task.id % 2 ? ['xml', 'compact'] : ['compact', 'xml']) await trial(task, mode);
  }
  assert.equal(rows.length, interactive ? 5 : 10);
} finally { await d?.close(); }

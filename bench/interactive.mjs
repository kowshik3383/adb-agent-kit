// The policy receives the prompt and observed UI only. Scoring stays offline.
export function menu(snap, goal) {
  if (snap.app === 'com.android.permissioncontroller') {
    if (!/camera/i.test(goal)) throw Error('unexpected permission request');
    return ['done', ...(/deny/i.test(goal) ? ['deny'] : /allow/i.test(goal) ? ['allow'] : [])];
  }
  if (snap.app !== 'io.adbk.smoke') throw Error('outside fixture');
  const options = ['done'];
  const has = label => snap.items.some(n => n.text === label || n.desc === label);
  for (const [label, action] of Object.entries({
    'CONFIRM FIXTURE': 'confirm', 'Sign in': 'signIn', 'Request camera': 'camera',
    'Choice One': 'choiceOne', 'Choice Two': 'choiceTwo', 'Open page': 'openPage',
  })) if (has(label)) options.push(action);
  if (has('Increment')) options.push('increment', 'reset');
  if (has('Fixture input') || has('Demo name')) {
    options.push('type');
    if (snap.items.some(n => n.focused && n.cls.endsWith('EditText'))) options.push('left', 'delete');
  }
  if (snap.items.some(n => /^Fixture row /.test(n.text))) options.push('down', 'up');
  return options;
}

export async function interact({ goal, observe, choose, execute, clock = Date.now }) {
  const start = clock();
  const row = { inputTokens: 0, outputTokens: 0, retries: 0, executed: [], turns: [] };
  let blocked = '';
  for (let i = 0; i < 30; i++) {
    const snap = await observe();
    const options = menu(snap, goal).filter(a => a !== blocked);
    const remaining = 120000 - (clock() - start);
    if (remaining < 2000) { row.error = 'deadline'; break; }
    const out = await choose({ goal, screen: snap.text, history: row.turns, options, remaining });
    row.inputTokens += out.prompt_eval_count;
    row.outputTokens += out.eval_count;
    if (clock() - start >= 120000) { row.error = 'deadline'; break; }
    let step;
    try { step = JSON.parse(out.response); } catch { step = {}; }
    if (!options.includes(step?.action) || (step.action === 'type' &&
        (typeof step.value !== 'string' || !/^[a-zA-Z0-9東京 ]{1,32}$/.test(step.value) || !goal.includes(step.value)))) {
      row.turns.push({ rejected: 'choose a listed action and copy typed text from the goal' });
      if (++row.retries >= 3) { row.error = 'invalid plan'; break; }
      continue;
    }
    if (step.action === 'done') break;
    const fresh = await observe();
    if (fresh.app !== snap.app || !menu(fresh, goal).includes(step.action)) {
      row.turns.push({ rejected: 'screen changed' });
      if (++row.retries >= 3) { row.error = 'unstable UI'; break; }
      continue;
    }
    const action = { action: step.action, ...(step.action === 'type' && { value: step.value }) };
    // Once an action is dispatched, an exception may mean an unknown outcome.
    // Never replay it automatically.
    try { await execute(action); } catch (e) { row.error = e.name; break; }
    row.executed.push(action);
    const after = await observe();
    const unchanged = after.hash === fresh.hash && !['left', 'delete'].includes(step.action);
    blocked = unchanged ? step.action : '';
    row.turns.push({ ...action, ...(unchanged && { feedback: 'no visible change, choose another action' }) });
  }
  const final = await observe();
  row.ms = clock() - start;
  row.app = final.app;
  row.visible = row.error || row.ms > 120000 ? [] : final.items.map(n => n.text).filter(Boolean);
  return row;
}

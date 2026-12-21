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

// Assisted mode has an explicit caller-provided postcondition. Only the
// controller can inspect it. The model never receives the scoring labels.
export function guardedChoices(options, goal, executed) {
  const used = name => executed.some(step => step.action === name);
  return options.filter(name => {
    if (name === 'done') return false;
    if (used(name) && !['increment', 'down', 'up'].includes(name)) return false;
    switch (name) {
      case 'down': case 'up': return /row|scroll/i.test(goal);
      case 'camera': return /camera/i.test(goal);
      case 'confirm': return /confirm/i.test(goal);
      case 'left': case 'delete': return /delete|remove/i.test(goal);
      case 'signIn': return /sign/i.test(goal);
      case 'type': return /type|enter |sign(?:ing)? in as/i.test(goal);
      case 'reset': case 'increment': return /counter/i.test(goal);
      case 'choiceOne': case 'choiceTwo': return /choice/i.test(goal);
      case 'openPage': return /page/i.test(goal);
      default: return true;
    }
  });
}

// Constrain the fixture policy using only user instructions and live observations.
// Stop directly when no action besides done is available. Never read a task ID or the scorer's labels.
export function goalMenu(options, goal, executed, snap) {
  const count = goal.match(/increment the counter to (\d+)/i);
  const row = goal.match(/bring row (\d+) into view/i);
  const numbers = pattern => snap.items.flatMap(n => {
    const match = pattern.exec(n.text);
    return match ? [Number(match[1])] : [];
  });
  if (count) {
    const [current] = numbers(/^Count (\d+)$/);
    if (current >= Number(count[1])) return ['done'];
    return options.filter(a => a === 'done' || a === 'increment');
  }
  if (row) {
    const target = Number(row[1]);
    const visible = numbers(/^Fixture row (\d+)$/);
    if (visible.includes(target)) return ['done'];
    if (visible.length) return options.filter(a => a === 'done' ||
      a === (target < Math.min(...visible) ? 'up' : 'down'));
  }
  if (!/confirm|type |enter |sign|camera|choice|page|reset/i.test(goal)) return options;
  const used = action => executed.some(step => step.action === action);
  // The fixture inserts text with the caret at the end. Backspace removes
  // the preceding character, so a penultimate edit needs one left first.
  const typed = executed.find(step => step.action === 'type')?.value;
  const remove = goal.match(/(?:remove|delete) (\S)(?=\s|$)/i)?.[1];
  const editBeforeLast = typed && remove && typed.indexOf(remove) >= 0 &&
    typed.indexOf(remove) === typed.lastIndexOf(remove) && typed.at(-2) === remove;
  const candidates = guardedChoices(options, goal, executed).filter(action => {
    // Mutually exclusive actions must not undo a completed selection.
    if (action === 'choiceOne' || action === 'choiceTwo') {
      return !used('choiceOne') && !used('choiceTwo');
    }
    if (action === 'increment' && /reset/i.test(goal)) return false;
    if (editBeforeLast && action === 'delete' && !used('left')) return false;
    if (editBeforeLast && action === 'signIn' && !used('delete')) return false;
    if (action === 'left' && (/final|last/i.test(goal) || used('delete'))) return false;
    return true;
  });
  // An explicit denial is still outstanding while the permission dialog is open.
  if (snap.app === 'com.android.permissioncontroller' && candidates.includes('deny')) return ['deny'];
  return [...candidates, 'done'];
}

export async function interact({ goal, observe, choose, execute, clock = Date.now, reached }) {
  const start = clock();
  const row = { inputTokens: 0, outputTokens: 0, retries: 0, executed: [], turns: [] };
  let blocked = '';
  for (let i = 0; i < 30; i++) {
    const snap = await observe();
    if (reached?.(snap)) break;
    let options = menu(snap, goal).filter(a => a !== blocked);
    if (reached) options = guardedChoices(options, goal, row.executed);
    else options = goalMenu(options, goal, row.executed, snap);
    if (!options.length) { row.error = 'no safe action'; break; }
    if (!reached && options.length === 1 && options[0] === 'done') break;
    const remaining = 120000 - (clock() - start);
    if (remaining < 2000) { row.error = 'deadline'; break; }
    // Row navigation only needs the visible range, not every unrelated control.
    const rows = snap.items.filter(n => /^Fixture row [0-9]+$/.test(n.text));
    const screen = /bring row [0-9]+ into view/i.test(goal) && rows.length
      ? rows.map(n => n.text).join(', ') : snap.text;
    const out = await choose({ goal, screen, history: row.turns, options, remaining });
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
    if (fresh.app !== snap.app || (!reached && fresh.hash !== snap.hash) || !menu(fresh, goal).includes(step.action)) {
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
    if (reached?.(after)) break;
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

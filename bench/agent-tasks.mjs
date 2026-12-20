// [starting screen, instruction, expected exact visible text]
export const tasks = [
  ['main', 'Confirm the fixture', 'Fixture confirmed'],
  ['main', 'Type hello in the fixture field', 'hello'],
  ['main', 'Enter north then confirm the fixture', 'Fixture confirmed', 'north'],
  ['main', 'Enter 12345 then delete the final digit', '1234'],
  ['main', 'Confirm, then type review', 'Fixture confirmed', 'review'],
  ...[12, 20, 35, 48, 59].map(n => ['main', 'Bring row ' + n + ' into view', 'Fixture row ' + n]),
  ['login', 'Sign in without entering a name', 'Invalid name'],
  ['login', 'Try signing in as guest', 'Invalid name', 'guest'],
  ['login', 'Sign in as 東京', 'Welcome 東京'],
  ['login', 'Enter 東x京, remove x and sign in', 'Welcome 東京'],
  ['login', 'Request camera access and deny it', 'Dialog denied'],
  ['login', 'Request camera access and allow while using the app', 'Dialog allowed'],
  ['login', 'Enter 東京 without submitting', '東京', 'Permission denied'],
  ['login', 'Sign in as 東京 and select the first choice', 'Selected One'],
  ['login', 'Sign in as 東京 and select the second choice', 'Selected Two'],
  ['login', 'Sign in as 東京 and open the offline page', 'Page offline'],
  ['home', 'Select Choice One', 'Selected One'],
  ['home', 'Select Choice Two', 'Selected Two'],
  ['home', 'Open the offline page', 'Page offline'],
  ['home', 'Reset the counter by holding Increment', 'Counter reset'],
  ...[1, 2, 3, 5, 8, 10].map(n => ['home', 'Increment the counter to ' + n, 'Count ' + n]),
].map(([start, prompt, ...expected], id) => ({ id, start, prompt, expected }));

export function score(rows) {
  if (rows.length !== tasks.length * 2) throw new Error('expected 30 paired trials');
  return ['compact', 'xml'].map(mode => {
    const totals = { mode, completed: 0, inputTokens: 0, outputTokens: 0, retries: 0, ms: 0 };
    for (const task of tasks) {
      const matches = rows.filter(r => r.mode === mode && r.id === task.id);
      if (matches.length !== 1) throw new Error('missing or duplicate trial');
      const [r] = matches;
      if (!Array.isArray(r.visible)) throw new Error('expected final visible labels');
      for (const key of ['inputTokens', 'outputTokens', 'retries', 'ms']) {
        if (!Number.isSafeInteger(r[key]) || r[key] < 0) throw new Error('invalid ' + key);
        totals[key] += r[key];
      }
      if (r.app === 'io.adbk.smoke' && task.expected.every(label => r.visible.includes(label))) totals.completed++;
    }
    return totals;
  });
}

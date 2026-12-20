// Same ordered actions for every driver. Preserve the eight-step control.
export function workflow(size) {
  if (!['8', '20'].includes(size)) throw new Error('expected 8 or 20 operations');
  const checks = ['hierarchy', 'lookup', 'screenshot'];
  return ['launch', 'hierarchy', 'lookup', 'hierarchy',
    ...Array.from({ length: size === '20' ? 4 : 0 }, () => checks).flat(),
    'tap', 'screenshot', 'scroll', 'input'];
}
export const journey = process.env.MATCHED_SIZE ? matched(process.env.MATCHED_SIZE) : workflow(process.env.JOURNEY_STEPS ?? '8');

// Use visible checks supported inside a single Maestro YAML flow.
export function matched(size) {
  if (!['5', '10', '20'].includes(size)) throw new Error('expected 5, 10 or 20 operations');
  return ['launch', ...Array.from({ length: Number(size) / 5 - 1 },
    () => ['lookup', 'screenshot', 'lookup', 'screenshot', 'lookup']).flat(),
  'tap', 'screenshot', 'scroll', 'input'];
}

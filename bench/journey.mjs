// Same ordered actions for every driver. Preserve the eight-step control.
export function workflow(size) {
  if (!['8', '20'].includes(size)) throw new Error('expected 8 or 20 operations');
  const checks = ['hierarchy', 'lookup', 'screenshot'];
  return ['launch', 'hierarchy', 'lookup', 'hierarchy',
    ...Array.from({ length: size === '20' ? 4 : 0 }, () => checks).flat(),
    'tap', 'screenshot', 'scroll', 'input'];
}
export const journey = workflow(process.env.JOURNEY_STEPS ?? '8');

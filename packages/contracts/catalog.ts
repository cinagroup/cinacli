import type { Policy, Summary } from './types.js';
export const platforms = ['auth', 'seek', 'shop', 'token'] as const;
export type Platform = (typeof platforms)[number];
export function platformOf(id: string) {
  const p = platforms.find((p) => id.startsWith(p + '.'));
  if (!p) throw new Error('Invalid platform');
  return p;
}
export function effectful(effect: Policy['effect']) {
  return ['billable', 'proposal', 'mutation', 'realtime', 'message'].includes(effect);
}
export const toolName = (id: string) => 'cina_' + id.replace(/[.-]/g, '_');
export const globalOptions = [
  'profile',
  'lang',
  'format',
  'quiet',
  'no-input',
  'timeout-ms',
  'version',
  'help',
];
export function optionsFor(op: Summary) {
  return [
    ...globalOptions,
    ...(op.effect !== 'session' ? ['dry-run'] : []),
    ...(op.confirmationRequired && !op.interactiveOnly ? ['yes'] : []),
  ];
}

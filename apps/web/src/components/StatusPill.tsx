import { labelOf } from './labels.ts';

/** UI 2.5 Status pill: an icon and a text, never an icon alone. */
const PILLS = {
  done: { icon: '✅', label: 'Done' },
  'in-progress': { icon: '▶', label: 'In progress' },
  upcoming: { icon: '⏳', label: 'Upcoming' },
  'not-started': { icon: '⏳', label: 'Not started' },
  'on-track': { icon: '', label: '' },
  'at-risk': { icon: '⚠', label: '' },
  'off-track': { icon: '⛔', label: '' },
} as const;

export type PillKind = keyof typeof PILLS;

export function StatusPill({ kind, testId }: { kind: PillKind; testId?: string }) {
  const pill = PILLS[kind];
  const label = kind === 'on-track' || kind === 'at-risk' || kind === 'off-track' ? labelOf('health', kind) : pill.label;
  return (
    <span className="pill" data-testid={testId}>
      {pill.icon ? <span aria-hidden="true">{pill.icon}</span> : null}
      <span>{label}</span>
    </span>
  );
}

// UI-802: enum labels are read from the `LABELS` map of `packages/schema` and nowhere else. The schema package has no
// browser-safe entry point (its index pulls in node:crypto), so this one seam imports the enum module by path; the request
// for a `@pp/schema/enums` export is recorded in PROGRESS.md (R1S-D2, GR-18).
import { LABELS } from '../../../../packages/schema/src/enums.ts';

type Labels = typeof LABELS;
export type LabelKey = keyof Labels;

/** The UI label of an enum value; the value itself when the catalogue has none. */
export function labelOf(key: LabelKey, value: string): string {
  const map = LABELS[key] as Record<string, { ui: string }>;
  return map[value]?.ui ?? value;
}

export { LABELS };

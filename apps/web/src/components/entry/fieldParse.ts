// R2-PAGE step 1: what a field makes of the typed text. `note` is the live reading shown under the input (a date reads "Fri 12/18/26"),
// `warn` a warning that does not stop the save (a weekend or a holiday), `fix` a one-click replacement of the text.
import { formatDate, weekdayDate } from '../../dates.ts';
import { isShortcut } from '../shortcuts.ts';
import { nonWorkingOf, parseDateInput } from './dateInput.ts';
import type { DateContext } from './dateInput.ts';

export type FieldParse<T> =
  | { ok: true; value: T; note?: string; warn?: string; fix?: { label: string; text: string } }
  | { ok: false; error: string };

/** P3 (OWN-D70): the key that applies the fix from the field itself. The fix button is not a Tab stop, so the Tab order never changes while typing. */
export const FIX_KEYS = 'Alt+ArrowDown';
export const FIX_KEYS_SHOWN = 'Alt/Option+↓';
export const isFixKey = (event: { key: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }): boolean => isShortcut('edit.fix', event);

/** P3 (OWN-D70): what the field's live region says about the reading: the warning and how to take the fix; empty when there is no warning. */
export function warningSpoken(reading: FieldParse<unknown> | null): string {
  if (!reading?.ok || !reading.warn) return '';
  return reading.fix ? `${reading.warn}. Press Alt or Option with Down Arrow for ${reading.fix.label.replace(/^→ /, '')}.` : `${reading.warn}.`;
}

/** OWN-D92: the text a date field opens with: the stored day as `M/D/YY`, the year last; empty when there is none. The grammar reads it back as the same day. */
export const dateFieldText = (stored: string | null | undefined): string => (stored ? formatDate(stored) : '');

/** A date field: the UI-035 grammar, the parsed day read back, and the warning on a weekend or a holiday with the working day before on offer (P04-AC-15, OWN-D99). */
export function parseDateField(text: string, context: DateContext, nullable: boolean): FieldParse<string | null> {
  const parsed = parseDateInput(text, context, { nullable });
  if (!parsed.ok) return parsed;
  if (parsed.date === null) return { ok: true, value: null };
  const off = nonWorkingOf(parsed.date);
  return {
    ok: true,
    value: parsed.date,
    note: weekdayDate(parsed.date),
    ...(off ? { warn: off.day, fix: { label: `→ ${weekdayDate(off.before)}`, text: formatDate(off.before) } } : {}),
  };
}

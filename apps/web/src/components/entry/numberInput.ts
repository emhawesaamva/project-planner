// R2-PAGE step 1 (UI-038, UI-039, UI-040): the number entries of the project page. Pure. Nothing is rounded on input: a value with too many
// decimals is refused. Hours are turned into days with the engine's `toDays` (three decimals), the same function the server's sums use.
import { toDays } from '@pp/engine';

export type NumberParse = { ok: true; value: number | null; hint?: string } | { ok: false; error: string };

export interface DaysRule {
  /** What the message calls the value: "Days", "Scope", "Remaining days". */
  label: string;
  hoursPerDay: number;
  /** The unit of a bare number (the unit toggle, UI-040); days when not given. */
  units?: 'days' | 'hours';
  max: number;
  /** Whether 0 is refused (Scope must be above 0). */
  aboveZero?: boolean;
}

const decimals = (text: string): number => (text.includes('.') ? text.length - text.indexOf('.') - 1 : 0);

/** Days of work: `2`, `2d`, `1.5`, `16h` (16 ÷ 7.5 = 2.133 days). `90m`, a negative number and a range are refused. Empty is null. */
export function parseDaysInput(text: string, rule: DaysRule): NumberParse {
  const cleaned = text.trim().toLowerCase().replace(/\s+/g, '');
  if (cleaned === '') return { ok: true, value: null };
  const match = /^(\d{1,6}(?:\.\d+)?|\.\d+)(d|h|days?|hours?)?$/.exec(cleaned);
  if (!match) return { ok: false, error: `${rule.label} is a number of days such as 2, 2d or 1.5, or hours such as 16h.` };
  const number = match[1] ?? '';
  const hours = match[2] === undefined ? rule.units === 'hours' : match[2].startsWith('h');
  if (decimals(number) > (hours ? 1 : 3)) return { ok: false, error: hours ? `${rule.label} in hours can have at most 1 decimal.` : `${rule.label} can have at most 3 decimals.` };
  const value = hours ? toDays(Number(number), rule.hoursPerDay) : Number(number);
  if (!Number.isFinite(value)) return { ok: false, error: `${rule.label} is a number of days such as 2, 2d or 1.5, or hours such as 16h.` };
  if (rule.aboveZero && value <= 0) return { ok: false, error: `${rule.label} must be above 0 days.` };
  if (value > rule.max) return { ok: false, error: `${rule.label} can be at most ${rule.max} days.` };
  return { ok: true, value };
}

export const TASK_DAYS_MAX = 1000;
export const SCOPE_MAX = 10_000;

export const ALLOCATION_ZERO_HINT = 'An allocation of 0 counts nothing; clear it instead?';
export const ALLOCATION_TOO_HIGH = "An allocation can't be more than 100%.";
export const ALLOCATION_INVALID = 'Allocation is a single number from 0 to 100';

/** Allocation %: `20`, `20%`, `12.5`. Empty is null ("No allocation"); 0 is kept with a hint; above 100, a range and a second decimal are refused. */
export function parsePercentInput(text: string): NumberParse {
  const cleaned = text.trim().replace(/\s+/g, '');
  if (cleaned === '') return { ok: true, value: null };
  const match = /^(\d{1,6}(?:\.\d+)?)%?$/.exec(cleaned);
  if (!match) return { ok: false, error: ALLOCATION_INVALID };
  const number = match[1] ?? '';
  const value = Number(number);
  if (value > 100) return { ok: false, error: ALLOCATION_TOO_HIGH };
  if (decimals(number) > 1) return { ok: false, error: 'An allocation can have at most 1 decimal.' };
  return value === 0 ? { ok: true, value: 0, hint: ALLOCATION_ZERO_HINT } : { ok: true, value };
}

/** A stored number as the entry text: no trailing zeros, at most 3 decimals. Empty for null. */
export const numberText = (value: number | null | undefined): string => (value === null || value === undefined ? '' : String(Math.round(value * 1000) / 1000));

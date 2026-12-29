// BR-GEN-2: plan-date arithmetic on integer day numbers (days since 1970-01-01). No `Date`, no `Intl`, no time zone
// (BR-GEN-1, CV-04): the civil-calendar conversion is pure integer arithmetic, so the result cannot depend on the machine.
import { isWorkingDayNumber, nextWorkingNumber } from './holidays.ts';

export type PlanDate = string;

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

const pad = (value: number, width: number): string => String(value).padStart(width, '0');

/** Days since 1970-01-01 of a proleptic Gregorian civil date (Howard Hinnant's algorithm, integer only). */
function daysFromCivil(year: number, month: number, day: number): number {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

function civilFromDays(days: number): { year: number; month: number; day: number } {
  const z = days + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp < 10 ? mp + 3 : mp - 9;
  return { year: yoe + era * 400 + (month <= 2 ? 1 : 0), month, day };
}

export function dayNumber(date: PlanDate): number {
  if (typeof date !== 'string') return Number.NaN; // BR-API-2: no throw on an ill-formed date
  return daysFromCivil(Number(date.slice(0, 4)), Number(date.slice(5, 7)), Number(date.slice(8, 10)));
}

export function fromDayNumber(days: number): PlanDate {
  const { year, month, day } = civilFromDays(days);
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
}

/** A string `YYYY-MM-DD` that names a real day (it survives the round trip through its day number); BR-API-2 guards on it. */
const wellFormed = (date: unknown): date is PlanDate => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && fromDayNumber(dayNumber(date)) === date;

export const addDays = (date: PlanDate, days: number): PlanDate => fromDayNumber(dayNumber(date) + days);

/** Monday = 1 ... Sunday = 7. 1970-01-01 was a Thursday. */
export const isoWeekday = (date: PlanDate): number => ((((dayNumber(date) + 3) % 7) + 7) % 7) + 1;

/** A working day: Monday to Friday and not a holiday (OWN-D99). */
export const isWeekday = (date: PlanDate): boolean => isWorkingDayNumber(dayNumber(date));

/** The key of an ISO week: the Monday of it (never the ISO week-year). */
export const mondayOf = (date: PlanDate): PlanDate => addDays(date, 1 - isoWeekday(date));

export const monthIndex = (date: PlanDate): number => Number(date.slice(0, 4)) * 12 + (Number(date.slice(5, 7)) - 1);

export function monthStart(index: number): PlanDate {
  return `${pad(Math.floor(index / 12), 4)}-${pad((index % 12) + 1, 2)}-01`;
}

export function monthEnd(index: number): PlanDate {
  return addDays(monthStart(index + 1), -1);
}

export const firstDayOfMonthAfter = (date: PlanDate): PlanDate => monthStart(monthIndex(date) + 1);

/** `Dec 26`: three-letter English month, a space and the two-digit year. */
export function monthLabel(index: number): string {
  return `${MONTH_NAMES[index % 12] ?? ''} ${pad(Math.floor(index / 12) % 100, 2)}`;
}

export function nextWorkingDay(date: PlanDate): PlanDate {
  if (!wellFormed(date)) return date; // BR-API-2: an ill-formed date comes back unchanged, never a loop or a throw
  return fromDayNumber(nextWorkingNumber(dayNumber(date)));
}

/** Moves forward `k >= 0` working days (Monday to Friday, holidays skipped) from `date` (0 = `date` itself, which must be a working day to count). */
export function addWorkingDays(date: PlanDate, k: number): PlanDate {
  if (!wellFormed(date) || !Number.isFinite(k)) return date; // BR-API-2: the neutral value of an ill-formed date or count
  let current = date;
  let left = k;
  while (left > 0) {
    current = addDays(current, 1);
    if (isWeekday(current)) left -= 1;
  }
  return current;
}

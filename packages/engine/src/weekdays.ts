// BR-WEEKDAYS-1..3: working days (Monday to Friday, less the holidays of OWN-D99). Closed form: whole weeks times five plus the remainder, less the holidays.
import { dayNumber, monthEnd, monthStart } from './dates.ts';
import type { PlanDate } from './dates.ts';
import { isRealDay } from './dates-check.ts';
import { holidaysBetween } from './holidays.ts';

export { isWorkingDayNumber } from './holidays.ts';

const valid = (day: PlanDate | null | undefined): day is PlanDate => typeof day === 'string' && isRealDay(day);

/** Working days among the day numbers `from..to` inclusive (0 when `to < from`). */
export function weekdaysBetween(from: number, to: number): number {
  const total = to - from + 1;
  if (total <= 0) return 0;
  const weeks = Math.floor(total / 7);
  let count = weeks * 5;
  // the remaining 0..6 days start on the same weekday as `from` (a whole number of weeks was skipped)
  const first = ((((from + 3) % 7) + 7) % 7) + 1;
  for (let i = 0, left = total - weeks * 7; i < left; i += 1) if (((first - 1 + i) % 7) + 1 <= 5) count += 1;
  return count - holidaysBetween(from, to); // every holiday is a Monday to a Friday
}

/** BR-WEEKDAYS-1: the count of working days `d` with `start <= d <= finish`; 0 for a null or ill-formed day or an inverted range. */
export function weekdays(start: PlanDate | null, finish: PlanDate | null): number {
  if (!valid(start) || !valid(finish)) return 0;
  return weekdaysBetween(dayNumber(start), dayNumber(finish));
}

/** BR-WEEKDAYS-2: working days of one calendar month that also lie in `[from, to]` (a null bound is open). */
export function weekdaysInMonth(monthIndex: number, from?: PlanDate | null, to?: PlanDate | null): number {
  let lo = dayNumber(monthStart(monthIndex));
  let hi = dayNumber(monthEnd(monthIndex));
  if (from !== undefined && from !== null) { if (!valid(from)) return 0; lo = Math.max(lo, dayNumber(from)); }
  if (to !== undefined && to !== null) { if (!valid(to)) return 0; hi = Math.min(hi, dayNumber(to)); }
  return weekdaysBetween(lo, hi);
}

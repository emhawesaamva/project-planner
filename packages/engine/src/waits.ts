// OWN-D25 (2026-12-16): wait tasks. A wait is a pause in a work project: from its start date it covers `days` consecutive working days (Monday to Friday and not a
// holiday, the engine's one working-day rule, OWN-D99), starting on the start date or, when that is a weekend day or a holiday, on the next working day. The end date is the last of those days and
// is never stored. Everything that reads a wait (the End date walk, load, the views) takes it from here, so there is one copy of the arithmetic.
import { dayNumber, fromDayNumber } from './dates.ts';
import type { PlanDate } from './dates.ts';
import { isWorkingDayNumber, nextWorkingNumber } from './holidays.ts';
import { weekdaysBetween } from './weekdays.ts';
import type { CalcWait, Id } from './calc-types.ts';

export interface WaitSpan { firstDay: PlanDate; endDate: PlanDate; firstNumber: number; endNumber: number }

/** The first and last working day of a wait of `days` working days starting at `startDate`; null for an ill-formed date or a `days` that is not a whole number of 1 or more. */
export function waitSpan(startDate: PlanDate, days: number): WaitSpan | null {
  if (!Number.isInteger(days) || days < 1) return null;
  const start = dayNumber(startDate);
  if (!Number.isFinite(start)) return null;
  const first = nextWorkingNumber(start);
  // `days` working days from a working day: whole weeks of five, then the remainder and one more for each holiday passed
  const extra = days - 1;
  let end = first + Math.floor(extra / 5) * 7;
  for (let left = extra - weekdaysBetween(first + 1, end); left > 0; ) {
    end += 1;
    if (isWorkingDayNumber(end)) left -= 1;
  }
  return { firstDay: fromDayNumber(first), endDate: fromDayNumber(end), firstNumber: first, endNumber: end };
}

/** The calendar intervals (day numbers, inclusive, merged and sorted) the waits of one project cover. Overlapping or touching waits become one interval, so a day counts once. */
export function waitIntervals(waits: readonly Pick<CalcWait, 'startDate' | 'days'>[]): { from: number; to: number }[] {
  const spans: { from: number; to: number }[] = [];
  for (const wait of waits) {
    const span = waitSpan(wait.startDate, wait.days);
    if (span !== null) spans.push({ from: span.firstNumber, to: span.endNumber });
  }
  spans.sort((a, b) => a.from - b.from || a.to - b.to);
  const merged: { from: number; to: number }[] = [];
  for (const span of spans) {
    const last = merged[merged.length - 1];
    if (last !== undefined && span.from <= last.to + 1) last.to = Math.max(last.to, span.to);
    else merged.push({ ...span });
  }
  return merged;
}

export type WaitIntervals = readonly { from: number; to: number }[];

export function inWait(intervals: WaitIntervals, n: number): boolean {
  for (const interval of intervals) {
    if (n < interval.from) return false;
    if (n <= interval.to) return true;
  }
  return false;
}

/** Working days inside `[from, to]` (day numbers) that a wait covers, each counted once. */
export function waitWorkingDaysIn(intervals: WaitIntervals, from: number, to: number): number {
  let count = 0;
  for (const interval of intervals) {
    const lo = Math.max(interval.from, from);
    const hi = Math.min(interval.to, to);
    if (hi >= lo) count += weekdaysBetween(lo, hi);
  }
  return count;
}

/** The end date of the project's last wait (the latest end among them), or null when it has none. */
export function lastWaitEnd(waits: readonly Pick<CalcWait, 'startDate' | 'days'>[]): { endDate: PlanDate; id: Id | null } | null {
  let best: { endDate: PlanDate; id: Id | null } | null = null;
  for (const wait of waits) {
    const span = waitSpan(wait.startDate, wait.days);
    if (span === null) continue;
    const id = (wait as { id?: Id | null }).id ?? null;
    if (best === null || span.endDate > best.endDate || (span.endDate === best.endDate && (id ?? '') > (best.id ?? ''))) best = { endDate: span.endDate, id };
  }
  return best;
}

// OWN-D62 (2026-12-21): moving the dated items of a project. Two rules, both pure:
//  - a start-date move carries the project's open milestones and its waits by the same number of working days (`workingDayShift`,
//    `shiftWorkingDays`); deadlines and done milestones stay;
//  - the task end date of a milestone (`milestoneTaskEnds`, in finish.ts beside the walk it shares with the End date).
import { addDays, isWeekday, nextWorkingDay } from './dates.ts';
import type { PlanDate } from './dates.ts';
import { weekdays } from './weekdays.ts';

const WELL_FORMED = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The signed number of working days from `from` to `to`, each first moved to its next working day (a Saturday or a holiday counts as
 * the working day after it): Monday to Wednesday of one week is 2, Friday to the Monday after it is 1, the reverse is -1. 0 for an ill-formed date.
 */
export function workingDayShift(from: PlanDate, to: PlanDate): number {
  if (!WELL_FORMED.test(from) || !WELL_FORMED.test(to)) return 0;
  const a = nextWorkingDay(from);
  const b = nextWorkingDay(to);
  if (a === b) return 0;
  return b > a ? weekdays(a, b) - 1 : -(weekdays(b, a) - 1);
}

/** `date` (first moved to its next working day) carried `shift` working days later, or earlier when `shift` is negative. An ill-formed date comes back unchanged. */
export function shiftWorkingDays(date: PlanDate, shift: number): PlanDate {
  if (!WELL_FORMED.test(date) || !Number.isInteger(shift)) return date;
  let current = nextWorkingDay(date);
  const step = shift < 0 ? -1 : 1;
  for (let left = Math.abs(shift); left > 0; ) {
    current = addDays(current, step);
    if (isWeekday(current)) left -= 1;
  }
  return current;
}

// OWN-D163: what `finishChanges` (BR-FINISH-13) cannot say. The End date is the latest of the end of the work, the last milestone and the last wait, so the work
// can end later without the End date moving. Pure; the End date rule itself (BR-FINISH-5, OWN-D25) is not touched.
import { dayNumber } from './dates.ts';
import type { PlanDate } from './dates.ts';
import type { CalcWait, Id, ScheduleMap } from './calc-types.ts';
import { waitIntervals, waitWorkingDaysIn } from './waits.ts';
import { weekdaysBetween } from './weekdays.ts';

/** OWN-D163: a later end of the work is said when at most this many working days (one week) are left before the End date moves. */
export const WORK_END_MARGIN_DAYS = 5;

/** `after` and `workingDaysLeft` are null when the work no longer has an end: its start date, size or people went, and a milestone keeps the End date where it was. */
export interface WorkEndChange { projectId: Id; before: PlanDate; after: PlanDate | null; endDate: PlanDate; workingDaysLeft: number | null }

/**
 * The projects whose work ends later while the End date stays the same day, in the key order of `after`: those with at most `WORK_END_MARGIN_DAYS` working days left
 * between the new end of the work and the End date, and those whose work loses its end. A day a wait covers is not a day left: no work is done on it (OWN-D25).
 * `waits` are the waits after the change. Work that is all done is not listed: it cannot slip any more.
 */
export function workEndChanges(before: ScheduleMap, after: ScheduleMap, waits: readonly CalcWait[]): WorkEndChange[] {
  const out: WorkEndChange[] = [];
  for (const [projectId, now] of Object.entries(after)) {
    const was = before[projectId];
    const ended = was?.effortFinish ?? null;
    if (was === undefined || ended === null || now.finish === null || now.finish !== was.finish) continue;
    if (now.effortFinish === null) {
      if (now.state === 'unscheduled') out.push({ projectId, before: ended, after: null, endDate: now.finish, workingDaysLeft: null });
      continue;
    }
    if (now.effortFinish <= ended || now.remainingDays === 0) continue;
    const [from, to] = [dayNumber(now.effortFinish) + 1, dayNumber(now.finish)];
    const workingDaysLeft = weekdaysBetween(from, to) - waitWorkingDaysIn(waitIntervals(waits.filter((wait) => wait.projectId === projectId)), from, to);
    if (workingDaysLeft <= WORK_END_MARGIN_DAYS) out.push({ projectId, before: ended, after: now.effortFinish, endDate: now.finish, workingDaysLeft });
  }
  return out;
}

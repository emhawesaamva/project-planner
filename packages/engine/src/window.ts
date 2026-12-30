// BR-WINDOW-1..6: the month window and the Gantt geometry. Bars are drawn from the calculated schedule (Y18), day-granular.
import { addDays, dayNumber, monthEnd, monthIndex, monthLabel, monthStart } from './dates.ts';
import type { PlanDate } from './dates.ts';
import { computeSchedules, milestonePlannedDates } from './finish.ts';
import { extractEvents } from './events.ts';
import { waitSpan } from './waits.ts';
import { compareText, isLive } from './calc-types.ts';
import type { CalcMilestone, CalcSnapshot, Id, ScheduleMap } from './calc-types.ts';

export interface Month { index: number; year: number; month: number; label: string; start: PlanDate; end: PlanDate }
/** `from` is the first day, `to` the last day and `end` the day after the last (unlike `Month.end`, ruling Q16). */
export interface Window { months: Month[]; from: PlanDate; to: PlanDate; end: PlanDate }

const monthOf = (index: number): Month => ({ index, year: Math.floor(index / 12), month: (index % 12) + 1, label: monthLabel(index), start: monthStart(index), end: monthEnd(index) });
const MONTH_TEXT = /^(\d{4})-(0[1-9]|1[0-2])$/;
const indexOfText = (text: string | undefined): number | null => {
  const match = text === undefined ? null : MONTH_TEXT.exec(text);
  return match ? Number(match[1]) * 12 + Number(match[2]) - 1 : null;
};

/** `count` months from the month `first`, of any length: for the checks that read every month with load (`loadWindow`); a window asked for from outside is `computeWindow`'s. */
export function windowOfMonths(first: number, count: number): Window {
  const months = Array.from({ length: count }, (_, i) => monthOf(first + i));
  const last = months[months.length - 1] as Month;
  return { months, from: (months[0] as Month).start, to: last.end, end: addDays(last.end, 1) };
}

/** BR-WINDOW-1: the month of `today` and `windowMonths` months, or an explicit `'YYYY-MM'` range of 1 to 36 months (an ill-formed one is ignored). */
export function computeWindow(today: PlanDate, settings: { windowMonths: number }, override?: { fromMonth?: string; toMonth?: string }): Window {
  let first = monthIndex(today);
  let count = settings.windowMonths;
  const from = indexOfText(override?.fromMonth);
  const to = indexOfText(override?.toMonth);
  if (from !== null && to !== null && to >= from && to - from + 1 <= 36) {
    first = from;
    count = to - from + 1;
  }
  return windowOfMonths(first, count);
}

/** BR-WINDOW-2: the x position in percent, clamped to 0..100, on day numbers. */
export function windowX(window: Window, day: PlanDate): number {
  const span = dayNumber(window.end) - dayNumber(window.from);
  return Math.min(100, Math.max(0, ((dayNumber(day) - dayNumber(window.from)) / span) * 100));
}

export interface GanttRow {
  projectId: Id; groupId: Id | null; headingBefore: boolean; left: number; width: number;
  startsBeforeWindow: boolean; endsAfterWindow: boolean; openEnded: boolean; outsideWindow: boolean;
  unscheduled: boolean; missing: ('start' | 'size' | 'allocation')[];
  deadlineMarks: { milestoneId: Id; date: PlanDate; x: number; type: 'hard' | 'soft' | null; governing: boolean }[];
  /** OWN-D25: the spans of the project's waits that touch the window (drawn at their own dates, clipped to the window, not to the bar). */
  waits: { waitId: Id | null; firstDay: PlanDate; endDate: PlanDate; left: number; width: number; startsBeforeWindow: boolean; endsAfterWindow: boolean }[];
}
export interface GanttGeometry { rows: GanttRow[]; bands: { name: string; left: number; width: number }[]; todayX: number | null }

const typeOf = (m: CalcMilestone): 'hard' | 'soft' | null => (m.deadlineType === 'hard' || m.deadlineType === 'soft' ? m.deadlineType : null);
/** BR-GEN-5: deadlines by (date, id), undated last. */
const byDateThenId = (a: CalcMilestone, b: CalcMilestone): number =>
  a.date === b.date ? compareText(a.id, b.id) : a.date === null ? 1 : b.date === null ? -1 : compareText(a.date, b.date);

/**
 * BR-ORDER-3 as amended by OWN-D9: a heading row is due before a project whose group differs from the row above it. With
 * nothing above (the previous group starts as null at the top of the list) an ungrouped project gets none; an ungrouped run that follows a
 * grouped project gets one ("No group"). The one rule for the Roadmap rows and `plan.projects`.
 */
export const headingDue = (groupId: Id | null, previousGroupId: Id | null): boolean => groupId !== previousGroupId;

/** BR-WINDOW-3..5: `projectIds` is the final display order (BR-ORDER, filtered, BR-FOLLOWS applied). */
export function ganttGeometry(snapshot: CalcSnapshot, today: PlanDate, window: Window, projectIds: readonly Id[], precomputed?: ScheduleMap): GanttGeometry {
  const schedules = precomputed ?? computeSchedules(snapshot, today);
  const projects = new Map(snapshot.projects.filter(isLive).map((project) => [project.id, project]));
  const rows: GanttRow[] = [];
  let previousGroup: Id | null = null;
  for (const id of projectIds) {
    const project = projects.get(id);
    const schedule = schedules[id];
    if (!project || !schedule) continue;
    const s = schedule.start;
    const f = schedule.finish;
    const barFrom = s > window.from ? s : window.from;
    const nextDay = f === null ? null : addDays(f, 1);
    const barTo = nextDay === null ? window.end : nextDay < window.end ? nextDay : window.end;
    const left = windowX(window, barFrom);
    const width = Math.max(0.3, windowX(window, barTo) - left);
    const governing = schedule.governingDeadline;
    const deadlineMarks: GanttRow['deadlineMarks'] = [];
    for (const m of snapshot.milestones.filter((x) => x.projectId === id && x.kind === 'deadline' && x.date !== null).sort(byDateThenId)) {
      const x = windowX(window, m.date as PlanDate);
      if (x > 0 && x < 100) deadlineMarks.push({ milestoneId: m.id, date: m.date as PlanDate, x, type: typeOf(m), governing: governing?.milestoneId === m.id });
    }
    const waitSpans: GanttRow['waits'] = [];
    for (const wait of (snapshot.waits ?? []).filter((x) => x.projectId === id)) {
      const span = waitSpan(wait.startDate, wait.days);
      if (span === null) continue;
      const after = addDays(span.endDate, 1); // the span covers the whole of its last day
      if (after <= window.from || span.firstDay >= window.end) continue;
      const from = span.firstDay > window.from ? span.firstDay : window.from;
      const to = after < window.end ? after : window.end;
      const x = windowX(window, from);
      waitSpans.push({ waitId: wait.id, firstDay: span.firstDay, endDate: span.endDate, left: x, width: Math.max(0.3, windowX(window, to) - x), startsBeforeWindow: span.firstDay < window.from, endsAfterWindow: after > window.end });
    }
    waitSpans.sort((a, b) => compareText(a.firstDay, b.firstDay) || compareText(a.waitId ?? '', b.waitId ?? ''));
    rows.push({
      projectId: id, groupId: project.groupId, headingBefore: headingDue(project.groupId, previousGroup), left, width,
      startsBeforeWindow: s < window.from, endsAfterWindow: f !== null && f >= window.end, openEnded: f === null,
      outsideWindow: (f !== null && f < window.from) || s >= window.end,
      unscheduled: schedule.state === 'unscheduled', missing: [...schedule.missing], deadlineMarks, waits: waitSpans,
    });
    previousGroup = project.groupId;
  }
  // event bands end at the start of the finish day (legacy)
  const bands = extractEvents(snapshot, today, window)
    .filter((item) => item.type === 'window' && item.date !== null && item.end !== null)
    .map((item) => {
      const left = windowX(window, item.date as PlanDate);
      return { name: item.label, left, width: Math.max(0.3, windowX(window, item.end as PlanDate) - left) };
    });
  return { rows, bands, todayX: window.from <= today && today < window.end ? windowX(window, today) : null };
}

/** `date` is the entered date; `plannedDate` (OWN-D80) the one worked out from the tasks. A milestone with no entered date is placed (`x`, `state`, order) at its planned date. */
export interface GanttMilestoneRow { type: 'milestone'; milestoneId: Id; number: number; name: string; date: PlanDate | null; plannedDate: PlanDate | null; x: number | null; state: 'done' | 'late' | 'open' }
export interface GanttDeadline { milestoneId: Id; name: string; date: PlanDate; x: number; type: 'hard' | 'soft' | null; status: 'upcoming' | 'done'; governing: boolean }
export interface GanttMilestoneRows { projectId: Id; rows: GanttMilestoneRow[]; deadlines: GanttDeadline[]; empty: boolean }

/** BR-WINDOW-6: the milestone rows under an open project. Tasks have no dates and are never rows. */
export function ganttMilestoneRows(snapshot: CalcSnapshot, today: PlanDate, projectId: Id, window: Window, precomputed?: ScheduleMap): GanttMilestoneRows {
  const own = snapshot.milestones.filter((m) => m.projectId === projectId);
  const governing = (precomputed ?? computeSchedules(snapshot, today))[projectId]?.governingDeadline ?? null;
  const status = (m: CalcMilestone): 'upcoming' | 'done' => (m.status === 'done' ? 'done' : 'upcoming');
  const milestones = own.filter((m) => m.kind === 'milestone');
  const planned = milestonePlannedDates(snapshot, today, projectId);
  const at = (m: CalcMilestone): PlanDate | null => m.date ?? planned[m.id] ?? null;
  const placed = milestones.filter((m) => at(m) !== null).sort((a, b) => compareText(at(a) as string, at(b) as string) || (a.number ?? 0) - (b.number ?? 0) || compareText(a.id, b.id));
  const unplaced = milestones.filter((m) => at(m) === null).sort((a, b) => (a.number ?? 0) - (b.number ?? 0) || compareText(a.id, b.id));
  return {
    projectId,
    rows: [...placed, ...unplaced].map((m) => {
      const date = at(m);
      return {
        type: 'milestone' as const, milestoneId: m.id, number: m.number ?? 0, name: m.name, date: m.date, plannedDate: planned[m.id] ?? null,
        x: date === null ? null : windowX(window, date),
        state: m.status === 'done' ? 'done' : date !== null && date < today ? 'late' : 'open',
      };
    }),
    deadlines: own.filter((m) => m.kind === 'deadline' && m.date !== null).sort(byDateThenId).map((m) => ({
      milestoneId: m.id, name: m.name, date: m.date as PlanDate, x: windowX(window, m.date as PlanDate), type: typeOf(m), status: status(m), governing: governing?.milestoneId === m.id,
    })),
    empty: own.length === 0,
  };
}

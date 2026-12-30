// BR-LOAD-1..14 (Y12): monthly allocation per person and the team's work in days. A cell is what the person's allocations
// claim on average over the working days of the month on which they are available (owner 2026-12-30, was: over every working day of the month): a day with
// capacity 0 is no day of theirs, and any other capacity counts as a whole day, so nothing is weighted by capacity. Pure: `today` is an argument (BR-GEN-1a).
import type { PlanDate } from './dates.ts';
import { sortCapacity } from './capacity.ts';
import { computeSchedules, effectivePeriod } from './finish.ts';
import { startDateOrder } from './projects.ts';
import { computeWindow, windowOfMonths } from './window.ts';
import type { Month, Window } from './window.ts';
import { fiscalQuarters } from './fiscal.ts';
import type { FiscalQuarter } from './fiscal.ts';
import { weekdays, weekdaysInMonth } from './weekdays.ts';
import { percent1Text } from './rounding.ts';
import { byOrderThenId, countsForNothing, isLive, isStakeholder, viewKeeper } from './calc-types.ts';
import type { CalcAssignment, CalcProject, Id, PlanPerson, PlanCalcSnapshot, ProjectSchedule, ScheduleMap, ViewLike } from './calc-types.ts';
import { dayNumber, monthIndex } from './dates.ts';
import { isWorkingDayNumber } from './weekdays.ts';
import { inWait, waitIntervals } from './waits.ts';

export type LoadBand = 'none' | 'light' | 'under' | 'full' | 'heavy' | 'over' | 'critical';
export type PersonKind = 'team' | 'stakeholder' | 'consultant' | 'placeholder' | 'project-manager';

export interface LoadOptions {
  fromMonth?: string;
  toMonth?: string;
  /** The months to read, of any length (`loadWindow`); it wins over `fromMonth` and `toMonth`, which hold 36 months at most. */
  window?: Window;
  /** Accepted and echoed, no effect: allocations are single values (BR-LOAD-2). */
  variant?: 'low' | 'mid' | 'high';
  /** A display filter on the person rows only (canon C14.19); the team totals ignore it. */
  personKinds?: readonly PersonKind[];
  view?: ViewLike;
  /** Precomputed schedules (BR-LOAD-14); default `computeSchedules(snapshot, today)`. */
  schedules?: ScheduleMap;
}
export interface LoadRow {
  key: Id; personId: Id; name: string;
  allocated: number[]; workDays: number[]; availableDays: number[]; availability: (number | null)[]; assigned: boolean[]; over: boolean[];
  band: LoadBand[]; cell: string[]; qAllocated: number[]; qBand: LoadBand[]; qCell: string[];
  /** OWN-D52: the quarter is over-allocated when its peak month is. */
  qOver: boolean[];
  /** UC-16 (OWN-D63): the capacity on `today`, whatever months are shown (null: not set). */
  availabilityToday: number | null;
  /** UC-16: per month, the capacity rows that start after the month's first day and on or before its last, in date order. */
  availabilityChanges: { from: PlanDate; percent: number | null }[][];
}
export interface LoadContribution {
  projectId: Id | null; key: Id; monthIndex: number; assignmentId: Id | null; allocationPercent: number | null; activeDays: number | null;
  /** The working days of the month. */
  weekdays: number;
  /** Owner 2026-12-30: those on which the person is available (capacity above 0): what `allocated` is divided by. */
  availableWeekdays: number;
  allocated: number; workDays: number; restricted: boolean;
  /**
   * The project has no End date. Unscheduled (no size, no start or no allocation; OWN-D97, was UC-14): it adds no load, and `activeDays`, `allocated` and
   * `workDays` are 0. Beyond the horizon: the allocation is counted with no end.
   */
  noSchedule: boolean;
}
/** OWN-D25: the working days of one month on which one assignment claims nothing because a wait of its project covers them (only where the assignment would otherwise be active). */
export interface LoadPause { projectId: Id; key: Id; monthIndex: number; assignmentId: Id | null; pausedDays: number;
  /** Owner 2026-12-30: how many of `pausedDays` come after the last day of the project's work, outside a wait (left out when there is none): the work is done, not paused. */
  doneDays?: number;
  /** Owner 2026-12-30: how many of `pausedDays` are days on which the person is not available, whatever the project does then (left out when there is none); none of them is in `doneDays`. */
  awayDays?: number }
export interface LoadResult {
  months: Month[]; variant: 'low' | 'mid' | 'high'; rows: LoadRow[]; team: number[]; teamAvailableDays: number[];
  quarters: FiscalQuarter[]; teamQ: number[]; contributions: LoadContribution[]; pauses: LoadPause[]; overAllocated: Id[]; unownedProjectIds: Id[]; // OWN-D51: no missingCapacity list (an unset capacity counts 100 %)
}

/**
 * BR-LOAD-9 (OWN-D72): `r` is the allocated fraction (allocated / 100). At the defaults: light under 75 %, under from 75 % to below 90 %, full from 90 % to 110 %, heavy to
 * 130 %, over to below 150 %, critical from 150 %. The upper edges of full and heavy take 0.0005 more, the same 0.05 points as BR-LOAD-10. A band is a colour range only:
 * over-allocated is `isOverAllocated`. At the defaults the two agree (OWN-D74): full is never over-allocated, heavy and above always are. With other thresholds they can differ.
 * A project manager's cells are `light` whatever the figure (OWN-D73, `computeLoad`).
 */
export function loadBand(r: number, loadBands: readonly number[]): LoadBand {
  const [t0 = 0.75, t1 = 0.9, t2 = 1.1, t3 = 1.3, t4 = 1.5] = loadBands;
  if (r <= 0) return 'none';
  if (r < t0) return 'light';
  if (r < t1) return 'under';
  if (r <= t2 + 0.0005) return 'full';
  if (r <= t3 + 0.0005) return 'heavy';
  if (r < t4) return 'over';
  return 'critical';
}

/** BR-LOAD-10 (OWN-D74: over 110 %, was over 100 %): the one over-allocation literal, unrounded, never derived from `settings.loadBands`. */
export const OVER_LIMIT = 110.05;
export const isOverAllocated = (allocated: number): boolean => allocated > OVER_LIMIT;

interface Availability { percentOn(day: number): number | null; changesIn(start: number, end: number): { from: PlanDate; percent: number | null }[] }
function availabilityOf(person: Pick<PlanPerson, 'capacity'> | undefined): Availability {
  const rows = sortCapacity((person?.capacity ?? []).map((row) => ({ from: row.from ?? null, percent: row.percent ?? null })))
    .map((row) => ({ from: row.from === null ? Number.NEGATIVE_INFINITY : dayNumber(row.from), on: row.from, percent: row.percent }));
  return {
    changesIn: (start, end) => rows.filter((row) => row.on !== null && row.from > start && row.from <= end).map((row) => ({ from: row.on as PlanDate, percent: row.percent })),
    // BR-CAPACITY-1: the last applicable row wins and a later null row overrides an earlier number
    percentOn(day) {
      let value: number | null = null;
      for (const row of rows) if (row.from <= day) value = row.percent;
      return value;
    },
  };
}

const cellText = (allocated: number, assigned: boolean): string => (allocated >= 0.05 ? percent1Text(allocated) : assigned ? '' : '—');

/** The working days of a month on which someone is available. */
export function daysPresent(month: Pick<Month, 'start' | 'end'>, available: (day: number) => boolean): number {
  let days = 0;
  for (let d = dayNumber(month.start), last = dayNumber(month.end); d <= last; d += 1) if (isWorkingDayNumber(d) && available(d)) days += 1;
  return days;
}

/** Work with no End date is claimed with no end: the checks follow it for the five years of the End date's own walk (`WALK_HORIZON`). */
const HORIZON_MONTHS = 60;

/**
 * Owner 2026-12-30: the months the checks read (schedule notes, plan health, the preview of a change): from the month of `today` to the last one in which anyone has
 * load, and never fewer than the default window. They read the default window only, so an overload after it was not said.
 */
export function loadWindow(snapshot: PlanCalcSnapshot, today: PlanDate, schedules: ScheduleMap = computeSchedules(snapshot, today)): Window {
  const first = monthIndex(today);
  let last = first + snapshot.settings.windowMonths - 1;
  const people = new Map(snapshot.people.map((person) => [person.id, person]));
  const loading = new Set(snapshot.assignments.filter((a) => a.personId !== null && (a.allocationPercent ?? 0) > 0 && people.has(a.personId) && !countsForNothing(people.get(a.personId))).map((a) => a.projectId));
  for (const project of snapshot.projects) {
    const schedule = schedules[project.id];
    if (schedule === undefined || !isLive(project) || project.lifecycle === 'paused' || !loading.has(project.id)) continue;
    if (project.type !== 'event' && schedule.state === 'beyond-horizon') last = Math.max(last, monthIndex(schedule.anchor ?? today) + HORIZON_MONTHS);
    else {
      // the last day of the work, not the End date: a milestone or a wait that holds the End date carries no load (OWN-D38)
      const end = project.type === 'event' ? (effectivePeriod(project, schedule)?.to ?? null) : schedule.state === 'scheduled' ? schedule.effortFinish : null;
      if (end !== null) last = Math.max(last, monthIndex(end));
    }
  }
  return windowOfMonths(first, last - first + 1);
}
/** The later of two windows that start in the same month. */
export const longerWindow = (a: Window, b: Window): Window => (a.months.length >= b.months.length ? a : b);

/** The months of an over-allocation as its note names them: one by one up to twelve; more of them with each run of months in a row as "Jan 27 to Dec 31". */
export function monthsText(months: readonly Pick<Month, 'index' | 'label'>[]): string {
  if (months.length <= 12) return months.map((m) => m.label).join(', ');
  const runs: { from: Pick<Month, 'index' | 'label'>; to: Pick<Month, 'index' | 'label'> }[] = [];
  for (const month of months) {
    const run = runs[runs.length - 1];
    if (run !== undefined && run.to.index === month.index - 1) run.to = month;
    else runs.push({ from: month, to: month });
  }
  return runs.map(({ from, to }) => (from === to ? from.label : `${from.label} to ${to.label}`)).join(', ');
}

/** BR-LOAD-1..14. */
export function computeLoad(snapshot: PlanCalcSnapshot, today: PlanDate, opts: LoadOptions = {}): LoadResult {
  const schedules = opts.schedules ?? computeSchedules(snapshot, today);
  const window = opts.window ?? computeWindow(today, snapshot.settings, opts);
  const months = window.months;
  const live = snapshot.projects.filter(isLive);
  const byId = new Map(live.map((project) => [project.id, project]));
  const order = startDateOrder(live); // BR-ORDER, in-plan only (BR-GEN-6)
  const projects = order.map((id) => byId.get(id) as CalcProject);
  const assignmentsOf = new Map<Id, CalcAssignment[]>();
  for (const assignment of [...snapshot.assignments].sort(byOrderThenId)) {
    const list = assignmentsOf.get(assignment.projectId);
    if (list) list.push(assignment);
    else assignmentsOf.set(assignment.projectId, [assignment]);
  }
  const peopleById = new Map(snapshot.people.map((person) => [person.id, person]));
  const keeper = viewKeeper(opts.view);

  // BR-LOAD-1: load people are everyone with an allocation on an in-plan project; peopleOrder first, then first appearance
  const appearance: Id[] = [];
  const loadSet = new Set<Id>();
  for (const project of projects) {
    for (const assignment of assignmentsOf.get(project.id) ?? []) {
      if (assignment.personId === null || assignment.allocationPercent === null || !peopleById.has(assignment.personId)) continue;
      if (countsForNothing(peopleById.get(assignment.personId))) continue; // OWN-D48, OWN-D122: an inactive person or a stakeholder has no load row
      if (!loadSet.has(assignment.personId)) { loadSet.add(assignment.personId); appearance.push(assignment.personId); }
    }
  }
  const personIds: Id[] = [];
  for (const id of snapshot.settings.peopleOrder) if (loadSet.has(id) && !personIds.includes(id)) personIds.push(id);
  for (const id of appearance) if (!personIds.includes(id)) personIds.push(id);

  const availability = new Map(personIds.map((id) => [id, availabilityOf(peopleById.get(id))]));
  const monthWeekdays = months.map((m) => weekdaysInMonth(m.index));
  // Owner 2026-12-30: what each cell is divided by. Leave, a late start and an early departure take their days out, so they no longer hide an overload
  const present = new Map(personIds.map((id) => {
    const own = availability.get(id) as Availability;
    return [id, months.map((m) => daysPresent(m, (d) => own.percentOn(d) !== 0))];
  }));

  interface Cell { allocated: number; workDays: number }
  const cells = new Map<Id, Cell[]>(personIds.map((id) => [id, months.map(() => ({ allocated: 0, workDays: 0 }))]));
  const assigned = new Map<Id, boolean[]>(personIds.map((id) => [id, months.map(() => false)]));
  const contributions: LoadContribution[] = [];
  const pauses: LoadPause[] = [];
  const waitsOf = new Map<Id, NonNullable<PlanCalcSnapshot['waits']>[number][]>();
  for (const wait of snapshot.waits ?? []) {
    const list = waitsOf.get(wait.projectId);
    if (list) list.push(wait);
    else waitsOf.set(wait.projectId, [wait]);
  }
  const hiddenMerge = new Map<Id, { allocated: number; workDays: number }[]>(personIds.map((id) => [id, months.map(() => ({ allocated: 0, workDays: 0 }))]));
  const hiddenTouched = new Map<Id, boolean[]>(personIds.map((id) => [id, months.map(() => false)]));

  for (const project of projects) {
    const schedule: ProjectSchedule | undefined = schedules[project.id];
    if (schedule === undefined) continue;
    const onHold = project.lifecycle === 'paused'; // UC-17 (OWN-D64): a paused project loads no one (its people stay "assigned"); they load again when it is resumed
    const noSchedule = project.type !== 'event' && schedule.state !== 'scheduled'; // marked so in the breakdown
    const unscheduled = noSchedule && schedule.state === 'unscheduled'; // OWN-D97: it adds no load until it can be scheduled (its people stay "assigned")
    const isHidden = keeper.hidden.has(project.id);
    const passes = keeper.passesFilter(project.id);
    const pause = waitIntervals(waitsOf.get(project.id) ?? []); // OWN-D25: the days no assignment of this project claims anything
    // OWN-D38 (BR-LOAD-W3, which widens OWN-D27's BR-LOAD-W2): the load of a work project is the work the finish walk counts, and nothing else. From the
    // anchor (today, or the start when it is later) the people work at their allocations on every working day outside a wait until the remaining work is
    // used up (`effortFinish`); the last of those days carries only the part that finishes the work; every later day up to the End date carries nothing,
    // whether a wait or a milestone holds the End date there. Milestones are dates: they can hold the End date and they do not shape the load. So the load
    // from the anchor on adds up to the remaining work. Days before the anchor keep the allocation. An event or a beyond-horizon project is
    // not touched; an unscheduled project carries nothing at all (OWN-D97).
    let stop: number | null = null; // the last day that carries load; later days are idle like a day inside a wait
    let lastDayPart = 1; // the fraction of the people's work on `stop` that the remaining work still needs
    if (project.type !== 'event' && schedule.state === 'scheduled' && schedule.remainingDays !== null && schedule.anchor !== null) {
      const first = dayNumber(schedule.anchor);
      if (schedule.remainingDays <= 1e-9 || schedule.effortFinish === null) {
        stop = first - 1; // nothing remains: no day from the anchor on carries load
      } else {
        stop = dayNumber(schedule.effortFinish);
        let before = 0;
        let onLast = 0;
        for (const assignment of assignmentsOf.get(project.id) ?? []) {
          if (assignment.personId === null || assignment.allocationPercent === null || !loadSet.has(assignment.personId)) continue;
          const period = effectivePeriod(project, schedule);
          if (period === null) continue;
          const person = availability.get(assignment.personId) as Availability;
          const lo = Math.max(first, dayNumber(period.from));
          const hi = period.to === null ? stop : Math.min(stop, dayNumber(period.to));
          for (let d = lo; d <= hi; d += 1) {
            if (!isWorkingDayNumber(d) || inWait(pause, d) || person.percentOn(d) === 0) continue;
            const delivered = (assignment.allocationPercent / 100) * ((person.percentOn(d) ?? 100) / 100);
            if (d === stop) onLast += delivered;
            else before += delivered;
          }
        }
        lastDayPart = onLast > 0 ? Math.min(1, Math.max(0, (schedule.remainingDays - before) / onLast)) : 1;
      }
    }
    const paused = (d: number): boolean => inWait(pause, d) || (stop !== null && d > stop);
    const done = (d: number): boolean => stop !== null && d > stop && !inWait(pause, d);
    const part = (d: number): number => (stop !== null && d === stop ? lastDayPart : 1);
    // OWN-D49 (end-to-end F-06): a scheduled work project's load starts today (the start, when later, is already the period's start). The remaining work is
    // counted from today, so the earlier days of the current month carry nothing; before, they kept the allocation on top of the remaining work. Today, not
    // the schedule's anchor: the anchor skips a wait that covers today, and those wait days must still be reported as paused.
    // Owner 2026-12-29 (the load audit): the same for a project whose work has no End date (beyond the horizon). Its work is counted from today as well, and
    // it kept the allocation on the days already gone, in this month and in every earlier month shown, where a project with an End date has none.
    const loadFrom = project.type !== 'event' && schedule.state !== 'unscheduled' ? today : null;
    for (const assignment of assignmentsOf.get(project.id) ?? []) {
      const personId = assignment.personId;
      if (personId === null || !loadSet.has(personId)) continue;
      const period = effectivePeriod(project, schedule); // BR-PERIOD-3, BR-LOAD-14
      if (period === null) continue;
      const person = availability.get(personId) as Availability;
      // OWN-D48: a day on which the person's capacity is 0 is not available: no work and no load, counted with the paused days
      const idle = (d: number): boolean => paused(d) || person.percentOn(d) === 0;
      for (let i = 0; i < months.length; i += 1) {
        const m = months[i] as Month;
        // BR-LOAD-4: any calendar overlap with the month marks it assigned, with or without an allocation
        if (period.from <= m.end && (period.to === null || period.to >= m.start)) (assigned.get(personId) as boolean[])[i] = true;
        if (assignment.allocationPercent === null || onHold) continue;
        const from = loadFrom !== null && loadFrom > period.from ? loadFrom : period.from; // F-06
        const lo = from > m.start ? from : m.start;
        const hi = period.to === null || period.to > m.end ? m.end : period.to; // a null end runs to the end of the range
        if (lo > hi) continue;
        if (unscheduled) {
          // OWN-D97: listed with zeros, so the breakdown can say why it counts nothing; a hidden project adds no empty restricted line
          if (!isHidden && passes) contributions.push({ projectId: project.id, key: personId, monthIndex: m.index, assignmentId: assignment.id, allocationPercent: assignment.allocationPercent, activeDays: 0, weekdays: monthWeekdays[i] as number, availableWeekdays: (present.get(personId) as number[])[i] as number, allocated: 0, workDays: 0, restricted: false, noSchedule });
          continue;
        }
        const calendarDays = weekdays(lo, hi);
        let pausedDays = 0;
        let doneDays = 0;
        let awayDays = 0;
        let partial = 0; // the unused part of the last working day (OWN-D38)
        {
          for (let d = dayNumber(lo), last = dayNumber(hi); d <= last; d += 1) {
            if (!isWorkingDayNumber(d)) continue;
            if (idle(d)) { pausedDays += 1; if (person.percentOn(d) === 0) awayDays += 1; else if (done(d)) doneDays += 1; }
            else partial += 1 - part(d);
          }
        }
        const activeDays = calendarDays - pausedDays;
        if (pausedDays > 0 && !isHidden && passes) pauses.push({ projectId: project.id, key: personId, monthIndex: m.index, assignmentId: assignment.id, pausedDays, ...(doneDays > 0 ? { doneDays } : {}), ...(awayDays > 0 ? { awayDays } : {}) });
        if (activeDays <= 0) continue;
        const share = assignment.allocationPercent / 100;
        let work = 0;
        for (let d = dayNumber(lo), last = dayNumber(hi); d <= last; d += 1) {
          if (!isWorkingDayNumber(d) || idle(d)) continue;
          work += part(d) * share * ((person.percentOn(d) ?? 100) / 100);
        }
        const allocated = (assignment.allocationPercent * (activeDays - partial)) / ((present.get(personId) as number[])[i] as number); // `activeDays` are days they are available
        if (isHidden) {
          // BR-GEN-11: hidden allocation is counted, not dropped, in one merged contribution per (person, month)
          if (!passes) continue;
          const merged = (hiddenMerge.get(personId) as { allocated: number; workDays: number }[])[i] as { allocated: number; workDays: number };
          merged.allocated += allocated;
          merged.workDays += work;
          (hiddenTouched.get(personId) as boolean[])[i] = true;
          continue;
        }
        if (!passes) continue;
        const cell = (cells.get(personId) as Cell[])[i] as Cell;
        cell.allocated += allocated;
        cell.workDays += work;
        contributions.push({ projectId: project.id, key: personId, monthIndex: m.index, assignmentId: assignment.id, allocationPercent: assignment.allocationPercent, activeDays, weekdays: monthWeekdays[i] as number, availableWeekdays: (present.get(personId) as number[])[i] as number, allocated, workDays: work, restricted: false, noSchedule });
      }
    }
  }
  // the merged contribution is listed last in its cell
  for (const id of personIds) {
    for (let i = 0; i < months.length; i += 1) {
      if (!(hiddenTouched.get(id) as boolean[])[i]) continue;
      const merged = (hiddenMerge.get(id) as { allocated: number; workDays: number }[])[i] as { allocated: number; workDays: number };
      const cell = (cells.get(id) as Cell[])[i] as Cell;
      cell.allocated += merged.allocated;
      cell.workDays += merged.workDays;
      contributions.push({ projectId: null, key: id, monthIndex: (months[i] as Month).index, assignmentId: null, allocationPercent: null, activeDays: null, weekdays: monthWeekdays[i] as number, availableWeekdays: (present.get(id) as number[])[i] as number, allocated: merged.allocated, workDays: merged.workDays, restricted: true, noSchedule: false });
    }
  }

  const quarters = fiscalQuarters(window, snapshot.settings);
  const quarterMonths = quarters.map((q) => {
    const out: number[] = [];
    for (let i = 0; i < months.length; i += 1) {
      const idx = (months[i] as Month).index;
      if (idx >= q.startMonth && idx <= q.endMonth) out.push(i);
    }
    return out;
  });

  const rows: LoadRow[] = [];
  const bands = snapshot.settings.loadBands;
  const shown = personIds.filter((id) => {
    const kind = peopleById.get(id)?.kind;
    return opts.personKinds === undefined || (kind !== undefined && (opts.personKinds as readonly string[]).includes(kind));
  });
  const team = months.map(() => 0);
  const teamAvailableDays = months.map(() => 0);
  const rowOf = new Map<Id, LoadRow>();
  for (const id of personIds) {
    const person = peopleById.get(id) as PlanPerson;
    const cell = cells.get(id) as Cell[];
    const own = availability.get(id) as Availability;
    // OWN-D73: a project manager is not measured against the bands: every cell is light, empty months too, and none is over-allocated. The figures, the work and the team totals are as for everyone.
    const measured = person.kind !== 'project-manager';
    const bandOf = (a: number): LoadBand => (measured ? loadBand(a / 100, bands) : 'light');
    const overOf = (a: number): boolean => measured && isOverAllocated(a);
    const allocated = cell.map((c) => c.allocated);
    const workDays = cell.map((c) => c.workDays);
    const availableDays = months.map((m) => {
      let sum = 0;
      for (let d = dayNumber(m.start), last = dayNumber(m.end); d <= last; d += 1) if (isWorkingDayNumber(d)) sum += (own.percentOn(d) ?? 100) / 100;
      return sum;
    });
    const assignedRow = assigned.get(id) as boolean[];
    // OWN-D52 (BR-LOAD-13): a quarter cell is its peak month (the highest monthly allocation of the quarter's months in the window), not the average, so a
    // month over 110 % shows on the quarter too; the band and the over flag follow the peak. The team's quarter work days (`teamQ`) stay sums.
    const qAllocated = quarterMonths.map((list) => (list.length === 0 ? 0 : Math.max(...list.map((i) => allocated[i] as number))));
    const row: LoadRow = {
      key: id, personId: id, name: person.name, allocated, workDays, availableDays,
      availability: months.map((m) => { const p = own.percentOn(dayNumber(m.start)); return p; }),
      assigned: assignedRow,
      over: allocated.map(overOf),
      band: allocated.map(bandOf),
      cell: allocated.map((a, i) => cellText(a, assignedRow[i] as boolean)),
      qAllocated,
      qBand: qAllocated.map(bandOf),
      qCell: qAllocated.map((a, q) => cellText(a, (quarterMonths[q] as number[]).some((i) => assignedRow[i] as boolean))),
      qOver: qAllocated.map(overOf),
      availabilityToday: own.percentOn(dayNumber(today)),
      availabilityChanges: months.map((m) => own.changesIn(dayNumber(m.start), dayNumber(m.end))),
    };
    rowOf.set(id, row);
    // BR-LOAD-8: the team ignores personKinds, in row order
    for (let i = 0; i < months.length; i += 1) {
      team[i] = (team[i] as number) + (workDays[i] as number);
      teamAvailableDays[i] = (teamAvailableDays[i] as number) + (availableDays[i] as number);
    }
  }
  for (const id of shown) rows.push(rowOf.get(id) as LoadRow);
  const teamQ = quarterMonths.map((list) => list.reduce((s, i) => s + (team[i] as number), 0));

  // BR-LOAD-5: in-plan work projects with no allocated assignment, in BR-ORDER, view applied (OWN-D122: a stakeholder's allocation is none)
  const unownedProjectIds = projects
    .filter((project) => project.type === 'work' && !(assignmentsOf.get(project.id) ?? []).some((a) => a.allocationPercent !== null && !(a.personId !== null && isStakeholder(peopleById.get(a.personId)))) && keeper.kept(project.id))
    .map((project) => project.id);

  return {
    months, variant: opts.variant ?? 'mid', rows, team, teamAvailableDays, quarters, teamQ, contributions, pauses,
    overAllocated: rows.filter((row) => row.over.some(Boolean)).map((row) => row.key),
    unownedProjectIds,
  };
}

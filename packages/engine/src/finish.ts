// BR-FINISH-1..13 and BR-PERIOD-2..3: size, remaining work, the rate (Y6), the calculated finish (Y9) and `ProjectSchedule`.
// Pure: `today` arrives as an argument (BR-GEN-1a). Every schedule is computed from the project's own record, tasks, milestones
// and assignments and the availability of its people only (BR-FINISH-12), so there is no circularity and no iteration.
import { dayNumber, fromDayNumber, nextWorkingDay } from './dates.ts';
import type { PlanDate } from './dates.ts';
import { calcSpan } from './links.ts';
import { startDateOrder } from './projects.ts';
import { byMilestoneNumber } from './positions.ts';
import { isWorkingDayNumber, lastWorkingNumber, nextWorkingNumber } from './holidays.ts';
import { weekdays } from './weekdays.ts';
import { lastWaitEnd, waitIntervals, waitWorkingDaysIn } from './waits.ts';
import type { WaitIntervals } from './waits.ts';
import { byOrderThenId, compareText, countsForNothing, isLive } from './calc-types.ts';
import type { CalcAssignment, CalcMilestone, CalcPerson, CalcProject, CalcTask, CalcWait, Id, ProjectSchedule, ScheduleInput, ScheduleMap, Size, SizeBand } from './calc-types.ts';

const EPSILON = 1e-9;
/** BR-FINISH-5: 1,305 working days (five years) is the walk's horizon. */
export const WALK_HORIZON = 1305;

export interface SizeFacts {
  sizeSource: 'tasks' | 'entered' | 'none';
  sizeDays: number | null;
  remainingDays: number | null;
  doneDays: number | null;
  taskSum: number | null;
}

/** BR-FINISH-1, -2 (Y2, Y3): the derived size and the remaining work. `tasks` are the project's own tasks. */
export function deriveSize(project: Pick<CalcProject, 'type' | 'sizeDays' | 'remainingDays'>, tasks: readonly Pick<CalcTask, 'id' | 'effortDays' | 'status' | 'sortOrder'>[]): SizeFacts {
  if (project.type === 'event') return { sizeSource: 'none', sizeDays: null, remainingDays: null, doneDays: null, taskSum: null };
  const ordered = [...tasks].sort(byOrderThenId); // BR-GEN-5: summed in this order
  if (ordered.some((task) => task.effortDays !== null)) {
    let size = 0;
    let remaining = 0;
    for (const task of ordered) {
      size += task.effortDays ?? 0;
      if (task.status !== 'done') remaining += task.effortDays ?? 0;
    }
    return { sizeSource: 'tasks', sizeDays: size, remainingDays: remaining, doneDays: size - remaining, taskSum: size };
  }
  if (project.sizeDays !== null) {
    // BR-FINISH-2: on invalid data (remaining above size) the engine uses the smaller, so doneDays is never negative
    const remaining = Math.min(project.remainingDays ?? project.sizeDays, project.sizeDays);
    return { sizeSource: 'entered', sizeDays: project.sizeDays, remainingDays: remaining, doneDays: project.sizeDays - remaining, taskSum: null };
  }
  return { sizeSource: 'none', sizeDays: null, remainingDays: null, doneDays: null, taskSum: null };
}

/** BR-FINISH-3 (Y4): the first band, in stored order, whose inclusive upper bound holds the days. */
export function sizeBandFor(days: number | null, bands: readonly SizeBand[]): Size | null {
  if (days === null) return null;
  for (const band of bands) if (band.maxDays === null || days <= band.maxDays + EPSILON) return band.size as Size;
  return null;
}

// ---- the rate (BR-FINISH-4; the exported helpers are read by `finish-by.ts` and are not part of the package surface) ---------------------------------------------------------------------------------------

export interface PreparedAssignment { from: number; to: number; allocation: number; person: PreparedPerson | null }
export interface PreparedPerson { rows: { from: number; percent: number | null }[]; idle: boolean }

const NEG = Number.NEGATIVE_INFINITY;
const POS = Number.POSITIVE_INFINITY;

/** BR-CAPACITY-1, -2 on day numbers: the last applicable row wins, a null percent is "not set", an unset availability counts 1. */
export function availability(person: PreparedPerson | null, day: number): number {
  if (person === null) return 1;
  let value: number | null = null;
  for (const row of person.rows) if (row.from <= day) value = row.percent;
  return value === null ? 1 : value / 100;
}

export function preparePerson(person: Pick<CalcPerson, 'capacity' | 'active' | 'kind'>): PreparedPerson {
  const rows = person.capacity.map((row, index) => ({ from: row.from === null || row.from === undefined ? NEG : dayNumber(row.from), percent: row.percent ?? null, index }));
  rows.sort((a, b) => (a.from === b.from ? a.index - b.index : a.from < b.from ? -1 : 1)); // DM-140: `from` ascending, the null row first
  return { rows, idle: countsForNothing(person) }; // OWN-D48, OWN-D122
}

export function prepareAssignments(project: CalcProject, assignments: readonly CalcAssignment[], people: ReadonlyMap<Id, PreparedPerson>): PreparedAssignment[] {
  const out: PreparedAssignment[] = [];
  for (const assignment of [...assignments].sort(byOrderThenId)) {
    if (assignment.allocationPercent === null) continue; // BR-FINISH-4: no allocation contributes nothing
    const prepared = assignment.personId === null ? null : (people.get(assignment.personId) ?? null);
    if (prepared !== null && prepared.idle) continue; // OWN-D48, OWN-D122: an inactive person or a stakeholder delivers no work (a project left with no one else has no allocation)
    const span = calcSpan(project);
    out.push({
      from: span.from === null ? NEG : dayNumber(span.from),
      to: span.to === null ? POS : dayNumber(span.to),
      allocation: assignment.allocationPercent / 100,
      person: assignment.personId === null ? null : (people.get(assignment.personId) ?? null),
    });
  }
  return out;
}

/** BR-FINISH-4: the days of work delivered on one working day, summed in assignment order, unrounded. */
export function rateOnDay(assignments: readonly PreparedAssignment[], day: number): number {
  let rate = 0;
  for (const a of assignments) if (a.from <= day && day <= a.to) rate += a.allocation * availability(a.person, day);
  return rate;
}

/** The rate of `project` on `day` (BR-FINISH-4); 0 on a non-working day. Exposed for the goldens, not part of the package surface. */
export function rateOn(project: CalcProject, assignments: readonly CalcAssignment[], people: readonly Pick<CalcPerson, 'id' | 'capacity' | 'active' | 'kind'>[], day: PlanDate): number {
  const prepared = new Map(people.map((person) => [person.id, preparePerson(person)]));
  const n = dayNumber(day);
  if (!isWorkingDayNumber(n)) return 0;
  return rateOnDay(prepareAssignments(project, assignments, prepared), n);
}

/** OWN-D25: the first working day on or after `n` that no wait covers (a wait's days are skipped exactly as weekends and holidays are). */
export function nextOpen(n: number, pause: WaitIntervals): number {
  let day = nextWorkingNumber(n);
  for (;;) {
    const hit = pause.find((interval) => interval.from <= day && day <= interval.to);
    if (hit === undefined) return day;
    day = nextWorkingNumber(hit.to + 1);
  }
}

type Walk = { kind: 'done'; day: number } | { kind: 'beyond-horizon' } | { kind: 'no-allocation' };

/** BR-FINISH-5: the first working day on which the running sum reaches `remaining`, summed day by day (never in closed form). */
function walk(assignments: readonly PreparedAssignment[], anchor: number, remaining: number, pause: WaitIntervals): Walk {
  // an early stop is allowed when no allocation above 0 reaches any day from the anchor on: the result is identical
  if (!assignments.some((a) => a.allocation > 0 && a.to >= anchor)) return { kind: 'no-allocation' };
  let sum = 0;
  let anyRate = false;
  let day = anchor;
  for (let n = 1; ; n += 1) {
    const rate = rateOnDay(assignments, day);
    sum += rate;
    if (rate > 0) anyRate = true;
    if (sum >= remaining - EPSILON) return { kind: 'done', day };
    if (n === WALK_HORIZON) return anyRate ? { kind: 'beyond-horizon' } : { kind: 'no-allocation' };
    day = nextOpen(day + 1, pause); // a skipped day does not count toward the horizon, as a weekend does not
  }
}

/** BR-FINISH-8: whether the rate is positive on at least one of the 1,305 working days walked from the anchor. */
function anyRateInHorizon(assignments: readonly PreparedAssignment[], anchor: number, pause: WaitIntervals): boolean {
  if (!assignments.some((a) => a.allocation > 0 && a.to >= anchor)) return false;
  let day = anchor;
  for (let n = 1; n <= WALK_HORIZON; n += 1) {
    if (rateOnDay(assignments, day) > 0) return true;
    day = nextOpen(day + 1, pause);
  }
  return false;
}

/** OWN-D87: the first open day from the start date on, whatever today is: where the End date of a project whose work is all done is counted from. */
const plannedAnchor = (startDate: PlanDate, pause: WaitIntervals): number => nextOpen(dayNumber(nextWorkingDay(startDate)), pause);

// ---- milestones, deadlines (BR-FINISH-7, -11) ---------------------------------------------------------------------

function lastMilestone(milestones: readonly CalcMilestone[]): { date: PlanDate; id: Id } | null {
  let best: { date: PlanDate; id: Id } | null = null;
  for (const m of milestones) {
    if (m.kind !== 'milestone') continue;
    const date = m.date; // OWN-D37: a done milestone holds the End date at its date, as an upcoming one does (there is no actual date)
    if (date === null || date === undefined) continue;
    // a tie goes to the larger id (ruling Q21)
    if (best === null || date > best.date || (date === best.date && m.id > best.id)) best = { date, id: m.id };
  }
  return best;
}

function governingDeadline(milestones: readonly CalcMilestone[]): ProjectSchedule['governingDeadline'] {
  let best: CalcMilestone | null = null;
  for (const m of milestones) {
    if (m.kind !== 'deadline' || m.date === null) continue;
    if (best === null || (m.date as string) > (best.date as string) || (m.date === best.date && m.id > best.id)) best = m;
  }
  return best === null ? null : { milestoneId: best.id, date: best.date as string, type: best.deadlineType === 'hard' || best.deadlineType === 'soft' ? best.deadlineType : null };
}

const maxDate = (a: PlanDate, b: PlanDate | null): PlanDate => (b !== null && b > a ? b : a);

// ---- computeSchedules (BR-FINISH-12) ------------------------------------------------------------------------------

function groupBy<T extends { projectId: Id }>(items: readonly T[]): Map<Id, T[]> {
  const map = new Map<Id, T[]>();
  for (const item of items) {
    const list = map.get(item.projectId);
    if (list) list.push(item);
    else map.set(item.projectId, [item]);
  }
  return map;
}

/** BR-FINISH-12: one `ProjectSchedule` per non-deleted proposed, active, paused or closed-complete project (OWN-D22: the plan order holds every proposed, active and paused project, ranked or not). */
export function computeSchedules(snapshot: ScheduleInput, today: PlanDate): ScheduleMap {
  const live = snapshot.projects.filter(isLive);
  const people = new Map(snapshot.people.map((person) => [person.id, preparePerson(person)]));
  const tasks = groupBy(snapshot.tasks);
  const milestones = groupBy(snapshot.milestones);
  const assignments = groupBy(snapshot.assignments);
  const waits = groupBy(snapshot.waits ?? []);
  const byId = new Map(live.map((project) => [project.id, project]));
  const planned = startDateOrder(live).map((id) => byId.get(id) as CalcProject);
    const closed = live.filter((p) => p.lifecycle === 'complete' && p.closure?.date !== undefined && p.closure.date !== null).sort((a, b) => compareText(a.key, b.key));
  const result: ScheduleMap = {};
  for (const project of [...planned, ...closed]) {
    result[project.id] = scheduleOf(project, today, snapshot.settings.sizeBands, tasks.get(project.id) ?? [], milestones.get(project.id) ?? [], assignments.get(project.id) ?? [], people, waits.get(project.id) ?? []);
  }
  return result;
}

/** The last working day on or before `day` (UC-10). Since OWN-D87 only the last resort for a project whose work is done. */
const lastWorkingDayUpTo = (day: PlanDate): PlanDate => fromDayNumber(lastWorkingNumber(dayNumber(day)));

function scheduleOf(project: CalcProject, today: PlanDate, bands: readonly SizeBand[], tasks: readonly CalcTask[], milestones: readonly CalcMilestone[], assignments: readonly CalcAssignment[], people: ReadonlyMap<Id, PreparedPerson>, waits: readonly CalcWait[]): ProjectSchedule {
  const facts = deriveSize(project, tasks);
  const last = lastMilestone(milestones);
  const governing = governingDeadline(milestones);
  const common = {
    lastMilestoneDate: last?.date ?? null, lastMilestoneId: last?.id ?? null, lastWaitEnd: project.type === 'event' ? null : (lastWaitEnd(waits)?.endDate ?? null), waitDays: 0, sizeDays: facts.sizeDays, sizeSource: facts.sizeSource,
    sizeBand: sizeBandFor(facts.sizeDays, bands), remainingDays: facts.remainingDays, doneDays: facts.doneDays, governingDeadline: governing,
  };

  if (project.lifecycle === 'complete') {
    // BR-FINISH-9: closed as complete, never recalculated
    const finish = project.closure?.date as PlanDate;
    const start = project.startDate ?? finish;
    return { ...common, start, finish, finishSource: 'actual', state: 'scheduled', missing: [], driver: null, effortFinish: null, anchor: null, ratePerDay: null, durationWorkingDays: weekdays(start, finish) };
  }
  if (project.type === 'event') {
    const start = project.startDate ?? project.finishDate ?? today;
    const finish = project.finishDate ?? start;
    return { ...common, start, finish, finishSource: 'entered', state: 'scheduled', missing: [], driver: null, effortFinish: null, anchor: null, ratePerDay: null, durationWorkingDays: weekdays(start, finish) };
  }

  // work project: proposed, active or paused, ranked or not (BR-FINISH-9)
  const prepared = prepareAssignments(project, assignments, people);
  const pause = waitIntervals(waits);
  const firstDay = nextWorkingDay(maxDate(project.startDate ?? today, today));
  // OWN-D25: when today (or the start) falls inside a wait, work begins on the first working day after it
  const anchorNumber = nextOpen(dayNumber(firstDay), pause);
  const anchor = fromDayNumber(anchorNumber);
  const ratePerDay = rateOnDay(prepared, anchorNumber);
  const remaining = facts.remainingDays;
  const hasStart = project.startDate !== null;
  const hasSize = facts.sizeSource !== 'none';
  const base = { ...common, anchor, ratePerDay };

  const unscheduled = (missing: ProjectSchedule['missing']): ProjectSchedule => {
    const start = project.startDate ?? today;
    // UC-15 (OWN-D63): a project with no schedule is still in the plan today, so it runs to at least today (Quarters and the Roadmap keep showing it)
    return { ...base, start, finish: maxDate(maxDate(start, common.lastMilestoneDate), today), finishSource: 'calculated', state: 'unscheduled', missing, driver: null, effortFinish: null, durationWorkingDays: null };
  };
  const scheduled = (effortFinish: PlanDate): ProjectSchedule => {
    // OWN-D25: the End date is the latest of the effort finish, the last dated milestone and the end of the last wait (a wait that ends after the work holds it)
    const finish = maxDate(maxDate(effortFinish, common.lastMilestoneDate), common.lastWaitEnd);
    const start = project.startDate as PlanDate;
    // a tie reads 'effort', then 'milestone' (Part 4 decision); 'wait' only when its end is strictly the latest
    const afterWork = maxDate(effortFinish, common.lastMilestoneDate);
    const driver = common.lastWaitEnd !== null && common.lastWaitEnd > afterWork ? 'wait' : common.lastMilestoneDate !== null && common.lastMilestoneDate > effortFinish ? 'milestone' : 'effort';
    const waitDays = waitWorkingDaysIn(pause, dayNumber(firstDay), dayNumber(finish));
    return { ...base, start, finish, finishSource: 'calculated', state: 'scheduled', missing: [], driver, effortFinish, waitDays, durationWorkingDays: weekdays(start, finish) };
  };

  if (hasStart && hasSize && remaining !== null && remaining <= EPSILON) {
    // BR-FINISH-6: no work left; no allocation is needed
    if ((facts.sizeDays as number) > 0) {
      // UC-10 (OWN-D63): the work ended on the latest finish day recorded on its tasks. OWN-D87: with none recorded, on its planned finish: the day the
      // whole size is finished at the project's rate, counted from the start date. Neither reads today, so
      // the End date does not slide. Only when that walk gives no day (no allocation, or past the horizon) is it the last working day up to today.
      let recorded: PlanDate | null = null;
      if (facts.sizeSource === 'tasks') for (const task of tasks) if (task.status === 'done' && task.actualFinish && (recorded === null || task.actualFinish > recorded)) recorded = task.actualFinish;
      if (recorded !== null) return scheduled(maxDate(project.startDate as PlanDate, recorded));
      const planned = walk(prepared, plannedAnchor(project.startDate as PlanDate, pause), facts.sizeDays as number, pause);
      return scheduled(planned.kind === 'done' ? fromDayNumber(planned.day) : maxDate(project.startDate as PlanDate, lastWorkingDayUpTo(today)));
    }
    return scheduled(anchor);
  }
  if (hasStart && hasSize) {
    const outcome = walk(prepared, anchorNumber, remaining as number, pause);
    if (outcome.kind === 'done') return scheduled(fromDayNumber(outcome.day));
    if (outcome.kind === 'no-allocation') return unscheduled(['allocation']);
    return { ...base, start: project.startDate as PlanDate, finish: null, finishSource: 'calculated', state: 'beyond-horizon', missing: [], driver: null, effortFinish: null, durationWorkingDays: null };
  }
  // BR-FINISH-8: start or size is missing; the allocation test needs neither
  const missing: ProjectSchedule['missing'] = [];
  if (!hasStart) missing.push('start');
  if (!hasSize) missing.push('size');
  if (!anyRateInHorizon(prepared, anchorNumber, pause)) missing.push('allocation');
  return unscheduled(missing);
}

/**
 * OWN-D62: the task end date of each milestone of one work project: the working day on which the tasks that lead to it are finished
 * when the project's tasks are worked milestone by milestone, in the order of their numbers (`byMilestoneNumber`,
 * OWN-D85; dated or not), at the project's rate. It is the End date walk (BR-FINISH-5: same anchor, allocation x capacity per day,
 * weekends, holidays and waits skipped) stopped at the cumulative remaining days of the milestones up to and including this one; done tasks
 * count nothing. Tasks that lead to no milestone come after every milestone and move none.
 *
 * A milestone has no entry (null) when it has no task that is not done, when the project is an event, is closed as complete, has no
 * start date or no allocation, or when the day lies beyond the walk's horizon. Deadlines have no entry.
 */
export function milestoneTaskEnds(snapshot: ScheduleInput, today: PlanDate, projectId: Id): Record<Id, PlanDate | null> {
  const { out, work } = milestoneWork(snapshot, projectId);
  return work === null ? out : { ...out, ...forecastEnds(work, forecastAnchor(work, today)) };
}

/** BR-FINISH-5: the first open day from the later of the start and today: the day the End date is counted from. */
const forecastAnchor = (work: MilestoneWork, today: PlanDate): number => nextOpen(dayNumber(nextWorkingDay(maxDate(work.startDate, today))), work.pause);

/** The walk of `milestoneTaskEnds`; an entry only for a milestone that has a task not done and a day within the horizon. */
function forecastEnds(work: MilestoneWork, anchor: number): Record<Id, PlanDate> {
  const ends: Record<Id, PlanDate> = {};
  let cumulative = 0;
  for (const m of work.ordered) {
    const open = work.tasksOf(m.id).filter((t) => t.status !== 'done');
    for (const task of open) cumulative += task.effortDays ?? 0; // BR-GEN-5: summed in task order
    if (open.length === 0) continue;
    const outcome = walk(work.prepared, anchor, cumulative, work.pause);
    if (outcome.kind === 'done') ends[m.id] = fromDayNumber(outcome.day);
  }
  return ends;
}

/** What the milestone walk reads: the milestones in number order, their tasks in task order, the rate and the waits. `work` is null when the project cannot be walked; `out` holds a null for every milestone. */
interface MilestoneWork { startDate: PlanDate; ordered: CalcMilestone[]; tasksOf: (milestoneId: Id) => CalcTask[]; prepared: PreparedAssignment[]; pause: WaitIntervals }
function milestoneWork(snapshot: ScheduleInput, projectId: Id): { out: Record<Id, PlanDate | null>; work: MilestoneWork | null } {
  const out: Record<Id, PlanDate | null> = {};
  const project = snapshot.projects.find((p) => p.id === projectId);
  const milestones = snapshot.milestones.filter((m) => m.projectId === projectId && m.kind === 'milestone');
  for (const m of milestones) out[m.id] = null;
  if (milestones.length === 0 || !project || !isLive(project) || project.type === 'event' || project.lifecycle === 'complete' || project.startDate === null) return { out, work: null };
  const tasks = snapshot.tasks.filter((t) => t.projectId === projectId);
  const people = new Map(snapshot.people.map((person) => [person.id, preparePerson(person)]));
  return {
    out,
    work: {
      startDate: project.startDate,
      ordered: [...milestones].sort(byMilestoneNumber),
      tasksOf: (milestoneId) => tasks.filter((t) => t.milestoneId === milestoneId).sort(byOrderThenId),
      prepared: prepareAssignments(project, snapshot.assignments.filter((a) => a.projectId === projectId), people),
      pause: waitIntervals((snapshot.waits ?? []).filter((w) => w.projectId === projectId)),
    },
  };
}

/**
 * OWN-D95 (replaces the count from the start of OWN-D80): the planned (calculated) date of each milestone of one work project. It is a forecast and moves
 * with the End date: only the work left, counted from the later of the start and today. A date that must hold still is entered (pinned).
 *  - A milestone with a task that is not done: its task end date (`milestoneTaskEnds`).
 *  - One whose tasks are all done: the latest finish day entered on them; with none entered, the day the walk starts from ("now", until it is marked done).
 *  - One with no task: the date the milestone before it in the order shows, its entered date, else its planned date; the first has none.
 *
 * Null for every milestone of an event, a project closed as complete, one with no start date or no allocation; null for a day beyond the walk's horizon.
 * Deadlines have no entry. It never holds the End date: that reads the entered dates only.
 */
export function milestonePlannedDates(snapshot: ScheduleInput, today: PlanDate, projectId: Id): Record<Id, PlanDate | null> {
  const { out, work } = milestoneWork(snapshot, projectId);
  if (work === null) return out;
  const anchor = forecastAnchor(work, today);
  if (!anyRateInHorizon(work.prepared, anchor, work.pause)) return out;
  const ends = forecastEnds(work, anchor);
  let before: PlanDate | null = null; // the date the milestone before this one shows
  for (const m of work.ordered) {
    const own = work.tasksOf(m.id);
    if (own.length === 0) out[m.id] = before;
    else if (own.some((t) => t.status !== 'done')) out[m.id] = ends[m.id] ?? null;
    else out[m.id] = own.reduce<PlanDate | null>((latest, t) => (t.actualFinish && (latest === null || t.actualFinish > latest) ? t.actualFinish : latest), null) ?? fromDayNumber(anchor);
    before = m.date ?? out[m.id] ?? null;
  }
  return out;
}

/** OWN-D80: the date a milestone is read at: the entered one, else (kind milestone only) its planned date, `calculated`. */
export interface ShownDate { date: PlanDate | null; calculated: boolean }

/** OWN-D80: the one reader of `ShownDate` for the rules and the read models. A project is walked once, and only when one of its undated milestones is asked for. */
export function shownDates(snapshot: ScheduleInput, today: PlanDate): (milestone: Pick<CalcMilestone, 'id' | 'projectId' | 'kind' | 'date'>) => ShownDate {
  const planned = new Map<Id, Record<Id, PlanDate | null>>();
  return (m) => {
    if (m.date !== null && m.date !== undefined) return { date: m.date, calculated: false };
    if (m.kind !== 'milestone') return { date: null, calculated: false };
    let dates = planned.get(m.projectId);
    if (dates === undefined) { dates = milestonePlannedDates(snapshot, today, m.projectId); planned.set(m.projectId, dates); }
    const date = dates[m.id] ?? null;
    return { date, calculated: date !== null };
  };
}

/**
 * BR-FINISH-13: every project whose `finish` differs, in the key order of `after`, then the ids only in `before`. OWN-D169: and every project that gets or
 * loses its schedule while the day stays the same (the stand-in finish of an unscheduled project can be that very day); it is listed with two equal days.
 */
export function finishChanges(before: ScheduleMap, after: ScheduleMap): { projectId: Id; before: PlanDate | null; after: PlanDate | null }[] {
  const out: { projectId: Id; before: PlanDate | null; after: PlanDate | null }[] = [];
  for (const id of Object.keys(after)) {
    const was = before[id]?.finish ?? null;
    const now = after[id]?.finish ?? null;
    const [x, y] = [before[id], after[id]];
    const turned = x !== undefined && y !== undefined && (x.state === 'unscheduled') !== (y.state === 'unscheduled');
    if (was !== now || turned) out.push({ projectId: id, before: was, after: now });
  }
  for (const id of Object.keys(before)) {
    if (id in after) continue;
    const was = before[id]?.finish ?? null;
    if (was !== null) out.push({ projectId: id, before: was, after: null });
  }
  return out;
}

// ---- BR-PERIOD-3 --------------------------------------------------------------------------------------------------

/** BR-PERIOD-3: the days every person on the project is on it: the project's span intersected with the project's scheduled days (the load period); null when it never overlaps. */
export function effectivePeriod(
  project: Pick<CalcProject, 'type' | 'startDate' | 'finishDate'>,
  schedule: Pick<ProjectSchedule, 'start' | 'finish' | 'state'>,
): { from: PlanDate; to: PlanDate | null } | null {
  const span = calcSpan(project);
  const lo = span.from !== null && span.from > schedule.start ? span.from : schedule.start;
  // UC-14 (OWN-D63): an unscheduled project has no end to stop at, so its people are assigned from its start with no end, as on a beyond-horizon
  // one (Y12 took its one day only, which hid the people assigned to it). OWN-D97: they are assigned, and it adds no load (`computeLoad`).
  const end = schedule.state === 'scheduled' ? schedule.finish : null;
  const hi = span.to === null ? end : end === null ? span.to : span.to < end ? span.to : end;
  return hi !== null && lo > hi ? null : { from: lo, to: hi };
}

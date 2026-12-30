// BR-DEADLINEFIT as rewritten by OWN-D145 (R3-ASSIST): what would it take for a work project to finish by a given date? Three answers, each enough on its
// own: more people, less scope, an earlier start. Pure and read-only: `today` is an argument and nothing is chosen for the planner. The date is always
// given by the caller; no deadline is read. Every answer is checked before it is given: the project is changed as the planner would change it and its
// End date is calculated again (`computeSchedules`), so a wait, a holiday and a change of capacity count here exactly as they do in the End date.
import { dayNumber, fromDayNumber, monthEnd, monthIndex, monthStart, nextWorkingDay } from './dates.ts';
import type { PlanDate } from './dates.ts';
import { WALK_HORIZON, availability, computeSchedules, deriveSize, nextOpen, prepareAssignments, preparePerson, rateOnDay } from './finish.ts';
import { lastWorkingNumber } from './holidays.ts';
import { OVER_LIMIT, computeLoad, daysPresent } from './load.ts';
import { shiftWorkingDays, workingDayShift } from './redate.ts';
import { ceil1 } from './rounding.ts';
import { waitIntervals, waitSpan } from './waits.ts';
import { compareText, countsForNothing, isLive } from './calc-types.ts';
import type { Id, PlanCalcSnapshot, PlanMilestone, PlanWait, ProjectSchedule } from './calc-types.ts';

/** Why an answer is not possible. `held`: `heldBy` names the milestones and waits. */
export type FinishByReason =
  | 'held' // a dated milestone or a wait holds the End date after the date
  | 'no_work_left' // nothing remains, so neither people nor scope decide the End date
  | 'no_days' // the first day the work left can be worked on is after the date
  | 'no_capacity' // there are days, and the people on the project have no capacity on any of them (or less than the smallest amount of work)
  | 'counts_from_today' // the start has come: the work left is counted from today, whatever the start date
  | 'before_today'; // not even the first working day from today on is early enough
export interface NotPossible { possible: false; reason: FinishByReason }
/** People are full-time people, allocation x capacity, as the project page counts them; allocations are the percentages of everyone on the project added up. */
export interface MorePeople {
  possible: true; peopleNow: number; peopleNeeded: number; allocationNow: number; allocationNeeded: number;
  /** The people now on the project can give this without anyone going above 110 % in a month (a project manager is not measured), each at 100 % of the project at most. */
  withinLimit: boolean; finish: PlanDate;
  /**
   * OWN-D150 (c). `peopleFirstDay`: the people on the first day counted, the figure the project page shows; `peopleNow` is the average over the days up to
   * the date and differs from it when a capacity changes on the way. `overNow`: the people on the project who are over-allocated already (above 110 % in a
   * month of those days, with the plan as it is; never a project manager), by name: they have no room, whatever `withinLimit` says of the others.
   */
  peopleFirstDay: number; overNow: { personId: Id; name: string }[];
}
/** `remainingDays`: the work left that fits; `sizeDays`: the Scope with that much left; `cutDays`: what goes. */
export interface LessScope { possible: true; remainingDays: number; cutDays: number; sizeDays: number; finish: PlanDate }
export interface EarlierStart { possible: true; startDate: PlanDate; finish: PlanDate }
export interface FinishByHold { kind: 'milestone' | 'wait'; id: Id; name: string; date: PlanDate }
export interface FinishBy {
  projectId: Id; projectVersion: number; date: PlanDate;
  /** The calculated End date now; null beyond the horizon. */
  finish: PlanDate | null;
  /** The project already finishes on or before the date: the three answers are null. */
  already: boolean;
  startDate: PlanDate; anchor: PlanDate; remainingDays: number; sizeDays: number; sizeSource: 'tasks' | 'entered';
  /** The dated milestones and the waits that end after the date, latest first. */
  heldBy: FinishByHold[];
  morePeople: MorePeople | NotPossible | null; lessScope: LessScope | NotPossible | null; earlierStart: EarlierStart | NotPossible | null;
}
export type FinishByResult = FinishBy | { unavailable: 'event' | 'closed' | 'no_schedule'; missing: ProjectSchedule['missing'] };

const EPSILON = 1e-9;
const round = (x: number, digits: number): number => Number(x.toFixed(digits));
const ceil2 = (x: number): number => round(Math.ceil(x * 100 - EPSILON) / 100, 2);
const floorTo = (x: number, factor: number): number => Math.floor(x * factor + 1e-7) / factor;
const no = (reason: FinishByReason): NotPossible => ({ possible: false, reason });

/** The one project and what its End date is calculated from (BR-FINISH-12): recalculating this gives the End date the whole plan gives. */
function own(snapshot: PlanCalcSnapshot, projectId: Id): PlanCalcSnapshot {
  const mine = <T extends { projectId: Id }>(items: readonly T[] | undefined): T[] => (items ?? []).filter((item) => item.projectId === projectId);
  const assignments = mine(snapshot.assignments);
  const on = new Set(assignments.map((a) => a.personId));
  return {
    settings: snapshot.settings, events: [], dependencies: [], projects: snapshot.projects.filter((p) => p.id === projectId), people: snapshot.people.filter((p) => on.has(p.id)),
    milestones: mine(snapshot.milestones), tasks: mine(snapshot.tasks), assignments, waits: mine(snapshot.waits),
  };
}

/** `null` for an unknown or soft-deleted project (the service maps it to `not_found`). `date` is a real day (the service checks it). */
export function finishBy(snapshot: PlanCalcSnapshot, today: PlanDate, projectId: Id, date: PlanDate): FinishByResult | null {
  const project = snapshot.projects.find((p) => p.id === projectId);
  if (project === undefined || !isLive(project)) return null;
  if (project.type === 'event') return { unavailable: 'event', missing: [] };
  const plan = own(snapshot, projectId);
  const schedule = computeSchedules(plan, today)[projectId];
  if (schedule === undefined || project.lifecycle === 'complete') return { unavailable: 'closed', missing: [] };
  if (schedule.state === 'unscheduled') return { unavailable: 'no_schedule', missing: [...schedule.missing] };

  const startDate = project.startDate as PlanDate;
  const remaining = schedule.remainingDays as number;
  const size = deriveSize(project, plan.tasks);
  const already = schedule.finish !== null && schedule.finish <= date;
  const holds = holdsAfter(plan, date);
  const result: FinishBy = {
    projectId, projectVersion: project.version ?? 0, date, finish: schedule.finish, already, startDate, anchor: schedule.anchor as PlanDate,
    remainingDays: remaining, sizeDays: size.sizeDays as number, sizeSource: size.sizeSource as 'tasks' | 'entered', heldBy: holds, morePeople: null, lessScope: null, earlierStart: null,
  };
  if (already) return result;

  const finishOf = (changed: PlanCalcSnapshot): PlanDate | null => {
    const finish = computeSchedules(changed, today)[projectId]?.finish ?? null;
    return finish !== null && finish <= date ? finish : null;
  };
  const earlierStart = findStart(plan, today, date, startDate, finishOf) ?? no(holds.length > 0 && holdsStay(plan, today, startDate, date) ? 'held' : remaining <= EPSILON ? 'no_work_left' : startDate <= today || nextWorkingDay(startDate) <= nextWorkingDay(today) ? 'counts_from_today' : 'before_today');
  if (holds.length > 0) return { ...result, morePeople: no('held'), lessScope: no('held'), earlierStart };
  if (remaining <= EPSILON) return { ...result, morePeople: no('no_work_left'), lessScope: no('no_work_left'), earlierStart };

  const days = openDays(plan, schedule.anchor as PlanDate, date);
  if (days.length === 0) return { ...result, morePeople: no('no_days'), lessScope: no('no_days'), earlierStart };
  const people = new Map(plan.people.map((person) => [person.id, preparePerson(person)]));
  const prepared = prepareAssignments(plan.projects[0] as PlanCalcSnapshot['projects'][number], plan.assignments, people);
  let delivered = 0; // what the people now on the project do by the date, summed day by day as the End date is
  for (const day of days) delivered += rateOnDay(prepared, day);

  return { ...result, morePeople: morePeople(), lessScope: lessScope(), earlierStart };

  function morePeople(): MorePeople | NotPossible {
    if (delivered <= EPSILON) return no('no_capacity');
    const average = delivered / days.length;
    const peopleNeeded = ceil2(remaining / days.length);
    const peopleNow = round(average, 2) < peopleNeeded ? round(average, 2) : floorTo(average, 100);
    const allocationNow = round(prepared.reduce((sum, a) => sum + a.allocation * 100, 0), 1);
    const allocationNeeded = ceil1((allocationNow * remaining) / delivered);
    const factor = allocationNeeded / allocationNow;
    const finish = finishOf({ ...plan, assignments: plan.assignments.map((a) => ({ ...a, allocationPercent: a.allocationPercent === null ? null : a.allocationPercent * factor })) });
    if (finish === null) return no('no_capacity');
    const peopleFirstDay = round(rateOnDay(prepared, days[0] as number), 2);
    return { possible: true, peopleNow, peopleNeeded, allocationNow, allocationNeeded, withinLimit: canSupply(snapshot, plan, today, projectId, days, remaining), finish, peopleFirstDay, overNow: overNow(snapshot, plan, today, days) };
  }
  function lessScope(): LessScope | NotPossible {
    const fits = round(floorTo(delivered, 1000), 3);
    if (fits <= 0) return no('no_capacity');
    const sizeDays = round((size.doneDays as number) + fits, 3);
    // the End date reads the work left only, so the trial needs no choice of the tasks to cut
    const finish = finishOf({ ...plan, tasks: [], projects: plan.projects.map((p) => ({ ...p, sizeDays, remainingDays: fits })) });
    return finish === null ? no('no_capacity') : { possible: true, remainingDays: fits, cutDays: round(remaining - fits, 3), sizeDays, finish };
  }
}

/** What holds an End date after `date` (BR-FINISH-7, BR-FINISH-W2): dated milestones, done ones too, and waits that end after it. */
function holdsAfter(plan: PlanCalcSnapshot, date: PlanDate): FinishByHold[] {
  const milestones = plan.milestones.filter((m) => m.kind === 'milestone' && m.date !== null && m.date > date).map((m): FinishByHold => ({ kind: 'milestone', id: m.id, name: m.name, date: m.date as PlanDate }));
  const waits = (plan.waits ?? []).flatMap((w): FinishByHold[] => {
    const span = waitSpan(w.startDate, w.days);
    return span === null || span.endDate <= date ? [] : [{ kind: 'wait', id: w.id ?? '', name: w.name ?? '', date: span.endDate }];
  });
  return [...milestones, ...waits].sort((a, b) => compareText(b.date, a.date) || compareText(a.id, b.id));
}

/** The days work can be done on from the anchor to `date`: working days outside the project's waits, no more than the End date itself counts (BR-FINISH-5). */
function openDays(plan: PlanCalcSnapshot, anchor: PlanDate, date: PlanDate): number[] {
  const pause = waitIntervals(plan.waits ?? []);
  const last = dayNumber(date);
  const out: number[] = [];
  for (let day = dayNumber(anchor); day <= last && out.length < WALK_HORIZON; day = nextOpen(day + 1, pause)) out.push(day);
  return out;
}

// ---- the earlier start -------------------------------------------------------------------------------------------

/** BR-MOVE-2: what a start move carries, as the Start editor saves it: the open dated milestones; every wait goes too. */
const carried = (m: PlanMilestone): boolean => m.kind === 'milestone' && m.status !== 'done' && m.date !== null;
function moved(plan: PlanCalcSnapshot, startDate: PlanDate, shift: number): PlanCalcSnapshot {
  return {
    ...plan,
    projects: plan.projects.map((p) => ({ ...p, startDate })),
    milestones: plan.milestones.map((m) => (carried(m) ? { ...m, date: shiftWorkingDays(m.date as PlanDate, shift) } : m)),
    waits: (plan.waits ?? []).map((w): PlanWait => ({ ...w, startDate: shiftWorkingDays(w.startDate, shift) })),
  };
}
/** Whether something still holds the End date after `date` with the earliest start there is (a start that has come moves nothing). */
function holdsStay(plan: PlanCalcSnapshot, today: PlanDate, startDate: PlanDate, date: PlanDate): boolean {
  const first = nextWorkingDay(today);
  return startDate <= first || holdsAfter(moved(plan, first, workingDayShift(startDate, first)), date).length > 0;
}

/**
 * The latest working day before the start, and not before today, from which the project finishes by `date` with its milestones and waits moved along.
 * Tried day by day from the latest back, not searched by halves: a wait, a holiday or a change of capacity can make an earlier start finish later. Five
 * years of working days are tried at most, the length of the End date's own walk.
 */
function findStart(plan: PlanCalcSnapshot, today: PlanDate, date: PlanDate, startDate: PlanDate, finishOf: (changed: PlanCalcSnapshot) => PlanDate | null): EarlierStart | null {
  const first = dayNumber(nextWorkingDay(today));
  let day = lastWorkingNumber(Math.min(dayNumber(startDate) - 1, dayNumber(date))); // no project finishes before it starts
  if (day < first) return null;
  let trial = moved(plan, fromDayNumber(day), workingDayShift(startDate, fromDayNumber(day)));
  for (let tried = 0; day >= first && tried < WALK_HORIZON; tried += 1) {
    const finish = finishOf(trial);
    if (finish !== null) return { possible: true, startDate: fromDayNumber(day), finish };
    day = lastWorkingNumber(day - 1);
    trial = moved(trial, fromDayNumber(day), -1);
  }
  return null;
}

// ---- can the people now on it supply it? (OWN-D73, OWN-D74) --------------------------------------------------------

/** The most each person can give the project on the days up to the date, added up, against the work left. */
function canSupply(snapshot: PlanCalcSnapshot, plan: PlanCalcSnapshot, today: PlanDate, projectId: Id, days: readonly number[], remaining: number): boolean {
  const monthsOf = days.map((day) => monthIndex(fromDayNumber(day)));
  const elsewhere = loadElsewhere(snapshot, today, projectId, monthsOf[0] as number, monthsOf[monthsOf.length - 1] as number);
  const known = new Set(plan.people.map((person) => person.id));
  let supply = plan.assignments.filter((a) => a.personId === null || !known.has(a.personId)).reduce((sum, a) => sum + ((a.allocationPercent ?? 0) / 100) * days.length, 0); // no person to measure: it stays as it is
  for (const person of plan.people) {
    if (countsForNothing(person)) continue; // OWN-D48, OWN-D122
    const mine = plan.assignments.filter((a) => a.personId === person.id);
    const now = mine.reduce((sum, a) => sum + (a.allocationPercent ?? 0), 0);
    const capacity = preparePerson(person);
    const worked = new Map<number, number>(); // the days of each month the person can work on the project
    let perPerson = 0; // the work of the person at 100 % of the project
    days.forEach((day, i) => {
      const part = availability(capacity, day);
      if (part === 0) return; // not available (OWN-D48)
      perPerson += part;
      worked.set(monthsOf[i] as number, (worked.get(monthsOf[i] as number) ?? 0) + 1);
    });
    let most = 100 * mine.length;
    if (person.kind !== 'project-manager') for (const [month, count] of worked) most = Math.min(most, ((OVER_LIMIT - (elsewhere.get(`${person.id} ${month}`) ?? 0)) * daysPresent({ start: monthStart(month), end: monthEnd(month) }, (day) => availability(capacity, day) !== 0)) / count); // the load's own rule turned round (owner 2026-12-30: its divisor and its limit)
    supply += (Math.max(now, floorTo(most, 10)) / 100) * perPerson; // someone at or above the limit has no room, and keeps what they have
  }
  return supply >= remaining - EPSILON;
}

/** OWN-D150 (c): the people on the project whom the Workload page shows over-allocated in a month of `days`, in the order of the plan's people. */
function overNow(snapshot: PlanCalcSnapshot, plan: PlanCalcSnapshot, today: PlanDate, days: readonly number[]): { personId: Id; name: string }[] {
  const from = monthIndex(fromDayNumber(days[0] as number));
  const to = monthIndex(fromDayNumber(days[days.length - 1] as number));
  const on = new Set(plan.assignments.map((a) => a.personId));
  const schedules = computeSchedules(snapshot, today);
  const over = new Set<Id>();
  for (let first = from; first <= to; first += 36) {
    const load = computeLoad(snapshot, today, { fromMonth: monthStart(first).slice(0, 7), toMonth: monthStart(Math.min(to, first + 35)).slice(0, 7), schedules });
    for (const row of load.rows) if (on.has(row.personId) && row.over.some(Boolean)) over.add(row.personId);
  }
  return plan.people.filter((person) => over.has(person.id)).map((person) => ({ personId: person.id, name: person.name }));
}

/** `<person> <month>` to the allocation the person's other projects claim in it. `computeLoad` shows 36 months at once at most. */
function loadElsewhere(snapshot: PlanCalcSnapshot, today: PlanDate, projectId: Id, from: number, to: number): Map<string, number> {
  const rest = { ...snapshot, projects: snapshot.projects.filter((p) => p.id !== projectId) };
  const schedules = computeSchedules(rest, today);
  const out = new Map<string, number>();
  for (let first = from; first <= to; first += 36) {
    const last = Math.min(to, first + 35);
    const load = computeLoad(rest, today, { fromMonth: monthStart(first).slice(0, 7), toMonth: monthStart(last).slice(0, 7), schedules });
    for (const row of load.rows) load.months.forEach((month, i) => out.set(`${row.personId} ${month.index}`, row.allocated[i] as number));
  }
  return out;
}

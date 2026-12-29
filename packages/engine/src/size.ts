// BR-SIZE-1..3: the size and finish breakdown (`plan.sizing`), read-only: it writes nothing and builds no Operation. Pure: `today` is an
// argument (BR-GEN-1a).
import { dayNumber, fromDayNumber } from './dates.ts';
import type { PlanDate } from './dates.ts';
import { sortCapacity } from './capacity.ts';
import { WALK_HORIZON, computeSchedules, deriveSize } from './finish.ts';
import { calcSpan } from './links.ts';
import { isWorkingDayNumber } from './weekdays.ts';
import { inWait, waitIntervals, waitSpan } from './waits.ts';
import { byOrderThenId, countsForNothing, isLive, isStakeholder } from './calc-types.ts';
import type { Id, PlanCalcSnapshot, ProjectSchedule, SizeBand } from './calc-types.ts';

export interface SizeBreakdownTask { taskId: Id; name: string; effortDays: number | null; done: boolean; counted: boolean }
export interface SizeBreakdownAssignment {
  assignmentId: Id; personId: Id; name: string; allocationPercent: number | null;
  availability: number; availabilitySet: boolean; ratePerDay: number; activeOnAnchor: boolean;
}
/** OWN-D25: one wait of the project as the drawer lists it. */
export interface SizeBreakdownWait { waitId: Id; name: string; startDate: PlanDate; days: number; firstDay: PlanDate; endDate: PlanDate }
export interface SizeBreakdown {
  projectId: Id; projectVersion: number; type: 'work' | 'event'; // OWN-D47
  lifecycle: string; closure: { date: PlanDate; kind: string } | null;
  schedule: ProjectSchedule | null; referenceDay: PlanDate | null; rateChangesOn: PlanDate | null;
  enteredSizeDays: number | null; enteredRemainingDays: number | null; remainingAsOf: PlanDate | null; taskSum: number | null;
  tasks: SizeBreakdownTask[]; assignments: SizeBreakdownAssignment[]; waits: SizeBreakdownWait[]; missing: ('start' | 'size' | 'allocation')[]; bands: SizeBand[];
}

interface Rows { from: number; percent: number | null }
const rowsOf = (capacity: readonly { from?: PlanDate | null; percent?: number | null }[]): Rows[] =>
  sortCapacity(capacity.map((r) => ({ from: r.from ?? null, percent: r.percent ?? null }))).map((r) => ({ from: r.from === null ? Number.NEGATIVE_INFINITY : dayNumber(r.from), percent: r.percent }));
/** BR-CAPACITY-1 as a percentage (80, not 0.8), or null when no row applies or the last applicable row is "not set". */
function percentOn(rows: readonly Rows[], day: number): number | null {
  let value: number | null = null;
  for (const row of rows) if (row.from <= day) value = row.percent;
  return value;
}

/** BR-SIZE-1. `null` only for an unknown or soft-deleted project (the service maps it to `not_found`). */
export function sizeBreakdown(snapshot: PlanCalcSnapshot, today: PlanDate, projectId: Id): SizeBreakdown | null {
  const project = snapshot.projects.find((p) => p.id === projectId);
  if (project === undefined || !isLive(project)) return null;
  const schedule = computeSchedules(snapshot, today)[projectId] ?? null;
  const tasks = snapshot.tasks.filter((t) => t.projectId === projectId).sort(byOrderThenId);
  const facts = deriveSize(project, tasks);
  const referenceDay: PlanDate | null = schedule === null ? null
    : schedule.anchor !== null ? schedule.anchor
      : (() => {
        // an event or a closed project: min(max(start, today), finish) (ruling Q9)
        const lo = schedule.start > today ? schedule.start : today;
        return schedule.finish !== null && schedule.finish < lo ? schedule.finish : lo;
      })();
  const people = new Map(snapshot.people.map((p) => [p.id, { name: p.name, rows: rowsOf(p.capacity), idle: countsForNothing(p), stakeholder: isStakeholder(p) }]));
  const assignments = snapshot.assignments.filter((a) => a.projectId === projectId).sort(byOrderThenId);
  const ownWaits = (snapshot.waits ?? []).filter((w) => w.projectId === projectId);
  const pause = waitIntervals(ownWaits);
  const readDay = dayNumber(referenceDay ?? today); // BR-SIZE: read on today when referenceDay is null

  const rows: SizeBreakdownAssignment[] = assignments.map((a) => {
    const person = a.personId === null ? undefined : people.get(a.personId);
    const set = person === undefined ? null : percentOn(person.rows, readDay);
    const availability = person?.stakeholder === true ? 0 : (set ?? 100); // an unset availability counts 100 % (BR-CAPACITY-2); a stakeholder has none (OWN-D122)
    const span = calcSpan(project);
    const active = referenceDay !== null && person?.idle !== true && !inWait(pause, readDay) && // OWN-D48, OWN-D122: an inactive person or a stakeholder adds nothing
      (span.from === null || span.from <= referenceDay) && (span.to === null || referenceDay <= span.to);
    return {
      assignmentId: a.id ?? '', personId: a.personId ?? '', name: person?.name ?? '', allocationPercent: a.allocationPercent,
      availability, availabilitySet: set !== null,
      ratePerDay: a.allocationPercent !== null && active ? (a.allocationPercent / 100) * (availability / 100) : 0,
      activeOnAnchor: active,
    };
  });

  // BR-SIZE-1: the first later working day, not after the finish, on which the project's rate differs from the reference day's
  let rateChangesOn: PlanDate | null = null;
  if (referenceDay !== null && schedule !== null && schedule.state !== 'unscheduled') {
    const prepared = assignments.filter((a) => a.allocationPercent !== null && !(a.personId !== null && people.get(a.personId)?.idle === true)).map((a) => {
      const span = calcSpan(project);
      return { share: (a.allocationPercent as number) / 100, from: span.from === null ? Number.NEGATIVE_INFINITY : dayNumber(span.from), to: span.to === null ? Number.POSITIVE_INFINITY : dayNumber(span.to), rows: a.personId === null ? [] : (people.get(a.personId)?.rows ?? []) };
    });
    const rateAt = (day: number): number => {
      let sum = 0;
      if (inWait(pause, day)) return 0; // OWN-D25: no work on a wait's days
      for (const p of prepared) if (p.from <= day && day <= p.to) sum += p.share * ((percentOn(p.rows, day) ?? 100) / 100);
      return sum;
    };
    const base = rateAt(dayNumber(referenceDay));
    const start = dayNumber(referenceDay);
    // a beyond-horizon project is scanned as far as the walk went: 1,305 working days from the anchor
    let limit: number;
    if (schedule.finish !== null) limit = dayNumber(schedule.finish);
    else {
      limit = start;
      for (let n = 1, d = start; n < WALK_HORIZON; n += 1) { d += 1; while (!isWorkingDayNumber(d)) d += 1; limit = d; }
    }
    for (let d = start + 1; d <= limit; d += 1) {
      if (!isWorkingDayNumber(d)) continue;
      if (Math.abs(rateAt(d) - base) > 1e-9) { rateChangesOn = fromDayNumber(d); break; }
    }
  }

  return {
    projectId, projectVersion: project.version ?? 0, type: project.type === 'event' ? 'event' : 'work',
    lifecycle: project.lifecycle,
    closure: project.closure?.date !== undefined && project.closure.date !== null ? { date: project.closure.date, kind: project.closure.kind ?? '' } : null,
    schedule, referenceDay, rateChangesOn,
    enteredSizeDays: project.sizeDays, enteredRemainingDays: project.remainingDays, remainingAsOf: project.remainingAsOf ?? null, taskSum: facts.taskSum,
    tasks: tasks.map((t) => ({ taskId: t.id, name: t.name ?? '', effortDays: t.effortDays, done: t.status === 'done', counted: facts.sizeSource === 'tasks' })),
    assignments: rows,
    waits: ownWaits.flatMap((w) => { const span = waitSpan(w.startDate, w.days); return span === null ? [] : [{ waitId: w.id ?? '', name: w.name ?? '', startDate: w.startDate, days: w.days, firstDay: span.firstDay, endDate: span.endDate }]; }).sort((a, b) => (a.firstDay < b.firstDay ? -1 : a.firstDay > b.firstDay ? 1 : a.waitId < b.waitId ? -1 : 1)),
    missing: schedule === null ? [] : [...schedule.missing], bands: snapshot.settings.sizeBands.map((b) => ({ ...b })),
  };
}

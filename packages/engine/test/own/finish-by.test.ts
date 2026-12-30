import { describe, expect, it } from 'vitest';
import { addDays, computeLoad, computeSchedules, finishBy, nextWorkingDay } from '../../src/index.ts';
import { shiftWorkingDays, workingDayShift } from '../../src/internal.ts';
import { lastWorkingNumber } from '../../src/holidays.ts';
import { dayNumber, fromDayNumber } from '../../src/dates.ts';
import type { FinishBy } from '../../src/index.ts';
import type { PlanCalcSnapshot } from '../../src/calc-types.ts';
import { goldenPlan } from '../p05/golden.ts';

// R3-ASSIST (OWN-D145, BR-DEADLINEFIT rewritten): what would it take to finish by a given date? Synthetic data only; the expected values are derived by hand
// beside them. February 2027 has 19 working days: Mon Feb 15 is a holiday (OWN-D99). January has 19 too (Jan 1 and Mon Jan 18).
const SETTINGS = {
  fiscalYearStartMonth: 1, windowMonths: 12, loadBands: [0.75, 0.9, 1.1, 1.3, 1.5], dependencySoonDays: 30, staleDaysDefault: 30, peopleOrder: [], horizonNotes: [],
  sizeBands: [{ size: 'XS', maxDays: 5 }, { size: 'S', maxDays: 15 }, { size: 'M', maxDays: 30 }, { size: 'L', maxDays: 60 }, { size: 'XL', maxDays: null }],
};
type Row = Record<string, unknown>;
const project = (over: Row = {}): Row => ({ id: 'prj_p', key: 'p', title: 'P', type: 'work', lifecycle: 'active', rank: 1, groupId: null, startDate: '2027-02-01', finishDate: null, sizeDays: 10, remainingDays: null, closure: null, version: 3, ...over });
const person = (id: string, capacity: Row[] = [], over: Row = {}): Row => ({ id, name: id, capacity, kind: 'team', ...over });
const asg = (id: string, personId: string, allocationPercent: number | null, projectId = 'prj_p'): Row => ({ id, projectId, personId, allocationPercent, sortOrder: 1 });
const ms = (id: string, date: string | null, over: Row = {}): Row => ({ id, projectId: 'prj_p', kind: 'milestone', number: 1, name: `Name of ${id}`, date, deadlineType: null, status: 'upcoming', ...over });
const wait = (id: string, startDate: string, days: number): Row => ({ id, projectId: 'prj_p', name: `Name of ${id}`, startDate, days });
const task = (id: string, effortDays: number, status = 'not-started'): Row => ({ id, projectId: 'prj_p', effortDays, status, actualFinish: null, sortOrder: 1, milestoneId: null });
const plan = (over: Record<string, unknown> = {}): PlanCalcSnapshot => ({
  settings: SETTINGS, people: [person('per_a')], events: [], projects: [project()], milestones: [], tasks: [], assignments: [asg('asg_a', 'per_a', 50)], dependencies: [], waits: [], ...over,
}) as unknown as PlanCalcSnapshot;
const BEFORE = '2027-01-15'; // the project starts on Feb 1

function answer(snapshot: PlanCalcSnapshot, today: string, date: string, id = 'prj_p'): FinishBy {
  const result = finishBy(snapshot, today, id, date);
  if (result === null || 'unavailable' in result) throw new Error(`no answer: ${JSON.stringify(result)}`);
  return result;
}
const finishOf = (snapshot: PlanCalcSnapshot, today: string, id = 'prj_p'): string | null => computeSchedules(snapshot, today)[id]?.finish ?? null;

/** The plan as each answer would leave it, written as a planner's change is stored. */
const withPeople = (snapshot: PlanCalcSnapshot, id: string, factor: number): PlanCalcSnapshot => ({ ...snapshot, assignments: snapshot.assignments.map((a) => (a.projectId === id && a.allocationPercent !== null ? { ...a, allocationPercent: a.allocationPercent * factor } : a)) });
const withScope = (snapshot: PlanCalcSnapshot, id: string, left: number, done: number): PlanCalcSnapshot => ({ ...snapshot, tasks: snapshot.tasks.filter((t) => t.projectId !== id), projects: snapshot.projects.map((p) => (p.id === id ? { ...p, sizeDays: done + left, remainingDays: left } : p)) });
function withStart(snapshot: PlanCalcSnapshot, id: string, startDate: string): PlanCalcSnapshot {
  const shift = workingDayShift(snapshot.projects.find((p) => p.id === id)?.startDate as string, startDate);
  return {
    ...snapshot, projects: snapshot.projects.map((p) => (p.id === id ? { ...p, startDate } : p)),
    milestones: snapshot.milestones.map((m) => (m.projectId === id && m.kind === 'milestone' && m.status !== 'done' && m.date !== null ? { ...m, date: shiftWorkingDays(m.date, shift) } : m)),
    waits: (snapshot.waits ?? []).map((w) => (w.projectId === id ? { ...w, startDate: shiftWorkingDays(w.startDate, shift) } : w)),
  };
}
const dayBefore = (date: string): string => fromDayNumber(lastWorkingNumber(dayNumber(date) - 1));

describe('finishBy: the worked examples', () => {
  it('owner 2026-12-30 [unit] the room a person has is measured as the load is: on the days they are there, up to 110.05 %', () => {
    // P: Feb 1 to Fri Feb 12 are 10 working days. Avery is away from Sat Feb 13 and holds 60 % on an event of all February: 60 % on each of the 10 days there, so
    // 50 % is left (it was measured over February's 19 days as 31.6 %, which left room for 100 %)
    const snapshot = (sizeDays: number): PlanCalcSnapshot => plan({
      people: [person('per_a', [{ from: null, percent: 100 }, { from: '2027-02-13', percent: 0 }])], projects: [project({ sizeDays }), project({ id: 'prj_e', key: 'e', type: 'event', startDate: '2027-02-01', finishDate: '2027-02-28', sizeDays: null })],
      assignments: [asg('asg_a', 'per_a', 20), asg('asg_e', 'per_a', 60, 'prj_e')],
    });
    expect(answer(snapshot(5), BEFORE, '2027-02-12').morePeople).toMatchObject({ possible: true, withinLimit: true });
    expect(answer(snapshot(5.1), BEFORE, '2027-02-12').morePeople).toMatchObject({ possible: true, withinLimit: false });
    expect(answer(snapshot(7), BEFORE, '2027-02-12').morePeople).toMatchObject({ possible: true, withinLimit: false });
  });

  it('P05-AC-18 [unit] the slipped project of Y21 (d) by 2027-02-26: 0.75 people instead of 0.56, 4.48 of 6 days, no earlier start; before its start by 2027-02-19 all three; held by a dated milestone; no deadline is read', () => {
    const slipped = goldenPlan('y21-d', 'd');
    // Feb 17 to 26 is 8 working days: 6 / 8 = 0.75 people; the people deliver 8 x 0.56 = 4.48; 70 x 6 / 4.48 = 93.75, up to 93.8
    expect(finishBy(slipped.snapshot, slipped.today, 'prj_alpha', '2027-02-26')).toEqual({
      projectId: 'prj_alpha', projectVersion: 0, date: '2027-02-26', finish: '2027-03-03', already: false, startDate: '2027-02-01', anchor: '2027-02-17', remainingDays: 6, sizeDays: 10, sizeSource: 'entered', heldBy: [],
      morePeople: { possible: true, peopleNow: 0.56, peopleNeeded: 0.75, allocationNow: 70, allocationNeeded: 93.8, withinLimit: true, finish: '2027-02-26', peopleFirstDay: 0.56, overNow: [] },
      lessScope: { possible: true, remainingDays: 4.48, cutDays: 1.52, sizeDays: 8.48, finish: '2027-02-26' },
      earlierStart: { possible: false, reason: 'counts_from_today' },
    });
    // a deadline on the project, whatever its date, changes nothing
    for (const name of ['d-deadline-0331', 'd-deadline-0226']) {
      const { snapshot, today } = goldenPlan('y21-d', name);
      expect(finishBy(snapshot, today, 'prj_alpha', '2027-02-26'), name).toEqual(finishBy(slipped.snapshot, slipped.today, 'prj_alpha', '2027-02-26'));
    }

    // before the start: Feb 1 to 19 is 14 working days (Feb 15 is a holiday): 10 / 14 = 0.715 people; 14 x 0.56 = 7.84 days. 10 / 0.56 is 18 days: 4 working days earlier
    const planned = goldenPlan('y21-a', 'a');
    expect(finishBy(planned.snapshot, planned.today, 'prj_alpha', '2027-02-19')).toMatchObject({
      finish: '2027-02-25', already: false,
      morePeople: { possible: true, peopleNow: 0.56, peopleNeeded: 0.72, allocationNeeded: 89.3, finish: '2027-02-19' },
      lessScope: { possible: true, remainingDays: 7.84, cutDays: 2.16, sizeDays: 7.84, finish: '2027-02-19' },
      earlierStart: { possible: true, startDate: '2027-01-26', finish: '2027-02-19' },
    });
    expect(finishBy(planned.snapshot, planned.today, 'prj_alpha', '2027-02-25')).toMatchObject({ already: true, morePeople: null, lessScope: null, earlierStart: null });

    const held = goldenPlan('y21-b', 'b');
    expect(finishBy(held.snapshot, held.today, 'prj_alpha', '2027-02-26')).toMatchObject({
      heldBy: [{ kind: 'milestone', name: 'M1', date: '2027-03-15' }], morePeople: { possible: false, reason: 'held' }, lessScope: { possible: false, reason: 'held' }, earlierStart: { possible: false, reason: 'held' },
    });
  });

  it('OWN-D145-AC-01 [unit] an event, a closed project and one with no schedule are refused with what is missing; an unknown or deleted one is null; the input is not changed', () => {
    expect(finishBy(plan(), BEFORE, 'prj_none', '2027-02-26')).toBeNull();
    expect(finishBy(plan({ projects: [project({ deletedAt: 'x' })] }), BEFORE, 'prj_p', '2027-02-26')).toBeNull();
    expect(finishBy(plan({ projects: [project({ type: 'event', finishDate: '2027-03-01' })] }), BEFORE, 'prj_p', '2027-02-26')).toEqual({ unavailable: 'event', missing: [] });
    for (const lifecycle of ['complete', 'deferred', 'cancelled']) expect(finishBy(plan({ projects: [project({ lifecycle, closure: { date: '2027-01-08', kind: lifecycle } })] }), BEFORE, 'prj_p', '2027-02-26'), lifecycle).toEqual({ unavailable: 'closed', missing: [] });
    expect(finishBy(plan({ projects: [project({ startDate: null, sizeDays: null })], assignments: [] }), BEFORE, 'prj_p', '2027-02-26')).toEqual({ unavailable: 'no_schedule', missing: ['start', 'size', 'allocation'] });
    // the only allocation is a stakeholder's: it counts for nothing (OWN-D122)
    expect(finishBy(plan({ people: [person('per_a', [], { kind: 'stakeholder' })] }), BEFORE, 'prj_p', '2027-02-26')).toEqual({ unavailable: 'no_schedule', missing: ['allocation'] });
    const frozen = plan({ milestones: [ms('mil_1', '2027-02-10')], waits: [wait('wai_1', '2027-02-08', 2)] });
    const copy = structuredClone(frozen);
    finishBy(frozen, BEFORE, 'prj_p', '2027-02-12');
    expect(frozen).toEqual(copy);
    // a paused project is counted as if it resumes today
    expect(answer(plan({ projects: [project({ lifecycle: 'paused' })] }), BEFORE, '2027-02-12')).toMatchObject(answer(plan(), BEFORE, '2027-02-12'));
  });
});

describe('finishBy: waits, milestones and days', () => {
  it('OWN-D145-AC-02 [unit] a wait inside the days is skipped; one that ends after the date holds the End date for people and scope, and goes with an earlier start; one that is over changes nothing', () => {
    // 10 days at 50 % are 20 working days from Feb 1; with Feb 8 to 12 off: Feb 1-5, 16-19, 22-26, Mar 1-5, 8. By Feb 26 the open days are 5 + 4 + 5 = 14
    const inside = answer(plan({ waits: [wait('wai_1', '2027-02-08', 5)] }), BEFORE, '2027-02-26');
    expect(inside).toMatchObject({ finish: '2027-03-08', heldBy: [], morePeople: { peopleNow: 0.5, peopleNeeded: 0.72 }, lessScope: { remainingDays: 7 } });
    // six working days earlier the wait is six days earlier too
    expect(inside.earlierStart).toEqual({ possible: true, startDate: '2027-01-22', finish: '2027-02-26' });
    expect(answer(plan({ waits: [wait('wai_1', '2027-01-04', 5)] }), BEFORE, '2027-02-26')).toMatchObject({ heldBy: [], morePeople: { peopleNeeded: 0.53 }, lessScope: { remainingDays: 9.5 } });

    const after = answer(plan({ projects: [project({ sizeDays: 2 })], waits: [wait('wai_1', '2027-02-22', 5)] }), BEFORE, '2027-02-19');
    expect(after).toMatchObject({ finish: '2027-02-26', heldBy: [{ kind: 'wait', id: 'wai_1', name: 'Name of wai_1', date: '2027-02-26' }], morePeople: { possible: false, reason: 'held' }, lessScope: { possible: false, reason: 'held' } });
    expect(after.earlierStart).toEqual({ possible: true, startDate: '2027-01-25', finish: '2027-02-19' }); // the wait is carried five working days back
    // once the project has started nothing moves the wait
    expect(answer(plan({ projects: [project({ sizeDays: 2 })], waits: [wait('wai_1', '2027-02-22', 5)] }), '2027-02-03', '2027-02-19').earlierStart).toEqual({ possible: false, reason: 'held' });
  });

  it('OWN-D145-AC-03 [unit] every milestone and wait after the date is named, latest first; a done milestone stays when the start moves, an open one goes with it; an undated one and a deadline hold nothing', () => {
    const both = plan({ milestones: [ms('mil_1', '2027-03-10'), ms('mil_2', '2027-03-19', { status: 'done' }), ms('mil_3', null), ms('mil_4', '2027-06-30', { kind: 'deadline' })], waits: [wait('wai_1', '2027-03-15', 2)] });
    const result = answer(both, BEFORE, '2027-02-26');
    expect(result.heldBy.map((hold) => [hold.id, hold.date])).toEqual([['mil_2', '2027-03-19'], ['wai_1', '2027-03-16'], ['mil_1', '2027-03-10']]);
    expect([result.morePeople, result.lessScope, result.earlierStart]).toEqual([{ possible: false, reason: 'held' }, { possible: false, reason: 'held' }, { possible: false, reason: 'held' }]);
    const open = answer(plan({ projects: [project({ sizeDays: 2 })], milestones: [ms('mil_1', '2027-02-24')] }), BEFORE, '2027-02-19');
    expect(open.earlierStart).toEqual({ possible: true, startDate: '2027-01-27', finish: '2027-02-19' }); // Feb 24 to 19 is three working days back
  });

  it('OWN-D145-AC-04 [unit] a date before the work can go on, a date in the past, a weekend and a holiday; no capacity before the date; no work left; no day early enough', () => {
    const early = answer(plan(), BEFORE, '2027-01-29');
    expect([early.morePeople, early.lessScope]).toEqual([{ possible: false, reason: 'no_days' }, { possible: false, reason: 'no_days' }]);
    expect(early.earlierStart).toEqual({ possible: false, reason: 'before_today' }); // 20 working days do not fit between Jan 15 and 29
    expect(answer(plan({ projects: [project({ sizeDays: 2 })] }), BEFORE, '2027-01-29').earlierStart).toEqual({ possible: true, startDate: '2027-01-26', finish: '2027-01-29' });
    expect(answer(plan(), '2027-02-10', '2027-02-05')).toMatchObject({ morePeople: { reason: 'no_days' }, lessScope: { reason: 'no_days' }, earlierStart: { reason: 'counts_from_today' } });
    for (const date of ['2027-02-13', '2027-02-14', '2027-02-15']) expect(answer(plan(), BEFORE, date), date).toMatchObject({ ...answer(plan(), BEFORE, '2027-02-12'), date });
    // the start is the next working day: there is none before it
    expect(answer(plan(), '2027-01-30', '2027-02-12').earlierStart).toEqual({ possible: false, reason: 'counts_from_today' });

    const later = answer(plan({ people: [person('per_a', [{ from: null, percent: 0 }, { from: '2027-03-01', percent: 100 }])] }), BEFORE, '2027-02-26');
    expect(later).toMatchObject({ finish: '2027-03-26', morePeople: { possible: false, reason: 'no_capacity' }, lessScope: { possible: false, reason: 'no_capacity' }, earlierStart: { possible: false, reason: 'before_today' } });

    const done = answer(plan({ projects: [project({ sizeDays: null })], tasks: [{ ...task('tsk_1', 5, 'done'), actualFinish: '2027-02-12' }] }), '2027-02-17', '2027-02-10');
    expect(done).toMatchObject({ finish: '2027-02-12', remainingDays: 0, morePeople: { reason: 'no_work_left' }, lessScope: { reason: 'no_work_left' }, earlierStart: { reason: 'no_work_left' } });
  });

  it('OWN-D145-AC-05 [unit] an End date beyond the horizon is answered; the capacity is read day by day; days of tasks and days done count as the Scope does', () => {
    const far = answer(plan({ projects: [project({ sizeDays: 3000 })] }), BEFORE, '2027-12-31');
    expect(far.finish).toBeNull();
    expect(far).toMatchObject({ already: false, morePeople: { possible: true, peopleNow: 0.5 }, lessScope: { possible: true }, earlierStart: { possible: false, reason: 'before_today' } });
    // 100 % to Feb 12 (10 days), 50 % from Feb 16 on: by Feb 26 9 days at half: 0.5 x (10 + 4.5) = 7.25 of 10 days, on 19 days: 0.38 people now, 0.53 needed
    expect(answer(plan({ people: [person('per_a', [{ from: null, percent: 100 }, { from: '2027-02-15', percent: 50 }])] }), BEFORE, '2027-02-26')).toMatchObject({ morePeople: { peopleNow: 0.38, peopleNeeded: 0.53, allocationNow: 50, allocationNeeded: 69 }, lessScope: { remainingDays: 7.25 } });
    // tasks: 4 done, 8 left; Feb 8 to 19 is 9 days: 4.5 fit, so the Scope would be 8.5
    expect(answer(plan({ projects: [project({ sizeDays: null })], tasks: [task('tsk_1', 4, 'done'), task('tsk_2', 5), task('tsk_3', 3)] }), '2027-02-08', '2027-02-19')).toMatchObject({ sizeSource: 'tasks', sizeDays: 12, remainingDays: 8, lessScope: { remainingDays: 4.5, cutDays: 3.5, sizeDays: 8.5 } });
  });
});

describe('finishBy: whether the people on it can supply it (OWN-D73, OWN-D74)', () => {
  it('OWN-D145-AC-06 [unit] nobody goes above 110 % in a month or 100 % of the project; a project manager has no monthly limit; an inactive person and a stakeholder add nothing; someone above the limit keeps what they have', () => {
    const other = project({ id: 'prj_q', key: 'q', startDate: '2027-02-01', sizeDays: 200 });
    // by Feb 26 (19 days) 10 days need 52.7 %; the person gives the other project x %: 110 - x must be 52.7 or more
    const busy = (percent: number, kind = 'team') => plan({ projects: [project(), other], people: [person('per_a', [], { kind })], assignments: [asg('asg_a', 'per_a', 40), asg('asg_q', 'per_a', percent, 'prj_q')] });
    const within = (snapshot: PlanCalcSnapshot, date = '2027-02-26'): boolean => { const more = answer(snapshot, BEFORE, date).morePeople; return more?.possible === true && more.withinLimit; };
    expect(within(busy(57))).toBe(true);
    expect(within(busy(58))).toBe(false);
    expect(within(busy(90))).toBe(false);
    expect(within(busy(90, 'project-manager'))).toBe(true);
    // 10 days in 9 working days are more than one person: a project manager has 100 % too
    expect(within(plan({ people: [person('per_a', [], { kind: 'project-manager' })] }), '2027-02-11')).toBe(false);
    // the second person could do half: as a team member, not when inactive or a stakeholder
    const two = (over: Row) => plan({ people: [person('per_a'), person('per_b', [], over)], assignments: [asg('asg_a', 'per_a', 50), asg('asg_b', 'per_b', 10)] });
    expect(within(two({}), '2027-02-11')).toBe(true);
    expect(within(two({ active: false }), '2027-02-11')).toBe(false);
    expect(within(two({ kind: 'stakeholder' }), '2027-02-11')).toBe(false);
    expect(within(two({ kind: 'consultant' }), '2027-02-11')).toBe(true);
    // 100 % elsewhere and 40 % here is over already: no room
    expect(within(plan({ projects: [project(), other], people: [person('per_a'), person('per_b')], assignments: [asg('asg_a', 'per_a', 40), asg('asg_q', 'per_a', 100, 'prj_q'), asg('asg_b', 'per_b', 10)] }))).toBe(true);
    expect(within(plan({ projects: [project(), other], people: [person('per_a'), person('per_b', [{ from: null, percent: 10 }])], assignments: [asg('asg_a', 'per_a', 40), asg('asg_q', 'per_a', 100, 'prj_q'), asg('asg_b', 'per_b', 10)] }))).toBe(false);
  });
});

describe('finishBy: what the More people answer says of the people now (OWN-D150 c)', () => {
  const other = project({ id: 'prj_q', key: 'q', startDate: '2027-02-01', sizeDays: 200 });
  const more = (snapshot: PlanCalcSnapshot, date = '2027-02-26') => { const found = answer(snapshot, BEFORE, date).morePeople; if (found?.possible !== true) throw new Error('not possible'); return found; };
  it('OWN-D150-AC-10 [unit] someone above 110 % in a month already is named, whether or not the others can give it; a project manager and someone at 110 % or below are not', () => {
    // 100 % elsewhere and 40 % here: 140 % in February
    const over = (capacityB: Row[]) => plan({ projects: [project(), other], people: [person('per_a', [], { name: 'Avery' }), person('per_b', capacityB, { name: 'Blake' })], assignments: [asg('asg_a', 'per_a', 40), asg('asg_q', 'per_a', 100, 'prj_q'), asg('asg_b', 'per_b', 10)] });
    expect(more(over([]))).toMatchObject({ withinLimit: true, overNow: [{ personId: 'per_a', name: 'Avery' }] });
    expect(more(over([{ from: null, percent: 10 }]))).toMatchObject({ withinLimit: false, overNow: [{ personId: 'per_a', name: 'Avery' }] });
    const busy = (percent: number, kind = 'team') => plan({ projects: [project(), other], people: [person('per_a', [], { kind })], assignments: [asg('asg_a', 'per_a', 40), asg('asg_q', 'per_a', percent, 'prj_q')] });
    expect(more(busy(57)).overNow).toEqual([]); // 97 %
    expect(more(busy(70)).overNow).toEqual([]); // 110 % is not above it (OWN-D74)
    expect(more(busy(71)).overNow).toEqual([{ personId: 'per_a', name: 'per_a' }]);
    expect(more(busy(90, 'project-manager')).overNow).toEqual([]);
    // someone over-allocated on other projects only, who is not on this one, is not named
    expect(more(plan({ projects: [project(), other], people: [person('per_a'), person('per_b')], assignments: [asg('asg_a', 'per_a', 40), asg('asg_q', 'per_b', 150, 'prj_q')] })).overNow).toEqual([]);
  });
  it('OWN-D150-AC-11 [unit] the people of the first day are given beside the average: equal while the capacity stays, different when it changes before the date', () => {
    expect(more(plan())).toMatchObject({ peopleNow: 0.5, peopleFirstDay: 0.5 });
    // 100 % to Feb 12, 50 % from Feb 15 on, at 50 % of the project: 0.5 on Feb 1, 0.38 on average up to Feb 26
    expect(more(plan({ people: [person('per_a', [{ from: null, percent: 100 }, { from: '2027-02-15', percent: 50 }])] }))).toMatchObject({ peopleNow: 0.38, peopleFirstDay: 0.5 });
    // the first day is the figure of the schedule (`ratePerDay`), which the project page shows
    const snapshot = plan({ people: [person('per_a', [{ from: null, percent: 80 }, { from: '2027-02-15', percent: 50 }])] });
    expect(more(snapshot).peopleFirstDay).toBe(Math.round((computeSchedules(snapshot, BEFORE).prj_p?.ratePerDay ?? 0) * 100) / 100);
  });
});

describe('finishBy: properties', () => {
  function generator(start: number): (limit: number) => number {
    let seed = start;
    return (limit) => { seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0; return (seed >>> 8) % limit; };
  }
  function randomPlan(next: (limit: number) => number): PlanCalcSnapshot {
    const people = ['per_a', 'per_b', 'per_c', 'per_d'].map((id, i) => person(id, i === 3 ? [] : [{ from: null, percent: next(101) }, ...(next(2) === 0 ? [{ from: addDays('2027-01-04', next(120)), percent: next(101) }] : [])], { kind: ['team', 'consultant', 'project-manager', 'team'][i], active: next(9) > 0 }));
    const projects = [0, 1, 2].map((i) => { const sizeDays = 3 + next(60); return project({ id: `prj_${i}`, key: `p-${i}`, startDate: addDays('2026-12-01', next(150)), sizeDays, remainingDays: next(2) === 0 ? null : 1 + next(sizeDays) }); });
    return plan({
      people, projects,
      assignments: projects.flatMap((p, i) => people.filter(() => next(5) < 3).map((who, k) => asg(`asg_${i}_${k}`, who.id as string, next(8) === 0 ? null : 5 + next(80), p.id as string))),
      waits: projects.flatMap((p, i) => (next(3) === 0 ? [{ ...wait(`wai_${i}`, addDays('2026-12-15', next(150)), 1 + next(15)), projectId: p.id }] : [])),
      milestones: projects.flatMap((p, i) => (next(3) === 0 ? [{ ...ms(`mil_${i}`, addDays('2027-01-04', next(150)), { status: next(4) === 0 ? 'done' : 'upcoming' }), projectId: p.id }] : [])),
    });
  }

  it('OWN-D145-AC-17 [unit] properties: each answer, applied, ends the project by the date with the End date it names; a little less generous it does not; what is called not possible is not possible; the people it says can supply it do so within 110 %', () => {
    const next = generator(20_270_145);
    const seen = { people: 0, scope: 0, start: 0, within: 0, notWithin: 0, already: 0, noStart: 0, held: 0 };
    for (let round = 0; round < 100; round += 1) {
      const snapshot = randomPlan(next);
      const today = addDays('2026-12-28', next(90));
      for (const p of snapshot.projects) {
        const date = addDays(today, 3 + next(150));
        const result = finishBy(snapshot, today, p.id, date);
        const now = computeSchedules(snapshot, today)[p.id];
        if (result === null || 'unavailable' in result) { expect(now?.state).toBe('unscheduled'); continue; }
        expect(result.finish).toBe(now?.finish ?? null); // the End date of the whole plan
        expect(result.already).toBe(result.finish !== null && result.finish <= date);
        if (result.already) { seen.already += 1; expect([result.morePeople, result.lessScope, result.earlierStart]).toEqual([null, null, null]); continue; }
        const label = `round ${round} ${p.id} ${today} ${date} ${JSON.stringify(result)}`;
        const [more, less, start] = [result.morePeople, result.lessScope, result.earlierStart];
        const done = result.sizeDays - result.remainingDays;
        if (more?.possible) {
          seen.people += 1;
          expect(more.peopleNeeded, label).toBeGreaterThan(more.peopleNow);
          expect(finishOf(withPeople(snapshot, p.id, more.allocationNeeded / more.allocationNow), today, p.id), label).toBe(more.finish);
          expect(more.finish <= date, label).toBe(true);
          const fewer = finishOf(withPeople(snapshot, p.id, (more.allocationNeeded - 0.11) / more.allocationNow), today, p.id);
          expect(fewer === null || fewer > date, label).toBe(true);
          if (more.withinLimit) { seen.within += 1; expect(supplied(snapshot, today, p.id, date), label).toBe(true); } else { seen.notWithin += 1; expect(supplied(snapshot, today, p.id, date), label).toBe(false); }
        }
        if (less?.possible) {
          seen.scope += 1;
          expect(finishOf(withScope(snapshot, p.id, less.remainingDays, done), today, p.id), label).toBe(less.finish);
          expect(less.finish <= date, label).toBe(true);
          expect(less.sizeDays - less.remainingDays, label).toBeCloseTo(done, 3);
          expect(less.cutDays + less.remainingDays, label).toBeCloseTo(result.remainingDays, 3);
          const longer = finishOf(withScope(snapshot, p.id, less.remainingDays + 0.002, done), today, p.id);
          expect(longer === null || longer > date, label).toBe(true);
        }
        if (start?.possible) {
          seen.start += 1;
          expect(finishOf(withStart(snapshot, p.id, start.startDate), today, p.id), label).toBe(start.finish);
          expect(start.finish <= date && start.startDate >= today && start.startDate < result.startDate, label).toBe(true);
          const oneLater = nextWorkingDay(addDays(start.startDate, 1));
          const later = oneLater >= result.startDate ? result.finish : finishOf(withStart(snapshot, p.id, oneLater), today, p.id);
          expect(later === null || later > date, label).toBe(true);
        } else if (start !== null) {
          seen.noStart += 1;
          for (let day = dayBefore(result.startDate); day >= today; day = dayBefore(day)) { const finish = finishOf(withStart(snapshot, p.id, day), today, p.id); expect(finish === null || finish > date, `${label} from ${day}`).toBe(true); }
        }
        if (result.heldBy.length > 0) { seen.held += 1; expect([more, less]).toEqual([{ possible: false, reason: 'held' }, { possible: false, reason: 'held' }]); }
      }
    }
    for (const [name, count] of Object.entries(seen)) expect(count, name).toBeGreaterThan(8);
  });

  /** By trial: give everyone on the project, in turn, as much as the Workload page's figures allow, and see whether it ends by the date. */
  function supplied(snapshot: PlanCalcSnapshot, today: string, id: string, date: string): boolean {
    let trial = snapshot;
    const months = { fromMonth: today.slice(0, 7), toMonth: date.slice(0, 7) };
    // with more work than anyone can do every day up to the date is worked, so each month shows the most the allocation claims in it
    const endless = (s: PlanCalcSnapshot): PlanCalcSnapshot => withScope(s, id, 1200, 0);
    const over = (s: PlanCalcSnapshot, who: string): boolean => {
      const cut = { ...endless(s), milestones: s.milestones.filter((m) => m.projectId !== id) };
      const load = computeLoad(cut, today, months);
      const row = load.rows.find((r) => r.personId === who);
      if (row === undefined) return false;
      // the days after the date are not the project's
      const lastDays = load.contributions.filter((c) => c.key === who && c.projectId === id && c.monthIndex === load.months.at(-1)?.index);
      return row.allocated.some((value, i) => {
        if (i < load.months.length - 1) return snapshot.people.find((p) => p.id === who)?.kind !== 'project-manager' && value > 110 + 1e-6;
        const mine = lastDays.reduce((sum, c) => sum + c.allocated, 0);
        const days = openDaysIn(s, id, today, date, who);
        const all = lastDays.reduce((sum, c) => sum + (c.activeDays ?? 0), 0);
        return snapshot.people.find((p) => p.id === who)?.kind !== 'project-manager' && value - mine + (all === 0 ? 0 : (mine * days) / all) > 110 + 1e-6;
      });
    };
    for (const a of snapshot.assignments.filter((row) => row.projectId === id)) {
      for (let percent = 100; percent > (a.allocationPercent ?? 0); percent = Math.round((percent - 0.1) * 10) / 10) {
        const tried = { ...trial, assignments: trial.assignments.map((row) => (row.id === a.id ? { ...row, allocationPercent: percent } : row)) };
        if (!over(tried, a.personId as string)) { trial = tried; break; }
      }
    }
    const finish = finishOf(trial, today, id);
    return finish !== null && finish <= date;
  }
  /** The days of the date's month, up to the date, on which the person can work on the project. */
  function openDaysIn(snapshot: PlanCalcSnapshot, id: string, today: string, date: string, who: string): number {
    const only = { ...snapshot, milestones: [], waits: (snapshot.waits ?? []).filter((w) => w.projectId === id), projects: snapshot.projects.filter((p) => p.id === id), assignments: snapshot.assignments.filter((a) => a.projectId === id && a.personId === who).map((a) => ({ ...a, allocationPercent: 100 })) };
    let count = 0;
    for (let day = `${date.slice(0, 7)}-01`; day <= date; day = addDays(day, 1)) {
      if (day < today || nextWorkingDay(day) !== day) continue;
      const row = computeSchedules({ ...only, projects: only.projects.map((p) => ({ ...p, sizeDays: 1e-6, remainingDays: null })), tasks: [] }, day)[id];
      if (row?.anchor === day && (row.ratePerDay ?? 0) > 0) count += 1;
    }
    return count;
  }
});

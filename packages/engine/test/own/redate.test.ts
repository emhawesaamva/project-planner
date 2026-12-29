import { describe, expect, it } from 'vitest';
import { computeSchedules } from '../../src/index.ts';
import { milestoneTaskEnds, shiftWorkingDays, workingDayShift } from '../../src/internal.ts';
import type { PlanCalcSnapshot } from '../../src/calc-types.ts';

// OWN-D62 (2026-12-21): a start-date move carries the open milestones and the waits by working days; the task end date of a milestone.
// Synthetic data only; every expected value is derived by hand beside it. Mon 2027-02-01 starts a month of 19 working days (Feb 15 is a holiday, OWN-D99).
const SETTINGS = {
  fiscalYearStartMonth: 1, windowMonths: 12, loadBands: [0.75, 0.9, 1.1, 1.3, 1.5], dependencySoonDays: 30, staleDaysDefault: 30, peopleOrder: ['per_a', 'per_b'], horizonNotes: [],
  sizeBands: [{ size: 'XS', maxDays: 5 }, { size: 'S', maxDays: 15 }, { size: 'M', maxDays: 30 }, { size: 'L', maxDays: 60 }, { size: 'XL', maxDays: null }],
};
const project = (over: Record<string, unknown> = {}) => ({ id: 'prj_p', key: 'p', title: 'P', type: 'work', lifecycle: 'active', rank: 1, groupId: null, startDate: '2027-02-01', finishDate: null, sizeDays: null, remainingDays: null, closure: null, ...over });
const person = (id: string, capacity: { from: string | null; percent: number | null }[] = []) => ({ id, name: id, capacity, kind: 'team' });
const asg = (id: string, personId: string, allocationPercent: number | null) => ({ id, projectId: 'prj_p', personId, allocationPercent, sortOrder: 1 });
const ms = (id: string, number: number, date: string | null, over: Record<string, unknown> = {}) => ({ id, projectId: 'prj_p', kind: 'milestone', number, name: id, date, deadlineType: null, status: 'upcoming', ...over });
const task = (id: string, milestoneId: string | null, effortDays: number | null, sortOrder: number, status = 'not-started') => ({ id, projectId: 'prj_p', effortDays, status, actualFinish: null, sortOrder, milestoneId });
const plan = (over: Partial<PlanCalcSnapshot> = {}): PlanCalcSnapshot => ({
  settings: SETTINGS as never, people: [person('per_a'), person('per_b')], events: [], projects: [project()] as never,
  milestones: [], tasks: [], assignments: [asg('asg_a', 'per_a', 100)], dependencies: [], waits: [], ...over,
}) as PlanCalcSnapshot;
const TODAY = '2027-01-15';

describe('OWN-D62 working-day shift of a start-date move', () => {
  it('OWN-D62-AC-01: counts working days between the two starts, weekend starts read as the Monday after', () => {
    expect(workingDayShift('2027-02-01', '2027-02-03')).toBe(2); // Mon to Wed
    expect(workingDayShift('2027-02-05', '2027-02-08')).toBe(1); // Fri to Mon
    expect(workingDayShift('2027-02-08', '2027-02-05')).toBe(-1);
    expect(workingDayShift('2027-02-01', '2027-02-15')).toBe(10); // two weeks
    expect(workingDayShift('2027-02-06', '2027-02-08')).toBe(0); // Sat reads as Mon Feb 8
    expect(workingDayShift('2027-02-01', '2027-02-01')).toBe(0);
    expect(workingDayShift('bad', '2027-02-01')).toBe(0);
  });
  it('OWN-D62-AC-02: carries a date the same number of working days, later or earlier, never onto a weekend', () => {
    expect(shiftWorkingDays('2027-02-19', 10)).toBe('2027-03-05'); // Fri + 10 working days = Fri two weeks on
    expect(shiftWorkingDays('2027-02-19', 1)).toBe('2027-02-22'); // Fri to Mon
    expect(shiftWorkingDays('2027-02-22', -1)).toBe('2027-02-19'); // Mon back to Fri
    expect(shiftWorkingDays('2027-02-17', -3)).toBe('2027-02-11'); // Wed back over a weekend and the holiday on Mon Feb 15: Tue, Fri, Thu
    expect(shiftWorkingDays('2027-02-20', 0)).toBe('2027-02-22'); // a Saturday date reads as its Monday
    expect(shiftWorkingDays('bad', 3)).toBe('bad');
  });
});

describe('OWN-D62 the task end date of a milestone', () => {
  it('OWN-D62-AC-03: is placed by task size and allocation x capacity, not by raw task days (the owner\'s SharePoint case)', () => {
    // Two people: 10% x 80% + 25% x 60% = 0.08 + 0.15 = 0.23 days of work per working day.
    // M1 has 2.3 days: ceil(2.3 / 0.23) = working day 10 from Mon Feb 1 = Fri Feb 12. M2 adds 1 day (3.3 in all): 3.3 / 0.23 = 14.35, day 15 = Mon Feb 22 (Feb 15 is a holiday).
    const snapshot = plan({
      people: [person('per_a', [{ from: null, percent: 80 }]), person('per_b', [{ from: null, percent: 60 }])],
      assignments: [asg('asg_a', 'per_a', 10), asg('asg_b', 'per_b', 25)],
      milestones: [ms('mil_1', 1, '2027-02-03'), ms('mil_2', 2, '2027-02-04')],
      tasks: [task('tsk_1', 'mil_1', 2.3, 1), task('tsk_2', 'mil_2', 1, 2)],
    });
    expect(milestoneTaskEnds(snapshot, TODAY, 'prj_p')).toEqual({ mil_1: '2027-02-12', mil_2: '2027-02-22' });
  });
  it('OWN-D62-AC-04: the last milestone lands on the plan\'s own effort finish when every task leads to a milestone; done tasks count nothing', () => {
    const snapshot = plan({
      milestones: [ms('mil_1', 1, '2027-02-10'), ms('mil_2', 2, '2027-03-10')],
      tasks: [task('tsk_0', 'mil_1', 4, 1, 'done'), task('tsk_1', 'mil_1', 3, 2), task('tsk_2', 'mil_2', 5, 3)],
    });
    // 100%: M1 has 3 days left = Wed Feb 3; M2 3 + 5 = 8 = Wed Feb 10, which is the effort finish of the whole project
    expect(milestoneTaskEnds(snapshot, TODAY, 'prj_p')).toEqual({ mil_1: '2027-02-03', mil_2: '2027-02-10' });
    expect(computeSchedules(snapshot, TODAY)['prj_p']?.effortFinish).toBe('2027-02-10');
  });
  it('OWN-D62-AC-05: milestones are taken in the order of their numbers (OWN-D85), whatever their dates and the task order', () => {
    const snapshot = plan({
      milestones: [ms('mil_late', 1, '2027-03-01'), ms('mil_early', 2, '2027-02-05'), ms('mil_none', 3, null)],
      tasks: [task('tsk_a', 'mil_late', 2, 1), task('tsk_b', 'mil_early', 1, 2), task('tsk_c', 'mil_none', 1, 3), task('tsk_free', null, 50, 0)],
    });
    // late is number 1 (2 days) Tue Feb 2; early (2 + 1) Wed Feb 3; undated (4) Thu Feb 4; the 50 days with no milestone move none of them
    expect(milestoneTaskEnds(snapshot, TODAY, 'prj_p')).toEqual({ mil_late: '2027-02-02', mil_early: '2027-02-03', mil_none: '2027-02-04' });
  });
  it('OWN-D62-AC-06: weekends and waits are skipped, and the walk starts at today when the start is past', () => {
    const snapshot = plan({
      milestones: [ms('mil_1', 1, '2027-02-01')], tasks: [task('tsk_1', 'mil_1', 7, 1)],
      waits: [{ id: 'wai_1', projectId: 'prj_p', startDate: '2027-02-03', days: 2 }],
    });
    // Mon 1, Tue 2, (wait Wed 3, Thu 4), Fri 5, Mon 8 .. Thu 11 = the 7th day of work
    expect(milestoneTaskEnds(snapshot, TODAY, 'prj_p')).toEqual({ mil_1: '2027-02-11' });
    // today Wed Feb 10 (after the wait): 7 days from Feb 10 = Fri Feb 19 (Mon Feb 15 is a holiday)
    expect(milestoneTaskEnds(snapshot, '2027-02-10', 'prj_p')).toEqual({ mil_1: '2027-02-19' });
  });
  it('OWN-D62-AC-07: no date when there is nothing to place it by', () => {
    const base = { milestones: [ms('mil_1', 1, '2027-02-10'), ms('mil_done', 2, '2027-02-12'), { ...ms('mil_dl', 0, '2027-02-20'), kind: 'deadline', number: null }], tasks: [task('tsk_1', 'mil_1', 3, 1), task('tsk_2', 'mil_done', 3, 2, 'done')] };
    expect(milestoneTaskEnds(plan(base), TODAY, 'prj_p')).toEqual({ mil_1: '2027-02-03', mil_done: null }); // every task of mil_done is done; the deadline has no entry
    expect(milestoneTaskEnds(plan({ ...base, assignments: [] }), TODAY, 'prj_p')).toEqual({ mil_1: null, mil_done: null }); // no people
    expect(milestoneTaskEnds(plan({ ...base, projects: [project({ startDate: null })] as never }), TODAY, 'prj_p')).toEqual({ mil_1: null, mil_done: null }); // no start
    expect(milestoneTaskEnds(plan({ ...base, projects: [project({ type: 'event' })] as never }), TODAY, 'prj_p')).toEqual({ mil_1: null, mil_done: null });
  });
});

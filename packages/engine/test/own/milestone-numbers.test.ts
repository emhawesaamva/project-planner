import { describe, expect, it } from 'vitest';
import { computeSchedules } from '../../src/index.ts';
import { byMilestoneNumber, milestonePlannedDates, milestoneTaskEnds, placeMilestones } from '../../src/internal.ts';
import type { PlanCalcSnapshot } from '../../src/calc-types.ts';

// OWN-D85 (2026-12-22, replaces OWN-D7): the number of a milestone is the stored one and it is the order; it never follows the dates. Synthetic data only;
// every expected date is derived by hand beside it. Mon 2027-02-01 starts a month of 20 working days.
const at = (id: string, number: number | null, wanted: number | null = null) => ({ id, number, wanted });
const abcd = [at('a', 1), at('b', 2), at('c', 3), at('d', 4)];
const want = (id: string, wanted: number) => abcd.map((m) => (m.id === id ? { ...m, wanted } : m));

describe('OWN-D85 where a requested number puts a milestone', () => {
  it('OWN-D85 [unit] a number inserts: the ones between move by one toward where it came from, the rest stay', () => {
    expect(placeMilestones(abcd)).toEqual(['a', 'b', 'c', 'd']);
    expect(placeMilestones(want('d', 2))).toEqual(['a', 'd', 'b', 'c']); // not a swap with b
    expect(placeMilestones(want('a', 3))).toEqual(['b', 'c', 'a', 'd']);
    expect(placeMilestones(want('c', 3))).toEqual(['a', 'b', 'c', 'd']);
    expect(placeMilestones(want('a', 4))).toEqual(['b', 'c', 'd', 'a']);
  });
  it('OWN-D85 [unit] an added one goes to the end, or in at its number; a removed one closes the gap; a number past the end is the end', () => {
    expect(placeMilestones([...abcd, at('y', null), at('x', null)])).toEqual(['a', 'b', 'c', 'd', 'y', 'x']); // in the order given
    expect(placeMilestones([...abcd, at('x', null, 1)])).toEqual(['x', 'a', 'b', 'c', 'd']);
    expect(placeMilestones(abcd.filter((m) => m.id !== 'b'))).toEqual(['a', 'c', 'd']);
    expect(placeMilestones([...abcd, at('x', null, 9)])).toEqual(['a', 'b', 'c', 'd', 'x']);
    expect(placeMilestones([])).toEqual([]);
  });
  it('OWN-D85 [unit] several numbers in one change set all end where they were asked to, whatever the order of the operations', () => {
    const reversed = [at('a', 1, 4), at('b', 2, 3), at('c', 3, 2), at('d', 4, 1)];
    expect(placeMilestones(reversed)).toEqual(['d', 'c', 'b', 'a']);
    expect(placeMilestones([...reversed].reverse())).toEqual(['d', 'c', 'b', 'a']);
    expect(placeMilestones([at('a', 1, 3), at('b', 2), at('c', 3), at('d', 4, 1)])).toEqual(['d', 'b', 'a', 'c']);
  });
  it('OWN-D85 [unit] the order is the number, then the id where numbers are missing or repeated', () => {
    expect([{ id: 'x', number: null }, { id: 'b', number: 2 }, { id: 'a', number: 2 }, { id: 'c', number: 1 }].sort(byMilestoneNumber).map((m) => m.id)).toEqual(['c', 'a', 'b', 'x']);
  });
});

const SETTINGS = {
  fiscalYearStartMonth: 1, windowMonths: 12, loadBands: [0.75, 0.9, 1.1, 1.3, 1.5], dependencySoonDays: 30, staleDaysDefault: 30, peopleOrder: [], horizonNotes: [],
  sizeBands: [{ size: 'XS', maxDays: 5 }, { size: 'S', maxDays: 15 }, { size: 'M', maxDays: 30 }, { size: 'L', maxDays: 60 }, { size: 'XL', maxDays: null }],
};
const ms = (id: string, number: number, date: string | null) => ({ id, projectId: 'prj_p', kind: 'milestone', number, name: id, date, deadlineType: null, status: 'upcoming' });
const task = (id: string, milestoneId: string | null, effortDays: number) => ({ id, projectId: 'prj_p', effortDays, status: 'not-started', actualFinish: null, sortOrder: 1, milestoneId });
const plan = (milestones: unknown[], tasks: unknown[]): PlanCalcSnapshot => ({
  settings: SETTINGS, people: [{ id: 'per_a', name: 'A', capacity: [], kind: 'team' }], events: [], dependencies: [], waits: [], milestones, tasks,
  projects: [{ id: 'prj_p', key: 'p', title: 'P', type: 'work', lifecycle: 'active', rank: 1, groupId: null, startDate: '2027-02-01', finishDate: null, sizeDays: null, remainingDays: null, closure: null }],
  assignments: [{ id: 'asg_a', projectId: 'prj_p', personId: 'per_a', allocationPercent: 100, sortOrder: 1 }],
}) as unknown as PlanCalcSnapshot;
const TODAY = '2027-01-15'; // before the start: both are counted from the start

describe('OWN-D85 the walks take the milestones in number order', () => {
  const tasks = [task('t1', 'one', 3), task('t2', 'two', 5), task('t3', 'three', 2)];
  it('OWN-D85 [unit] an undated milestone between two dated ones is worked between them, and dates that contradict the order do not change it', () => {
    // one 3 days = Wed Feb 3; two 3 + 5 = Wed Feb 10; three 10 = Fri Feb 12
    const expected = { one: '2027-02-03', two: '2027-02-10', three: '2027-02-12' };
    for (const dates of [['2027-02-03', null, '2027-02-12'], ['2027-06-01', '2027-05-01', '2027-04-01'], [null, null, null]] as const) {
      const snapshot = plan([ms('three', 3, dates[2]), ms('one', 1, dates[0]), ms('two', 2, dates[1])], tasks);
      expect(milestonePlannedDates(snapshot, TODAY, 'prj_p')).toEqual(expected);
      expect(milestoneTaskEnds(snapshot, TODAY, 'prj_p')).toEqual(expected);
    }
  });
  it('OWN-D85 [unit] a milestone with no tasks in the middle takes the date of the one before it in number order', () => {
    const own = [task('t1', 'one', 3), task('t3', 'three', 2)];
    expect(milestonePlannedDates(plan([ms('one', 1, null), ms('gate', 2, null), ms('three', 3, null)], own), TODAY, 'prj_p')).toEqual({ one: '2027-02-03', gate: '2027-02-03', three: '2027-02-05' });
    expect(milestonePlannedDates(plan([ms('one', 1, null), ms('gate', 3, null), ms('three', 2, null)], own), TODAY, 'prj_p')).toEqual({ one: '2027-02-03', gate: '2027-02-05', three: '2027-02-05' });
    expect(milestonePlannedDates(plan([ms('one', 1, '2027-03-01'), ms('gate', 2, null), ms('three', 3, '2027-02-02')], own), TODAY, 'prj_p').gate).toBe('2027-03-01'); // the one before it is dated Mar 1
  });
  it('OWN-D85 [unit] another number moves the planned dates of the ones between, and never the End date', () => {
    const before = plan([ms('one', 1, null), ms('two', 2, null), ms('three', 3, '2027-02-19')], tasks);
    const after = plan([ms('one', 2, null), ms('two', 3, null), ms('three', 1, '2027-02-19')], tasks);
    expect(milestonePlannedDates(after, TODAY, 'prj_p')).toEqual({ three: '2027-02-02', one: '2027-02-05', two: '2027-02-12' }); // 2, 5 and 10 days
    for (const today of [TODAY, '2027-02-09', '2027-04-01']) expect(computeSchedules(after, today)).toEqual(computeSchedules(before, today));
    expect(computeSchedules(after, TODAY).prj_p).toMatchObject({ finish: '2027-02-19', driver: 'milestone', lastMilestoneId: 'three' });
  });
});

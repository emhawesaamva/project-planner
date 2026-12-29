// OWN-D163: a change can end the work later while a milestone or a wait holds the End date. `finishChanges` then says nothing; `workEndChanges` lists the project when
// little is left before the End date would move. Synthetic data; every expected day is counted by hand (Jan 18 and Feb 15, 2027 are holidays, OWN-D99).
import { describe, expect, it } from 'vitest';
import { computeSchedules, finishChanges } from '../../src/index.ts';
import { WORK_END_MARGIN_DAYS, workEndChanges } from '../../src/internal.ts';
import type { PlanCalcSnapshot } from '../../src/calc-types.ts';

const TODAY = '2026-12-21';
const SETTINGS = {
  fiscalYearStartMonth: 1, windowMonths: 12, loadBands: [0.75, 0.9, 1.1, 1.3, 1.5], dependencySoonDays: 30, staleDaysDefault: 30, peopleOrder: [], horizonNotes: [],
  sizeBands: [{ size: 'S', maxDays: 15 }, { size: 'XL', maxDays: null }],
};
interface Case { percent?: number | null; held?: string; wait?: [string, number]; remaining?: number; lifecycle?: string; startDate?: string | null }
// Mon 2027-01-04, 10 days of work: at 100% they end Fri 01-15; at 30% they take 34 working days and end Mon 02-22
const plan = ({ percent = 100, held, wait, remaining = 10, lifecycle = 'active', startDate = '2027-01-04' }: Case): PlanCalcSnapshot => ({
  settings: SETTINGS, events: [], tasks: [], dependencies: [],
  people: [{ id: 'per_a', name: 'Avery', capacity: [], kind: 'team' }],
  projects: [{ id: 'prj_p', key: 'p', title: 'P', type: 'work', lifecycle, rank: 1, groupId: null, startDate, finishDate: null, sizeDays: 10, remainingDays: remaining, closure: null }],
  milestones: held === undefined ? [] : [{ id: 'mil_1', projectId: 'prj_p', kind: 'milestone', number: 1, name: 'Go-live', date: held, deadlineType: null, status: 'upcoming' }],
  assignments: percent === null ? [] : [{ id: 'asg_a', projectId: 'prj_p', personId: 'per_a', allocationPercent: percent, sortOrder: 1 }],
  waits: wait === undefined ? [] : [{ id: 'wai_1', projectId: 'prj_p', name: 'Vendor', startDate: wait[0], days: wait[1] }],
}) as unknown as PlanCalcSnapshot;
const both = (before: Case, after: Case) => {
  const [was, now] = [plan(before), plan(after)];
  const [a, b] = [computeSchedules(was, TODAY), computeSchedules(now, TODAY)];
  return { ends: finishChanges(a, b), work: workEndChanges(a, b, now.waits ?? []) };
};
const row = (over: Record<string, unknown>) => ({ projectId: 'prj_p', before: '2027-01-15', after: '2027-02-22', endDate: '2027-02-26', workingDaysLeft: 4, ...over });

describe('OWN-D163 the work ends later and the End date does not say so', () => {
  it('OWN-D163-AC-01 [unit] 100% cut to 30% under a later milestone: no End date moves, and the end of the work is listed with the working days left', () => {
    const { ends, work } = both({ held: '2027-02-26' }, { percent: 30, held: '2027-02-26' });
    expect(ends).toEqual([]);
    expect(work).toEqual([row({})]);
  });
  it('OWN-D163-AC-02 [unit] the margin: nothing left and five working days are listed, six are not', () => {
    const left = (held: string) => both({ held }, { percent: 30, held }).work.map((change) => change.workingDaysLeft);
    expect(WORK_END_MARGIN_DAYS).toBe(5);
    expect(left('2027-02-22')).toEqual([0]); // the work reaches the milestone: the driver is the work again, the End date is the same
    expect(left('2027-03-01')).toEqual([5]);
    expect(left('2027-03-02')).toEqual([]);
  });
  it('OWN-D163-AC-03 [unit] a wait that holds the End date: its own days are not days left, as no work is done on them', () => {
    // 33 of the 34 working days up to Fri 02-19 deliver 9.9 days, so at 30% the work ends Mon 02-22; the wait runs Thu 02-25 to Wed 03-10
    const wait: [string, number] = ['2027-02-25', 10];
    const { ends, work } = both({ wait }, { percent: 30, wait });
    expect(ends).toEqual([]);
    expect(work).toEqual([row({ endDate: '2027-03-10', workingDaysLeft: 2 })]); // Tue 02-23 and Wed 02-24; one day more and the work goes on after the wait
  });
  it('OWN-D163-AC-04 [unit] not listed: an end that stays or comes earlier, an End date that moves, work that is all done, a closed project', () => {
    const held = '2027-02-26';
    expect(both({ held }, { held }).work).toEqual([]);
    expect(both({ percent: 30, held }, { held }).work).toEqual([]);
    const moved = both({}, { percent: 30 });
    expect(moved.ends).toHaveLength(1);
    expect(moved.work).toEqual([]);
    expect(both({ held: '2027-01-20' }, { percent: 30, held: '2027-01-20', remaining: 0 }).work).toEqual([]);
    expect(both({ held }, { percent: 30, held, lifecycle: 'deferred' }).work).toEqual([]);
  });
  it('OWN-D163-AC-05 [unit] work that loses its end (nobody left on it, no start) while a milestone keeps the End date is always listed, with no end and no days left', () => {
    const held = '2027-06-30';
    for (const after of [{ percent: null }, { startDate: null }]) {
      const { ends, work } = both({ held }, { held, ...after });
      expect(ends).toEqual([{ projectId: 'prj_p', before: held, after: held }]); // OWN-D169: it loses its schedule, and the day is the one that now stands in
      expect(work).toEqual([row({ after: null, endDate: held, workingDaysLeft: null })]);
    }
    const gained = both({ held, percent: null }, { held });
    expect(gained.ends).toEqual([{ projectId: 'prj_p', before: held, after: held }]); // OWN-D169
    expect(gained.work).toEqual([]);
    expect(both({ held, percent: null }, { held, percent: null, remaining: 5 }).ends).toEqual([]); // no schedule on either side
  });
});

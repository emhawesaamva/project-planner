// OWN-D87: a project whose work is all done and that has no finish day recorded ends on its planned finish: the day the whole size is finished at
// the project's rate, counted from the start date. It does not move with today. The planned milestone dates do (OWN-D95).
// Synthetic data; every expected value is derived by hand beside it. Mon 2027-02-01 starts a month of 19 working days (Feb 15 is a holiday, OWN-D99).
import { describe, expect, it } from 'vitest';
import { computeSchedules } from '../../src/index.ts';
import { milestonePlannedDates } from '../../src/internal.ts';
import type { PlanCalcSnapshot } from '../../src/calc-types.ts';

const SETTINGS = {
  fiscalYearStartMonth: 1, windowMonths: 12, loadBands: [0.75, 0.9, 1.1, 1.3, 1.5], dependencySoonDays: 30, staleDaysDefault: 30, peopleOrder: [], horizonNotes: [],
  sizeBands: [{ size: 'XS', maxDays: 5 }, { size: 'S', maxDays: 15 }, { size: 'M', maxDays: 30 }, { size: 'L', maxDays: 60 }, { size: 'XL', maxDays: null }],
};
const project = (over: Record<string, unknown> = {}) => ({ id: 'prj_p', key: 'p', title: 'P', type: 'work', lifecycle: 'active', rank: 1, groupId: null, startDate: '2027-02-01', finishDate: null, sizeDays: null, remainingDays: null, closure: null, ...over });
const person = (over: Record<string, unknown> = {}) => ({ id: 'per_a', name: 'Avery', capacity: [], kind: 'team', ...over });
const asg = (allocationPercent: number | null) => ({ id: 'asg_a', projectId: 'prj_p', personId: 'per_a', allocationPercent, sortOrder: 1 });
const ms = (id: string, number: number, date: string | null = null) => ({ id, projectId: 'prj_p', kind: 'milestone', number, name: id, date, deadlineType: null, status: 'upcoming' });
const task = (id: string, effortDays: number | null, actualFinish: string | null = null, milestoneId: string | null = null, status = 'done') => ({ id, projectId: 'prj_p', effortDays, status, actualFinish, sortOrder: 1, milestoneId });
const wait = (startDate: string, days: number) => ({ id: 'wai_1', projectId: 'prj_p', name: 'Vendor', startDate, days });
const plan = (over: Record<string, unknown> = {}): PlanCalcSnapshot => ({
  settings: SETTINGS, people: [person()], events: [], projects: [project()], milestones: [], tasks: [task('t1', 3), task('t2', 5)], assignments: [asg(100)], dependencies: [], waits: [], ...over,
}) as unknown as PlanCalcSnapshot;
const at = (snapshot: PlanCalcSnapshot, today: string) => computeSchedules(snapshot, today)['prj_p'];
const EARLY = '2027-02-04'; // before the planned finish of the standard plan
const LATE = '2027-03-17'; // weeks after it

describe('OWN-D87 the End date of a project whose work is done', () => {
  it('OWN-D87 [unit] no finish day recorded: the planned finish from the start, the same on every day it is read', () => {
    for (const today of ['2027-01-15', EARLY, LATE, '2027-03-20']) { // 3 + 5 = 8 days at 100% from Mon Feb 1 = Wed Feb 10
      expect(at(plan(), today), today).toMatchObject({ state: 'scheduled', driver: 'effort', effortFinish: '2027-02-10', finish: '2027-02-10', durationWorkingDays: 8, remainingDays: 0 });
      expect(at(plan({ assignments: [asg(50)] }), today)?.finish, today).toBe('2027-02-23'); // 16 working days
    }
    expect(at(plan(), LATE)).toMatchObject({ anchor: LATE, ratePerDay: 1 }); // the anchor and the rate stay those of today
  });
  it('OWN-D87 [unit] the latest recorded finish day wins, before or after the planned finish, and one is enough', () => {
    for (const day of ['2027-02-05', '2027-02-24']) for (const today of ['2027-02-24', LATE]) {
      expect(at(plan({ tasks: [task('t1', 3), task('t2', 5, day)] }), today)?.finish).toBe(day);
      expect(at(plan({ tasks: [task('t1', 3, '2027-02-03'), task('t2', 5, day)] }), today)?.finish).toBe(day);
    }
    expect(at(plan({ tasks: [task('t1', 8, '2027-01-20')] }), LATE)?.finish).toBe('2027-02-01'); // never before the start
  });
  it('OWN-D87 [unit] when the walk gives no day (no one allocated, an inactive person, past five years) it is the last working day up to today, as before', () => {
    for (const over of [{ assignments: [] }, { assignments: [asg(null)] }, { people: [person({ active: false })] }, { tasks: [task('t1', 2000)] }]) {
      expect(at(plan(over), LATE), JSON.stringify(over)).toMatchObject({ state: 'scheduled', finish: LATE });
      expect(at(plan(over), '2027-03-20')?.finish).toBe('2027-03-19'); // Sat reads as Fri
      expect(at(plan(over), '2027-01-15')?.finish).toBe('2027-02-01'); // before the start: the start
    }
  });
  it('OWN-D87 [unit] weekends and waits are skipped; a later milestone or wait still holds the End date', () => {
    // a wait Wed Feb 3 to Fri Feb 5: Feb 1-2 give 2 days, 6 more from Mon Feb 8 = Tue Feb 16 (Mon Feb 15 is a holiday)
    const waited = plan({ waits: [wait('2027-02-03', 3)] });
    for (const today of [EARLY, LATE]) expect(at(waited, today)).toMatchObject({ effortFinish: '2027-02-16', finish: '2027-02-16', driver: 'effort', lastWaitEnd: '2027-02-05' });
    expect(at(plan({ projects: [project({ startDate: '2027-01-30' })] }), LATE)?.finish).toBe('2027-02-10'); // a start on Sat counts from Mon Feb 1
    expect(at(plan({ milestones: [ms('m1', 1, '2027-02-26')] }), LATE)).toMatchObject({ effortFinish: '2027-02-10', finish: '2027-02-26', driver: 'milestone' });
    expect(at(plan({ waits: [wait('2027-02-15', 5)] }), LATE)).toMatchObject({ effortFinish: '2027-02-10', finish: '2027-02-22', driver: 'wait' });
  });
  it('OWN-D87 [unit] an entered size with 0 days remaining is walked from the start too; a size of 0 is as before', () => {
    const entered = plan({ projects: [project({ sizeDays: 10, remainingDays: 0 })], tasks: [] });
    for (const today of [EARLY, LATE]) expect(at(entered, today)).toMatchObject({ sizeSource: 'entered', finish: '2027-02-12' }); // 10 working days
    expect(at(plan({ tasks: [task('t1', 0)] }), LATE)?.finish).toBe(LATE); // the anchor
  });
  it('OWN-D95 [unit] it equals the planned date of the last milestone only while work is left: with all of it done the End date stays and the planned dates read "now"', () => {
    const milestones = [ms('m1', 1), ms('m2', 2)];
    const done = plan({ milestones, tasks: [task('t1', 3, null, 'm1'), task('t2', 5, null, 'm2')] });
    for (const today of [LATE, '2027-03-20']) expect(at(done, today)?.effortFinish).toBe('2027-02-10'); // OWN-D87
    expect(milestonePlannedDates(done, LATE, 'prj_p')).toEqual({ m1: LATE, m2: LATE });
    expect(milestonePlannedDates(done, '2027-03-20', 'prj_p')).toEqual({ m1: '2027-03-22', m2: '2027-03-22' }); // Sat reads as Mon
    const recorded = plan({ milestones, tasks: [task('t1', 3, '2027-02-03', 'm1'), task('t2', 5, '2027-02-24', 'm2')] });
    expect([at(recorded, LATE)?.effortFinish, milestonePlannedDates(recorded, LATE, 'prj_p')['m2']]).toEqual(['2027-02-24', '2027-02-24']); // with finish days entered they agree
    const open = plan({ milestones, tasks: [task('t1', 3, null, 'm1'), task('t2', 5, null, 'm2', 'not-started')] });
    expect([at(open, LATE)?.effortFinish, milestonePlannedDates(open, LATE, 'prj_p')['m2']]).toEqual(['2027-03-23', '2027-03-23']); // 5 days from Wed Mar 17
  });
});

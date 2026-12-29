// The further BR-ORACLE-12 cases that have stated values or a stated property (Part 4 section 22), on the y21-a input.
import { describe, expect, it } from 'vitest';
import { addWorkingDays, computeSchedules } from '../../src/index.ts';
import { rateOn } from '../../src/finish.ts';
import type { CalcSnapshot } from '../../src/calc-types.ts';
import { goldenCases } from './golden.ts';

const alpha = (): { snapshot: CalcSnapshot; today: string } => {
  const entry = goldenCases('y21-a')['a'];
  if (!entry) throw new Error('missing golden');
  return { snapshot: structuredClone(entry.snapshot), today: entry.today };
};
const run = (snapshot: CalcSnapshot, today: string, id = 'prj_alpha') => {
  const schedule = computeSchedules(snapshot, today)[id];
  if (!schedule) throw new Error(`no schedule ${id}`);
  return schedule;
};

describe('BR-ORACLE-12 further fixtures', () => {
  it('GT-FINISH-2 y21-avail: Avery 50 % from 2027-02-15 changes the rate inside the walk; finish 2027-03-02, duration 21, rate on the anchor 0.56', () => {
    const { snapshot, today } = alpha();
    const avery = snapshot.people[0];
    if (!avery) throw new Error('no person');
    snapshot.people = [{ ...avery, capacity: [{ from: null, percent: 80 }, { from: '2027-02-15', percent: 50 }] }, ...snapshot.people.slice(1)];
    const schedule = run(snapshot, today);
    // 10 working days at 0.56 = 5.60, then 0.25 + 0.16 = 0.41 a day; 11 more days give 4.51 >= 4.40 (Mon 2027-02-15 is a holiday: the 11th is Tue 2027-03-02)
    expect(schedule).toMatchObject({ effortFinish: '2027-03-02', finish: '2027-03-02', durationWorkingDays: 21 });
    expect(schedule.ratePerDay).toBeCloseTo(0.56, 9);
    // a later null availability row after a number: from that day the person counts at 100 % (BR-CAPACITY-2); allocation is untouched
    snapshot.people = [{ ...avery, capacity: [{ from: null, percent: 80 }, { from: '2027-02-15', percent: null }] }, ...snapshot.people.slice(1)];
    // 10 days at 0.56, then 0.5 + 0.16 = 0.66: 4.40 left needs 7 days (4.62) -> the 17th working day, Wed 2027-02-24
    expect(run(snapshot, today)).toMatchObject({ effortFinish: '2027-02-24', durationWorkingDays: 17 });
  });

  it('GT-FINISH-3 beyond the horizon: 14 days at 1 % for 1,305 working days is 13.05, so there is no finish, with or without a deadline', () => {
    const { snapshot, today } = alpha();
    snapshot.projects = [{ ...(snapshot.projects[0] as CalcSnapshot['projects'][number]), sizeDays: 14 }];
    snapshot.people = [{ id: 'per_avery', name: 'Avery', capacity: [{ from: null, percent: 100 }] }];
    snapshot.assignments = [{ id: 'asg_1', projectId: 'prj_alpha', personId: 'per_avery', allocationPercent: 1, sortOrder: 1 }];
    expect(run(snapshot, today)).toMatchObject({ state: 'beyond-horizon', finish: null, effortFinish: null, driver: null, durationWorkingDays: null, missing: [] });
    snapshot.milestones = [{ id: 'mil_d', projectId: 'prj_alpha', kind: 'deadline', number: null, name: 'D', date: '2032-12-31', deadlineType: 'hard', status: 'upcoming' }];
    expect(run(snapshot, today)).toMatchObject({ state: 'beyond-horizon', finish: null, governingDeadline: { date: '2032-12-31', type: 'hard' } });
  });

  it('GT-FINISH-4 an allocation of 0 as the only allocation is unscheduled with missing allocation; an event keeps its entered dates whatever its deadline', () => {
    const { snapshot, today } = alpha();
    snapshot.assignments = [{ id: 'asg_1', projectId: 'prj_alpha', personId: 'per_avery', allocationPercent: 0, sortOrder: 1 }];
    expect(run(snapshot, today)).toMatchObject({ state: 'unscheduled', missing: ['allocation'], ratePerDay: 0 });
    // an event with assignments and a deadline
    const entry = alpha();
    const event = { ...(entry.snapshot.projects[0] as CalcSnapshot['projects'][number]), type: 'event', startDate: '2027-02-15', finishDate: '2027-03-12', sizeDays: null };
    entry.snapshot.projects = [event];
    entry.snapshot.milestones = [{ id: 'mil_d', projectId: 'prj_alpha', kind: 'deadline', number: null, name: 'D', date: '2027-03-10', deadlineType: 'hard', status: 'upcoming' }];
    expect(run(entry.snapshot, entry.today)).toMatchObject({ start: '2027-02-15', finish: '2027-03-12', finishSource: 'entered', anchor: null, ratePerDay: null, state: 'scheduled', sizeDays: null, sizeBand: null, governingDeadline: { date: '2027-03-10' } });
    entry.snapshot.milestones = [{ ...(entry.snapshot.milestones[0] as CalcSnapshot['milestones'][number]), date: '2027-03-12' }];
    expect(run(entry.snapshot, entry.today)).toMatchObject({ finish: '2027-03-12', governingDeadline: { date: '2027-03-12' } });
  });

  it('GT-FINISH-5 properties: another project never changes a schedule (BR-FINISH-12); raising every allocation never moves a finish later; the walk finish is the first day the sum reaches the work', () => {
    const { snapshot, today } = alpha();
    const second = { ...(snapshot.projects[0] as CalcSnapshot['projects'][number]), id: 'prj_other', key: 'other-project', title: 'Other', rank: 2 };
    const two: CalcSnapshot = { ...snapshot, projects: [...snapshot.projects, second], assignments: [...snapshot.assignments, { id: 'asg_o', projectId: 'prj_other', personId: 'per_avery', allocationPercent: 30, sortOrder: 1 }] };
    const before = computeSchedules(two, today);
    // any edit to the other project's assignments leaves Alpha's schedule deeply equal
    const edited: CalcSnapshot = { ...two, assignments: two.assignments.map((a) => (a.projectId === 'prj_other' ? { ...a, allocationPercent: 90 } : a)) };
    expect(computeSchedules(edited, today)['prj_alpha']).toEqual(before['prj_alpha']);
    expect(computeSchedules(edited, today)['prj_other']?.finish).not.toBe(before['prj_other']?.finish);
    // monotone in allocations
    let previous = '9999-12-31';
    for (const scale of [0.5, 1, 1.5, 2]) {
      const raised: CalcSnapshot = { ...snapshot, assignments: snapshot.assignments.map((a) => ({ ...a, allocationPercent: (a.allocationPercent ?? 0) * scale })) };
      const finish = run(raised, today).finish as string;
      expect(finish <= previous, `scale ${scale}`).toBe(true);
      previous = finish;
    }
    // removing the finishing day's rate leaves the sum below the work: 17 days of 0.56 is 9.52 < 10
    expect(run(snapshot, today).durationWorkingDays).toBe(18);
    const project = snapshot.projects[0] as CalcSnapshot['projects'][number];
    const sumTo = (days: number): number => Array.from({ length: days }, (_, i) => rateOn(project, snapshot.assignments, snapshot.people, addWorkingDays('2027-02-01', i))).reduce((a, b) => a + b, 0);
    expect(sumTo(17)).toBeLessThan(10 - 1e-9);
    expect(sumTo(18)).toBeGreaterThanOrEqual(10 - 1e-9);
  });
});

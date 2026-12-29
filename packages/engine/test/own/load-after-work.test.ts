import { describe, expect, it } from 'vitest';
import { computeLoad, computeSchedules } from '../../src/index.ts';
import type { CalcWait, PlanCalcSnapshot } from '../../src/calc-types.ts';

// OWN-D38 (BR-LOAD-W3, owner decision 2026-12-20): the load of a work project is the work its End date calculation counts, and nothing else. From the anchor
// (today, or the start when it is later) the people work at their allocations on every working day outside a wait until the remaining work is used up (the
// effort finish); the last of those days carries only the part that finishes the work; every later day up to the End date carries nothing, whether a wait
// (OWN-D27) or a milestone holds the End date there. So the load from the anchor on adds up to the remaining work. Days before the anchor carry nothing
// (OWN-D49, end-to-end finding F-06; they kept the plain allocation before). Synthetic data only; every expected value is derived by hand in the comment beside it.
const SETTINGS = {
  fiscalYearStartMonth: 1, windowMonths: 12, loadBands: [0.75, 0.9, 1.1, 1.3, 1.5], dependencySoonDays: 30, staleDaysDefault: 30, peopleOrder: ['per_a', 'per_b', 'per_c'],
  sizeBands: [{ size: 'XS', maxDays: 5 }, { size: 'S', maxDays: 15 }, { size: 'M', maxDays: 30 }, { size: 'L', maxDays: 60 }, { size: 'XL', maxDays: null }],
};
// Project P starts Monday 2027-02-01 (February has 19 working days: the 15th is a holiday, OWN-D99), is sized 10 days with 10 remaining.
const project = (over: Record<string, unknown> = {}) => ({
  id: 'prj_p', key: 'p', title: 'P', type: 'work', lifecycle: 'active', rank: 1, groupId: null, startDate: '2027-02-01', finishDate: null, sizeDays: 10, remainingDays: 10, ...over,
});
const person = (id: string, name: string, capacity: { from: string | null; percent: number }[] = []) => ({ id, name, capacity, kind: 'team' });
const asg = (id: string, personId: string, allocationPercent: number | null, sortOrder = 1) => ({ id, projectId: 'prj_p', personId, allocationPercent, sortOrder });
const milestone = (date: string) => ({ id: 'mil_1', projectId: 'prj_p', kind: 'milestone', number: 1, name: 'M', date, deadlineType: null, status: 'upcoming' });
const wait = (startDate: string, days: number): CalcWait & { name: string } => ({ id: 'wat_1', projectId: 'prj_p', startDate, days, name: 'Wait' });
const plan = (over: Partial<PlanCalcSnapshot> = {}): PlanCalcSnapshot => ({
  settings: SETTINGS as never, people: [person('per_a', 'Avery'), person('per_b', 'Blake'), person('per_c', 'Casey')],
  events: [], projects: [project()] as never, milestones: [], tasks: [], assignments: [asg('asg_a', 'per_a', 100)], dependencies: [], waits: [], ...over,
});
const TODAY = '2027-01-15';
const RANGE = { fromMonth: '2027-01', toMonth: '2027-04' };
const run = (snapshot: PlanCalcSnapshot, today = TODAY, range = RANGE) => computeLoad(snapshot, today, range);
type Load = ReturnType<typeof run>;
const scheduleOf = (snapshot: PlanCalcSnapshot, today = TODAY) => computeSchedules(snapshot, today)['prj_p'];
const total = (load: Load, id: string): number => (load.rows.find((r) => r.personId === id)?.workDays ?? []).reduce((sum, days) => sum + days, 0);
const month = (load: Load, id: string, ym: string) => {
  const i = load.months.findIndex((m) => m.start.startsWith(ym));
  const row = load.rows.find((r) => r.personId === id);
  return { allocated: row?.allocated[i] as number, workDays: row?.workDays[i] as number, assigned: row?.assigned[i] as boolean };
};
const paused = (load: Load, id: string, ym: string): number => {
  const index = load.months.find((m) => m.start.startsWith(ym))?.index;
  return load.pauses.filter((p) => p.key === id && p.monthIndex === index).reduce((sum, p) => sum + p.pausedDays, 0);
};
const active = (load: Load, id: string, ym: string): (number | null)[] => {
  const index = load.months.find((m) => m.start.startsWith(ym))?.index;
  return load.contributions.filter((c) => c.key === id && c.monthIndex === index).map((c) => c.activeDays);
};

describe('the load of a project is the work its End date counts (OWN-D38, BR-LOAD-W3)', () => {
  it('(a) a milestone holds the End date after the work would end: the people carry the remaining work and nothing in the gap', () => {
    // The project that prompted the decision, with placeholder names. Scope 4.5 days, 2.5 done, 2 remaining. Avery 100% at 60% availability, Blake 100% at 90%,
    // Casey 0%. Start Mon 2027-01-04; a wait covers the 17 working days 01-06..01-29 (01-18 is a holiday); the milestone holds the End date at Fri 2027-02-05.
    // The rate is 0.6 + 0.9 = 1.5 a day: 01-04 delivers 1.5, 01-05 the remaining 0.5 (1/3 of the day), so the work ends on 01-05.
    // Before OWN-D38 the 7 active days (01-04, 01-05, 02-01..02-05) carried 7 x 1.5 = 10.5 days.
    // Now: Avery 0.6 + 0.2 = 0.8, Blake 0.9 + 0.3 = 1.2, Casey 0, all in January; February carries nothing. Total exactly 2.
    const snapshot = plan({
      people: [person('per_a', 'Avery', [{ from: null, percent: 60 }]), person('per_b', 'Blake', [{ from: null, percent: 90 }]), person('per_c', 'Casey', [{ from: null, percent: 60 }])],
      projects: [project({ startDate: '2027-01-04', sizeDays: 4.5, remainingDays: 2 })] as never,
      assignments: [asg('asg_a', 'per_a', 100, 1), asg('asg_b', 'per_b', 100, 2), asg('asg_c', 'per_c', 0, 3)],
      milestones: [milestone('2027-02-05')] as never, waits: [wait('2027-01-06', 17)],
    });
    const today = '2026-12-20';
    expect(scheduleOf(snapshot, today)).toMatchObject({ finish: '2027-02-05', driver: 'milestone', effortFinish: '2027-01-05', remainingDays: 2, ratePerDay: 1.5 });
    const load = run(snapshot, today, { fromMonth: '2026-12', toMonth: '2027-03' });
    expect(month(load, 'per_a', '2027-01').workDays).toBeCloseTo(0.8, 9);
    expect(month(load, 'per_b', '2027-01').workDays).toBeCloseTo(1.2, 9);
    expect(month(load, 'per_c', '2027-01').workDays).toBeCloseTo(0, 9);
    for (const id of ['per_a', 'per_b', 'per_c']) {
      expect(month(load, id, '2027-02')).toEqual({ allocated: 0, workDays: 0, assigned: true }); // still on the project up to the End date, with nothing to carry
      expect(paused(load, id, '2027-01')).toBe(17); // the wait
      expect(paused(load, id, '2027-02')).toBe(5); // 02-01..02-05: after the work, before the End date
    }
    expect(total(load, 'per_a') + total(load, 'per_b') + total(load, 'per_c')).toBeCloseTo(2, 9);
    expect(load.team.reduce((sum, days) => sum + days, 0)).toBeCloseTo(2, 9);
    // the percentage counts the days carried: 1 full day and 1/3 of the second, of January's 19 working days: 100 x (1 + 1/3) / 19 = 7.017544
    expect(month(load, 'per_a', '2027-01').allocated).toBeCloseTo((100 * (1 + 1 / 3)) / 19, 9);
    expect(active(load, 'per_a', '2027-01')).toEqual([2]); // the partly used day is an active day
  });

  it('(b) the work drives the End date and its last day is only partly used: the load is exactly the remaining work', () => {
    // 10 days at 60%: 0.6 a day, 16 full days = 9.6, the 17th day (Wed 02-24; 02-15 is a holiday) carries the last 0.4 = 2/3 of it. February: 60 x (16 + 2/3) / 19 = 52.63
    const snapshot = plan({ assignments: [asg('asg_a', 'per_a', 60)] });
    expect(scheduleOf(snapshot)).toMatchObject({ finish: '2027-02-24', effortFinish: '2027-02-24', driver: 'effort' });
    const load = run(snapshot);
    expect(total(load, 'per_a')).toBeCloseTo(10, 9); // 17 x 0.6 = 10.2 before OWN-D38
    expect(month(load, 'per_a', '2027-02').allocated).toBeCloseTo((100 * 10) / 19, 9); // 60 x 17 / 19 = 53.7 before
    expect(active(load, 'per_a', '2027-02')).toEqual([17]);
    expect(load.pauses).toEqual([]);
  });

  it('(c) the work fills its days exactly: the figures are the plain allocation', () => {
    // 10 days at 100%: 02-01..02-12, every day fully used. February: 100 x 10 / 19 = 52.63
    const load = run(plan());
    expect(month(load, 'per_a', '2027-02')).toEqual({ allocated: (100 * 10) / 19, workDays: 10, assigned: true });
    expect(load.pauses).toEqual([]);
  });

  it('(d) nothing remains: no day from the anchor on carries load, and the person is still assigned', () => {
    // all 10 days are done; a milestone holds the End date at 02-19: 14 working days (02-01..02-19 without the holiday 02-15), all of them idle
    const snapshot = plan({ projects: [project({ remainingDays: 0 })] as never, milestones: [milestone('2027-02-19')] as never });
    expect(scheduleOf(snapshot)).toMatchObject({ state: 'scheduled', finish: '2027-02-19', remainingDays: 0 });
    const load = run(snapshot);
    expect(month(load, 'per_a', '2027-02')).toEqual({ allocated: 0, workDays: 0, assigned: true });
    expect(total(load, 'per_a')).toBe(0);
    expect(paused(load, 'per_a', '2027-02')).toBe(14);
  });

  it('(e) an event is untouched: its people are claimed at their allocation on every day of its entered dates', () => {
    // an event 02-01..02-12 with one person at 50%: 10 working days, 50 x 10 / 19 = 26.3, 5 days of work
    const snapshot = plan({ projects: [project({ type: 'event', finishDate: '2027-02-12', sizeDays: null, remainingDays: null })] as never, assignments: [asg('asg_a', 'per_a', 50)] });
    const load = run(snapshot);
    expect(month(load, 'per_a', '2027-02').allocated).toBeCloseTo((50 * 10) / 19, 9);
    expect(month(load, 'per_a', '2027-02').workDays).toBeCloseTo(5, 9);
    expect(load.pauses).toEqual([]);
  });

  it('(f) a wait in the middle of the work: load before it, none inside it, the rest after it', () => {
    // 10 days at 100%; a wait covers 02-04..02-10 (5 working days): 02-01..02-03 carry 3, 02-11..02-22 carry 7 (02-15 is a holiday); the work and the project end on 02-22
    const snapshot = plan({ waits: [wait('2027-02-04', 5)] });
    expect(scheduleOf(snapshot)).toMatchObject({ finish: '2027-02-22', effortFinish: '2027-02-22', driver: 'effort' });
    const load = run(snapshot);
    expect(month(load, 'per_a', '2027-02').workDays).toBeCloseTo(10, 9);
    expect(month(load, 'per_a', '2027-02').allocated).toBeCloseTo((100 * 10) / 19, 9); // 100 x 10 active days / 19
    expect(paused(load, 'per_a', '2027-02')).toBe(5); // the wait only: nothing follows the work
    expect(active(load, 'per_a', '2027-02')).toEqual([10]);
  });

  it('(g) a wait after the work holds the End date: no load after the work ends (the OWN-D27 case)', () => {
    // the work ends 02-12; a wait 03-01..03-12 holds the End date: 02-16..02-26 (9 days, after the holiday 02-15) are idle, and so are the 10 days of the wait
    const snapshot = plan({ waits: [wait('2027-03-01', 10)] });
    expect(scheduleOf(snapshot)).toMatchObject({ finish: '2027-03-12', effortFinish: '2027-02-12', driver: 'wait' });
    const load = run(snapshot);
    expect(month(load, 'per_a', '2027-02')).toEqual({ allocated: (100 * 10) / 19, workDays: 10, assigned: true });
    expect(month(load, 'per_a', '2027-03')).toEqual({ allocated: 0, workDays: 0, assigned: true });
    expect(paused(load, 'per_a', '2027-02')).toBe(9);
    expect(paused(load, 'per_a', '2027-03')).toBe(10);
  });

  it('(h) a milestone after the work holds the End date: the same, no load after the work ends', () => {
    // the work ends 02-12; a milestone on Mon 03-15 holds the End date. Before OWN-D38 the person carried 100% up to 03-15 (19 + 11 = 30 days for 10 days of work)
    const snapshot = plan({ milestones: [milestone('2027-03-15')] as never });
    expect(scheduleOf(snapshot)).toMatchObject({ finish: '2027-03-15', effortFinish: '2027-02-12', driver: 'milestone' });
    const load = run(snapshot);
    expect(month(load, 'per_a', '2027-02')).toEqual({ allocated: (100 * 10) / 19, workDays: 10, assigned: true });
    expect(month(load, 'per_a', '2027-03')).toEqual({ allocated: 0, workDays: 0, assigned: true });
    expect(total(load, 'per_a')).toBeCloseTo(10, 9);
    expect(paused(load, 'per_a', '2027-02')).toBe(9); // 02-16..02-26
    expect(paused(load, 'per_a', '2027-03')).toBe(11); // 03-01..03-15
    // a milestone before the work ends changes nothing
    const inside = run(plan({ milestones: [milestone('2027-02-05')] as never }));
    expect(month(inside, 'per_a', '2027-02')).toEqual({ allocated: (100 * 10) / 19, workDays: 10, assigned: true });
    expect(inside.pauses).toEqual([]);
  });

  it('(i) availability that changes mid-project still adds up to the remaining work', () => {
    // 9 days remain. Avery 100%, available 100% then 50% from 02-08. Blake 50%, available 100%.
    // 02-01..02-05: 5 x (1.0 + 0.5) = 7.5; Mon 02-08: 0.5 + 0.5 = 1 (8.5); Tue 02-09 carries the last 0.5 = half of its 1.0
    // Avery 5 + 0.5 + 0.25 = 5.75; Blake 2.5 + 0.5 + 0.25 = 3.25; total 9
    const snapshot = plan({
      people: [person('per_a', 'Avery', [{ from: null, percent: 100 }, { from: '2027-02-08', percent: 50 }]), person('per_b', 'Blake'), person('per_c', 'Casey')],
      projects: [project({ remainingDays: 9 })] as never,
      assignments: [asg('asg_a', 'per_a', 100, 1), asg('asg_b', 'per_b', 50, 2)],
    });
    expect(scheduleOf(snapshot)).toMatchObject({ finish: '2027-02-09', effortFinish: '2027-02-09', driver: 'effort' });
    const load = run(snapshot);
    expect(total(load, 'per_a')).toBeCloseTo(5.75, 9);
    expect(total(load, 'per_b')).toBeCloseTo(3.25, 9);
    expect(total(load, 'per_a') + total(load, 'per_b')).toBeCloseTo(9, 9);
    expect(month(load, 'per_a', '2027-02').allocated).toBeCloseTo((100 * 6.5) / 19, 9); // 7 active days, the last half used
    expect(month(load, 'per_b', '2027-02').allocated).toBeCloseTo((50 * 6.5) / 19, 9); // the same days
    expect(active(load, 'per_b', '2027-02')).toEqual([7]);
  });

  it('(j) a project under way: days before today carry nothing (OWN-D49, end-to-end F-06), and from today on the load is the remaining work', () => {
    // start Mon 2027-01-04, today Fri 2027-01-15, 5 of 20 days remain at 100%: 01-04..01-14 lie before the anchor and carry nothing (OWN-D49; 9 days
    // before), 01-15, 01-19..01-22 (01-18 is a holiday) carry the remaining 5; the project ends 01-22. January: 5 days, 100 x 5 / 19 = 26.315789 (73.684211 before)
    const snapshot = plan({ projects: [project({ startDate: '2027-01-04', sizeDays: 20, remainingDays: 5 })] as never });
    expect(scheduleOf(snapshot)).toMatchObject({ anchor: '2027-01-15', finish: '2027-01-22', effortFinish: '2027-01-22' });
    const load = run(snapshot);
    expect(month(load, 'per_a', '2027-01').workDays).toBeCloseTo(5, 9);
    expect(month(load, 'per_a', '2027-01').allocated).toBeCloseTo((100 * 5) / 19, 9);
    expect(total(load, 'per_a')).toBeCloseTo(5, 9); // exactly the remaining work
    expect(month(load, 'per_a', '2027-02').workDays ?? 0).toBeCloseTo(0, 9);
  });
});

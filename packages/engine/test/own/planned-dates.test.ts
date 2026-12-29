import { describe, expect, it } from 'vitest';
import { computeSchedules, computeWindow, dependencyTracker, extractEvents, planHealth, quarterView, scheduleNotes } from '../../src/index.ts';
import { milestonePlannedDates, milestoneTaskEnds } from '../../src/internal.ts';
import type { PlanCalcSnapshot } from '../../src/calc-types.ts';

// OWN-D95 (it replaces the count of OWN-D80): the planned date of a milestone, a forecast counted as the End date is, and the rules that read an undated
// milestone at it. Synthetic data only; every expected value is derived by hand beside it. Mon 2027-02-01 starts a month of 19 working days (Feb 15 is a holiday, OWN-D99).
const SETTINGS = {
  fiscalYearStartMonth: 1, windowMonths: 12, loadBands: [0.75, 0.9, 1.1, 1.3, 1.5], dependencySoonDays: 30, staleDaysDefault: 30, peopleOrder: [], horizonNotes: [],
  sizeBands: [{ size: 'XS', maxDays: 5 }, { size: 'S', maxDays: 15 }, { size: 'M', maxDays: 30 }, { size: 'L', maxDays: 60 }, { size: 'XL', maxDays: null }],
};
const project = (over: Record<string, unknown> = {}) => ({ id: 'prj_p', key: 'p', title: 'P', type: 'work', lifecycle: 'active', rank: 1, groupId: null, startDate: '2027-02-01', finishDate: null, sizeDays: null, remainingDays: null, closure: null, ...over });
const person = (id: string, capacity: { from: string | null; percent: number | null }[] = [], over: Record<string, unknown> = {}) => ({ id, name: id, capacity, kind: 'team', ...over });
const asg = (allocationPercent: number | null, over: Record<string, unknown> = {}) => ({ id: 'asg_a', projectId: 'prj_p', personId: 'per_a', allocationPercent, sortOrder: 1, ...over });
const ms = (id: string, number: number | null, date: string | null, over: Record<string, unknown> = {}) => ({ id, projectId: 'prj_p', kind: 'milestone', number, name: id, date, deadlineType: null, status: 'upcoming', ...over });
const task = (id: string, milestoneId: string | null, effortDays: number | null, status = 'not-started', over: Record<string, unknown> = {}) => ({ id, projectId: 'prj_p', effortDays, status, actualFinish: null, sortOrder: 1, milestoneId, ...over });
const plan = (over: Record<string, unknown> = {}): PlanCalcSnapshot => ({
  settings: SETTINGS, people: [person('per_a')], events: [], projects: [project()], milestones: [], tasks: [], assignments: [asg(100)], dependencies: [], waits: [], ...over,
}) as unknown as PlanCalcSnapshot;
const BEFORE = '2027-01-15'; // a day before the start
const planned = (snapshot: PlanCalcSnapshot, today = BEFORE) => milestonePlannedDates(snapshot, today, 'prj_p');

describe('OWN-D95 the planned date of a milestone', () => {
  const two = { milestones: [ms('m1', 1, null), ms('m2', 2, null)], tasks: [task('t1', 'm1', 3), task('t2', 'm2', 5)] };
  it('OWN-D95 [unit] not started: counted from the start, milestone by milestone; it is the task end date', () => {
    // 3 days = Wed Feb 3; 3 + 5 = 8 days = Wed Feb 10
    expect(planned(plan(two))).toEqual({ m1: '2027-02-03', m2: '2027-02-10' });
    expect(milestoneTaskEnds(plan(two), BEFORE, 'prj_p')).toEqual(planned(plan(two)));
  });
  it('OWN-D95 [unit] under way: only the work left counts, from today, so it moves with the day and with progress, as the End date does', () => {
    const under = plan({ ...two, tasks: [task('t1', 'm1', 3, 'done', { actualFinish: '2027-02-04' }), task('t2', 'm2', 5)] });
    for (const [today, end] of [[BEFORE, '2027-02-05'], ['2027-02-15', '2027-02-22'], ['2027-02-16', '2027-02-22']] as const) { // 5 open days from Mon Feb 1, Mon Feb 15 (a holiday, so from Tue Feb 16), Tue Feb 16
      expect(planned(under, today), today).toEqual({ m1: '2027-02-04', m2: end });
      expect(milestoneTaskEnds(under, today, 'prj_p')).toEqual({ m1: null, m2: end });
      expect(computeSchedules(under, today).prj_p?.effortFinish).toBe(end);
    }
    expect(planned(plan(two), '2027-02-15')).toEqual({ m1: '2027-02-18', m2: '2027-02-25' }); // nothing done: 3 and 8 days from Tue Feb 16 (Mon Feb 15 is a holiday)
  });
  it('OWN-D95 [unit] the last calculated milestone is the effort finish, and none is after it: the owner\'s example, 21 days of tasks of which 6 are done', () => {
    // 0.3 x 0.8 + 0.1 x 0.8 + 0.2 x 0.6 = 0.44 a day from Mon Jan 4. Open days up to each: 1, 6, 7, 12, 13, 14, 15 = 3, 14, 16, 28, 30, 32, 35 working days
    const people = [person('per_a', [{ from: null, percent: 80 }]), person('per_b', [{ from: null, percent: 80 }]), person('per_c', [{ from: null, percent: 60 }])];
    const assignments = [asg(30), asg(10, { id: 'asg_b', personId: 'per_b', sortOrder: 2 }), asg(20, { id: 'asg_c', personId: 'per_c', sortOrder: 3 })];
    const milestones = [1, 2, 3, 4, 5, 6, 7].map((n) => ms(`m${n}`, n, null));
    const work = [[1, 1], [2, 6], [2, 5], [3, 1], [4, 5], [5, 1], [6, 1], [7, 1]] as const;
    const tasks = work.map(([m, days], i) => task(`t${i}`, `m${m}`, days, i === 1 ? 'done' : 'not-started', { sortOrder: i + 1 }));
    const live = plan({ projects: [project({ startDate: '2027-01-04' })], people, assignments, milestones, tasks });
    expect(planned(live, '2026-12-22')).toEqual({ m1: '2027-01-06', m2: '2027-01-22', m3: '2027-01-26', m4: '2027-02-11', m5: '2027-02-16', m6: '2027-02-18', m7: '2027-02-23' });
    expect(computeSchedules(live, '2026-12-22').prj_p).toMatchObject({ effortFinish: '2027-02-23', finish: '2027-02-23', driver: 'effort' });
    for (const today of ['2027-01-30', '2027-02-18', '2027-04-05']) {
      const finish = computeSchedules(live, today).prj_p?.effortFinish;
      expect(planned(live, today).m7, today).toBe(finish);
      for (const date of Object.values(planned(live, today))) expect((date as string) <= (finish as string)).toBe(true);
    }
    // a task that leads to no milestone comes after every milestone
    const loose = plan({ ...two, tasks: [...two.tasks, task('t3', null, 2)] });
    expect([planned(loose).m2, computeSchedules(loose, BEFORE).prj_p?.effortFinish]).toEqual(['2027-02-10', '2027-02-12']);
  });
  it('OWN-D95 [unit] a milestone whose tasks are all done: the latest finish day entered on them, else the first open day from today or the start, wherever it stands in the order', () => {
    const own = (m1: ReturnType<typeof task>[], over: Record<string, unknown> = {}) => plan({ ...two, tasks: [...m1, task('t2', 'm2', 5)], ...over });
    expect(planned(own([task('a', 'm1', 1, 'done', { actualFinish: '2027-02-04' }), task('b', 'm1', 1, 'done', { actualFinish: '2027-02-02' }), task('c', 'm1', 1, 'done')]), '2027-02-15').m1).toBe('2027-02-04');
    const none = [task('t1', 'm1', 3, 'done')];
    expect([BEFORE, '2027-02-15', '2027-02-16', '2027-02-20'].map((today) => planned(own(none), today).m1)).toEqual(['2027-02-01', '2027-02-16', '2027-02-16', '2027-02-22']); // Mon Feb 15 is a holiday and reads as Tue; Sat reads as Mon
    expect(planned(own(none, { waits: [{ id: 'w', projectId: 'prj_p', startDate: '2027-02-15', days: 2 }] }), '2027-02-15').m1).toBe('2027-02-18'); // after the wait, which covers Tue 16 and Wed 17
    // the second one is done first: it reads now, before the open one in front of it
    expect(planned(plan({ ...two, tasks: [task('t1', 'm1', 3), task('t2', 'm2', 5, 'done')] }), '2027-02-15')).toEqual({ m1: '2027-02-18', m2: '2027-02-16' });
  });
  it('OWN-D95 [unit] a start on a weekend or inside a wait begins on the next open day; waits and weekends are skipped', () => {
    expect(planned(plan({ ...two, projects: [project({ startDate: '2027-01-30' })] }))).toEqual({ m1: '2027-02-03', m2: '2027-02-10' }); // Sat reads as Mon
    // a wait Mon Feb 1 and Tue Feb 2: work starts Wed 3; 3 days = Fri 5; 8 days = Fri 12
    expect(planned(plan({ ...two, waits: [{ id: 'w', projectId: 'prj_p', startDate: '2027-02-01', days: 2 }] }))).toEqual({ m1: '2027-02-05', m2: '2027-02-12' });
  });
  it('OWN-D95 [unit] each day uses the capacity row in force on it; an inactive person counts for nothing', () => {
    // 50% to Feb 7, 100% from Feb 8: m1 needs 3 days: Feb 1-5 give 2.5, Mon Feb 8 makes 3.5. m2 needs 8: 2.5 + 5 (Feb 8-12) = 7.5, Tue Feb 16 (Mon Feb 15 is a holiday).
    const people = [person('per_a', [{ from: null, percent: 50 }, { from: '2027-02-08', percent: 100 }])];
    expect(planned(plan({ ...two, people }))).toEqual({ m1: '2027-02-08', m2: '2027-02-16' });
    expect(planned(plan({ ...two, people }), '2027-02-08')).toEqual({ m1: '2027-02-10', m2: '2027-02-18' }); // the days at 50% are past
    expect(planned(plan({ ...two, assignments: [asg(50)] }))).toEqual({ m1: '2027-02-08', m2: '2027-02-23' }); // 6 and 16 working days
    expect(planned(plan({ ...two, people: [person('per_a', [], { active: false })] }))).toEqual({ m1: null, m2: null });
  });
  it('OWN-D95 [unit] a milestone with no task takes the date of the one before it: its entered date, else its planned date; the first has none', () => {
    const tasks = [task('t1', 'm2', 3)];
    // order: m1 (Feb 20 entered), m2 (Mar 1 entered), then the undated m3 (after m2) and m4 (after m3)
    expect(planned(plan({ milestones: [ms('m1', 1, '2027-02-20'), ms('m2', 2, '2027-03-01'), ms('m3', 3, null), ms('m4', 4, null)], tasks }))).toEqual({ m1: null, m2: '2027-02-03', m3: '2027-03-01', m4: '2027-03-01' });
    const undated = [ms('m0', 1, null), ms('m2', 2, null), ms('m3', 3, null)];
    expect(planned(plan({ milestones: undated, tasks }))).toEqual({ m0: null, m2: '2027-02-03', m3: '2027-02-03' });
    expect(planned(plan({ milestones: undated, tasks: [task('t1', 'm2', 3, 'done', { actualFinish: '2027-02-04' })] }), '2027-02-15')).toEqual({ m0: null, m2: '2027-02-04', m3: '2027-02-04' }); // the finish day entered before it
  });
  it('OWN-D95 [unit] open tasks that carry no days yet add nothing: the day the walk starts from, as the task end date', () => {
    const unsized = plan({ milestones: [ms('m1', 1, null), ms('m2', 2, null), ms('m3', 3, null)], tasks: [task('t1', 'm1', null), task('t2', 'm2', 2), task('t3', 'm3', null)] });
    expect(planned(unsized)).toEqual({ m1: '2027-02-01', m2: '2027-02-02', m3: '2027-02-02' });
    expect(milestoneTaskEnds(unsized, BEFORE, 'prj_p')).toEqual(planned(unsized));
  });
  it('OWN-D95 [unit] none for an event, no start, no allocation, no capacity, a closed project, a day past five years; a deadline has no entry', () => {
    const none = { m1: null, m2: null };
    for (const tasks of [two.tasks, [task('t1', 'm1', 3, 'done', { actualFinish: '2027-02-03' }), task('t2', 'm2', 5)]]) {
      for (const over of [{ projects: [project({ type: 'event' })] }, { projects: [project({ startDate: null })] }, { assignments: [] }, { assignments: [asg(null)] }, { people: [person('per_a', [{ from: null, percent: 0 }])] }, { projects: [project({ lifecycle: 'complete', closure: { date: '2027-03-01' } })] }]) {
        expect(planned(plan({ ...two, tasks, ...over })), JSON.stringify(over)).toEqual(none);
      }
    }
    // a milestone with no task gets nothing either while the project has no allocation, whatever is before it
    expect(planned(plan({ milestones: [ms('m1', 1, '2027-02-20'), ms('m2', 2, null)], assignments: [] }))).toEqual(none);
    expect(planned(plan({ ...two, tasks: [task('t1', 'm1', 3), task('t2', 'm2', 2000)] }))).toEqual({ m1: '2027-02-03', m2: null });
    expect(planned(plan({ milestones: [ms('d', null, '2027-02-20', { kind: 'deadline' })] }))).toEqual({});
  });
  it('OWN-D95 [unit] it holds no End date; clearing a middle date keeps the milestone at its place in the order (OWN-D85)', () => {
    const milestones = [ms('m1', 1, '2027-02-03'), ms('m2', 2, '2027-02-10'), ms('m3', 3, '2027-02-12')];
    const tasks = [task('t1', 'm1', 3), task('t2', 'm2', 5), task('t3', 'm3', 2)];
    expect(planned(plan({ milestones, tasks }))).toEqual({ m1: '2027-02-03', m2: '2027-02-10', m3: '2027-02-12' });
    const cleared = milestones.map((m) => (m.id === 'm2' ? { ...m, date: null } : m));
    expect(planned(plan({ milestones: cleared, tasks }))).toEqual({ m1: '2027-02-03', m2: '2027-02-10', m3: '2027-02-12' });
    const held = plan({ milestones: [ms('m1', 1, null)], tasks: [task('t1', 'm1', 3)] });
    expect(computeSchedules(held, BEFORE).prj_p).toMatchObject({ finish: '2027-02-03', driver: 'effort', lastMilestoneDate: null });
    expect(computeSchedules(held, '2027-03-15').prj_p).toMatchObject({ finish: '2027-03-17', driver: 'effort', lastMilestoneDate: null });
    expect(planned(held, '2027-03-15')).toEqual({ m1: '2027-03-17' });
  });
});

describe('OWN-D80 the rules read an undated milestone at its planned date', () => {
  const base = { milestones: [ms('m1', 1, null)], tasks: [task('t1', 'm1', 3)] }; // planned Wed Feb 3 up to Mon Feb 1
  const finished = { ...base, tasks: [task('t1', 'm1', 3, 'done', { actualFinish: '2027-02-03' })] }; // all done on Wed Feb 3, the milestone not marked
  const codes = (snapshot: PlanCalcSnapshot, today: string) => scheduleNotes(snapshot, today).filter((n) => n.milestoneId !== null).map((n) => n.code);
  it('OWN-D95 [unit] schedule notes and plan health: a forecast has never passed; one whose tasks all finished on an earlier day has, said as calculated', () => {
    for (const today of ['2027-02-02', '2027-02-04', '2027-03-15']) expect(codes(plan(base), today), today).toEqual([]);
    expect(codes(plan({ ...base, tasks: [task('t1', 'm1', 3, 'done')] }), '2027-02-20')).toEqual([]); // no finish day entered: it reads now
    expect(codes(plan(finished), '2027-02-03')).toEqual([]);
    const note = scheduleNotes(plan(finished), '2027-02-04').find((n) => n.milestoneId === 'm1');
    expect(note).toEqual({ projectId: 'prj_p', personId: null, milestoneId: 'm1', code: 'milestone.past_not_done', text: 'P milestone 1 (m1): calculated for 2027-02-03, which has passed, and not marked done', params: { date: '2027-02-03', dateSource: 'calculated' } });
    expect(codes(plan(finished), '2027-02-04')).toEqual(['milestone.past_not_done']);
    expect(codes(plan({ ...finished, milestones: [ms('m1', 1, null, { status: 'done' })] }), '2027-02-04')).toEqual([]); // done: not late
    expect(codes(plan({ ...base, milestones: [ms('m1', 1, null, { status: 'done' })] }), '2027-02-04')).toEqual(['milestone.done_tasks_open']);
    const finding = planHealth(plan(finished), '2027-02-04').checks.flatMap((c) => c.findings).find((f) => f.code === 'milestone.past_not_done');
    expect(finding).toMatchObject({ entityId: 'm1', message: 'P milestone 1 was due 2027-02-03 (calculated)', params: { date: '2027-02-03', dateSource: 'calculated' } });
    // one with no task after a dated one that has passed reads that date, so it is late with it
    expect(scheduleNotes(plan({ ...base, milestones: [ms('m1', 1, '2027-02-02', { status: 'done' }), ms('m2', 2, null)], tasks: [task('t1', 'm1', 3, 'done')] }), '2027-02-04').filter((n) => n.code === 'milestone.past_not_done').map((n) => n.milestoneId)).toEqual(['m2']);
  });
  it('OWN-D80 [unit] a calculated date inside a window that blocks milestones is noted', () => {
    const events = [{ id: 'evt', name: 'Freeze', start: '2027-02-02', finish: '2027-02-05', scope: 'all', projectIds: [], blocksMilestones: true }];
    expect(scheduleNotes(plan({ ...base, events }), '2027-01-15').find((n) => n.code === 'milestone.in_event_window')?.text).toBe('P milestone 1 (m1): 2027-02-03 (calculated) falls inside Freeze (2027-02-02 to 2027-02-05)');
  });
  it('OWN-D80 [unit] the tracker takes the planned date as the need date and as the delivery date, marked calculated', () => {
    const dep = (over: Record<string, unknown>) => ({ id: 'dep', projectId: 'prj_p', type: 'vendor', title: 'Licence', milestoneId: null, target: null, eventId: null, needBy: null, window: null, status: 'open', sortOrder: 1, ...over });
    const need = dependencyTracker(plan({ ...base, dependencies: [dep({ milestoneId: 'm1' })] }), '2027-01-15').groups[0];
    expect(need).toMatchObject({ need: '2027-02-03', needCalculated: true, state: 'soon' });
    expect(need?.rows[0]).toMatchObject({ need: '2027-02-03', needFrom: 'milestone', needCalculated: true });
    // Q needs P's undated milestone by Feb 2; it is calculated for Feb 3
    const upstream = (needBy: string, today: string, own = base) => dependencyTracker(plan({ ...own, projects: [project(), project({ id: 'prj_q', key: 'q', title: 'Q', rank: 2 })], dependencies: [dep({ projectId: 'prj_q', type: 'project', target: { projectId: 'prj_p', milestoneId: 'm1' }, needBy })] }), today).groups[0]?.rows[0];
    expect(upstream('2027-02-02', '2027-01-15')).toMatchObject({ landsLate: true, needCalculated: false, notes: ['Lands late for Q: P milestone 1 is due 2027-02-03 (calculated)'] });
    expect(upstream('2027-02-10', '2027-01-15')).toMatchObject({ landsLate: false, notes: [] });
    // late: today Feb 9, nothing done, so the forecast is Feb 11
    expect(upstream('2027-02-10', '2027-02-09')).toMatchObject({ landsLate: true, notes: ['Lands late for Q: P milestone 1 is due 2027-02-11 (calculated)'] });
    // its tasks finished on Feb 3 and it is not marked done: not before today, Feb 9
    expect(upstream('2027-02-08', '2027-02-09', finished)).toMatchObject({ landsLate: true, notes: ['Lands late for Q: P milestone 1 is calculated for 2027-02-03 and cannot be done before 2027-02-09'] });
    expect(upstream('2027-02-10', '2027-02-09', finished)).toMatchObject({ landsLate: false, notes: ['P milestone 1 was due 2027-02-03 (calculated) and is not done'] });
  });
  it('OWN-D80 [unit] dated items and the Quarters items hold it on its planned date, marked; one with no date is in neither', () => {
    const window = computeWindow('2027-01-15', SETTINGS);
    const snapshot = plan({ ...base, milestones: [...base.milestones, ms('m2', 2, null)], tasks: [task('t1', 'm1', 3)] });
    const items = extractEvents(snapshot, '2027-01-15', window).filter((e) => e.type === 'milestone');
    expect(items.map((e) => [e.refId, e.date, e.calculated, e.source])).toEqual([['m1', '2027-02-03', true, 'P · milestone 1 (calculated)'], ['m2', '2027-02-03', true, 'P · milestone 2 (calculated)']]);
    expect(quarterView(snapshot, '2027-01-15', window)[0]?.projects[0]?.items.map((e) => e.refId)).toEqual(['m1', 'm2']);
    expect(extractEvents(plan({ ...base, assignments: [] }), '2027-01-15', window).filter((e) => e.type === 'milestone')).toEqual([]);
  });
});

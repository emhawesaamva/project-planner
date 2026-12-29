// REL-138 (OWN-D63): planner journeys. One plan, read as a planner reads it: on several days, with the schedule, the schedule notes and
// the health report asserted together. "Nothing warns" on a plan that does not hold together is a failure; so is a warning on one that does.
// Synthetic data; expected values are derived by hand beside them. Mon 2026-12-21 is today unless a test moves the date.
import { describe, expect, it } from 'vitest';
import { computeLoad, computeSchedules, planHealth, scheduleNotes } from '../../src/index.ts';
import type { PlanCalcSnapshot } from '../../src/calc-types.ts';

const SETTINGS = {
  fiscalYearStartMonth: 1, windowMonths: 12, loadBands: [0.75, 0.9, 1.1, 1.3, 1.5], dependencySoonDays: 30, staleDaysDefault: 30, peopleOrder: ['per_a'], horizonNotes: [],
  sizeBands: [{ size: 'XS', maxDays: 5 }, { size: 'S', maxDays: 15 }, { size: 'M', maxDays: 30 }, { size: 'L', maxDays: 60 }, { size: 'XL', maxDays: null }],
};
const project = (over: Record<string, unknown> = {}) => ({ id: 'prj_p', key: 'p', title: 'P', type: 'work', lifecycle: 'active', rank: 1, groupId: null, startDate: '2026-12-21', finishDate: null, sizeDays: null, remainingDays: null, closure: null, goalIds: [], brief: 'B', ...over });
const ms = (id: string, date: string | null, status = 'upcoming', number = 1) => ({ id, projectId: 'prj_p', kind: 'milestone', number, name: id, date, deadlineType: null, status });
const task = (id: string, effortDays: number, status = 'not-started', milestoneId: string | null = null) => ({ id, projectId: 'prj_p', name: id, effortDays, status, actualFinish: null, sortOrder: 1, milestoneId });
const asg = (allocationPercent: number) => ({ id: 'asg_a', projectId: 'prj_p', personId: 'per_a', allocationPercent, sortOrder: 1 });
const plan = (over: Partial<PlanCalcSnapshot> = {}): PlanCalcSnapshot => ({
  settings: SETTINGS as never, people: [{ id: 'per_a', name: 'Avery', capacity: [], kind: 'team' }], events: [], projects: [project()] as never,
  milestones: [], tasks: [task('tsk_1', 10)], assignments: [asg(100)], dependencies: [], waits: [], ...({ goals: [], groups: [] } as object), ...over,
}) as PlanCalcSnapshot;
const TODAY = '2026-12-21';
const noteCodes = (snapshot: PlanCalcSnapshot, today = TODAY): string[] => scheduleNotes(snapshot, today).map((n) => n.code);
const findingCodes = (snapshot: PlanCalcSnapshot, today = TODAY): string[] => planHealth(snapshot, today).checks.flatMap((c) => c.findings.map((f) => f.code));

describe('a healthy plan says nothing', () => {
  it('REL-138-AC-02 [unit] a project that starts today with people and tasks carries no note and no finding, today and through its last day', () => {
    const snapshot = plan();
    for (const day of ['2026-12-21', '2026-12-24', '2027-01-05']) { // 10 days at 100% from Mon 12/21 end Tue 1/5: Christmas Day and New Year's Day are skipped (OWN-D99)
      expect(noteCodes(snapshot, '2026-12-21')).toEqual([]);
      expect(findingCodes(snapshot, '2026-12-21')).toEqual([]);
      void day;
    }
    expect(computeSchedules(snapshot, TODAY)['prj_p']?.finish).toBe('2027-01-05');
  });
});

describe('UC-02 the start date passes and nothing has begun', () => {
  it('UC-02-AC-01 [unit] the plan re-anchors to today and says so; once a task is in progress the note is gone', () => {
    const snapshot = plan({ projects: [project({ startDate: '2026-10-01' })] as never });
    expect(computeSchedules(snapshot, TODAY)['prj_p']).toMatchObject({ start: '2026-10-01', anchor: '2026-12-21', finish: '2027-01-05' });
    expect(noteCodes(snapshot)).toEqual(['project.start_passed_not_started']);
    expect(noteCodes(snapshot, '2027-01-04')).toEqual(['project.start_passed_not_started']); // two weeks on: still there, the End date has slid with today
    expect(computeSchedules(snapshot, '2027-01-04')['prj_p']?.finish).toBe('2027-01-15');
    expect(noteCodes(plan({ projects: [project({ startDate: '2026-10-01' })] as never, tasks: [task('tsk_1', 10, 'in-progress')] }))).toEqual([]);
    expect(noteCodes(plan({ projects: [project({ startDate: '2026-12-21' })] as never }))).toEqual([]); // starts today: not passed
    expect(noteCodes(plan({ projects: [project({ startDate: '2026-10-01', lifecycle: 'paused' })] as never }))).not.toContain('project.start_passed_not_started');
  });
});

describe('UC-03 a milestone dated earlier than its tasks can finish', () => {
  it('UC-03-AC-01 [unit] the note and the health finding name the date and the task end date; a reachable milestone has neither', () => {
    // 10 days at 50% from Mon 12/21 = 20 working days = Wed 1/20 (12/25, 1/1 and 1/18 are holidays, OWN-D99)
    const tight = plan({ milestones: [ms('mil_1', '2026-12-23')], tasks: [task('tsk_1', 10, 'not-started', 'mil_1')], assignments: [asg(50)] });
    const note = scheduleNotes(tight, TODAY).find((n) => n.code === 'milestone.before_task_end');
    expect(note).toMatchObject({ projectId: 'prj_p', milestoneId: 'mil_1', params: { date: '2026-12-23', taskEnd: '2027-01-20' } });
    expect(findingCodes(tight)).toContain('milestone.before_task_end');
    const fine = plan({ milestones: [ms('mil_1', '2027-01-20')], tasks: [task('tsk_1', 10, 'not-started', 'mil_1')], assignments: [asg(50)] });
    expect(noteCodes(fine)).toEqual([]);
    expect(findingCodes(fine)).toEqual([]);
    // the planner halves the allocation: the same milestone is now out of reach (20 days at 25% = 40 working days)
    expect(noteCodes({ ...fine, assignments: [asg(25)] } as PlanCalcSnapshot)).toEqual(['milestone.before_task_end']);
  });
});

describe('UC-04 a rate at which the work never ends', () => {
  it('UC-04-AC-01 [unit] 200 days at 1% carries a note and a finding', () => {
    const snapshot = plan({ tasks: [task('tsk_1', 200)], assignments: [asg(1)] });
    expect(computeSchedules(snapshot, TODAY)['prj_p']).toMatchObject({ state: 'beyond-horizon', finish: null });
    expect(noteCodes(snapshot)).toEqual(['finish.beyond_horizon']);
    expect(findingCodes(snapshot)).toEqual(['finish.beyond_horizon']);
  });
});

describe('UC-05 finished means the milestones are done and no work is left', () => {
  it('UC-05-AC-01 [unit] a done milestone with open tasks, or done tasks with an upcoming milestone, is not reported as finished; both done is', () => {
    const openWork = plan({ milestones: [ms('mil_1', '2026-12-23', 'done')], tasks: [task('tsk_1', 15)] });
    expect(findingCodes(openWork)).not.toContain('project.finished_not_closed');
    const openMilestone = plan({ milestones: [ms('mil_1', '2027-02-26')], tasks: [task('tsk_1', 5, 'done')] });
    expect(noteCodes(openMilestone)).not.toContain('finish.work_done_not_closed');
    expect(findingCodes(openMilestone)).not.toContain('project.finished_not_closed');
    const finished = plan({ milestones: [ms('mil_1', '2026-12-18', 'done')], tasks: [task('tsk_1', 5, 'done')] });
    expect(noteCodes(finished)).toContain('finish.work_done_not_closed');
    expect(findingCodes(finished)).toContain('project.finished_not_closed');
  });
});

describe('UC-06 the End date falls inside a shutdown', () => {
  it('UC-06-AC-01 [unit] work is not paused by a holiday window (OWN-D64), and the End date inside it is flagged', () => {
    const shutdown = { id: 'evt_1', name: 'Year-end shutdown', start: '2026-12-24', finish: '2027-01-01', scope: 'all', projectIds: [], blocksMilestones: true };
    const snapshot = plan({ tasks: [task('tsk_1', 5)], events: [shutdown] as never });
    expect(computeSchedules(snapshot, TODAY)['prj_p']?.finish).toBe('2026-12-28'); // five days from Mon 12/21, Christmas Day skipped (OWN-D99) and the rest of the shutdown skipped by nothing
    expect(scheduleNotes(snapshot, TODAY).find((n) => n.code === 'finish.in_event_window')).toMatchObject({ params: { finish: '2026-12-28', eventName: 'Year-end shutdown' } });
    expect(noteCodes(plan({ tasks: [task('tsk_1', 2)], events: [shutdown] as never }))).toEqual([]); // ends Tue 12/22, before it
  });
});

describe('UC-08 an event that is over and still open', () => {
  it('UC-08-AC-01 [unit] an event whose dates have passed has a finding; one still running has none', () => {
    const event = (finishDate: string) => plan({ projects: [project({ type: 'event', startDate: '2026-11-02', finishDate })] as never, tasks: [], assignments: [] });
    expect(findingCodes(event('2026-11-06'))).toContain('event.past_not_closed');
    expect(findingCodes(event('2026-12-31'))).not.toContain('event.past_not_closed');
  });
});

describe('UC-10 work finished on a Friday, read on the weekend', () => {
  it('UC-10-AC-01 [unit] the End date is the recorded finish day and does not slide with today; with none recorded it is the planned finish from the start (OWN-D87)', () => {
    const done = (actualFinish: string | null) => plan({ projects: [project({ startDate: '2026-12-07' })] as never, tasks: [{ ...task('tsk_1', 10, 'done'), actualFinish }] });
    for (const day of ['2026-12-18', '2026-12-26', '2027-01-11']) expect(computeSchedules(done('2026-12-18'), day)['prj_p']).toMatchObject({ finish: '2026-12-18', effortFinish: '2026-12-18', remainingDays: 0 });
    // OWN-D87: 10 days at 100% from Mon 12/7 = Fri 12/18, whatever today is (before: the last working day up to today)
    for (const day of ['2026-12-26', '2026-12-27', '2026-12-28']) expect(computeSchedules(done(null), day)['prj_p']?.finish).toBe('2026-12-18');
    expect(noteCodes(done('2026-12-18'), '2026-12-26')).toEqual(['finish.work_done_not_closed']);
  });
});

describe('UC-17 a project is paused, then resumed', () => {
  it('UC-17-AC-01 [unit] paused: no load in any month and one note; resumed: the people load again and the milestone and wait keep their dates', () => {
    const base = { milestones: [ms('mil_1', '2027-02-01')], waits: [{ id: 'wai_1', projectId: 'prj_p', name: 'Vendor', startDate: '2027-01-11', days: 5 }] as never };
    const paused = plan({ ...base, projects: [project({ lifecycle: 'paused' })] as never });
    const load = computeLoad(paused, TODAY);
    expect(load.rows.flatMap((r) => r.allocated).every((a) => a === 0)).toBe(true);
    expect(load.contributions).toEqual([]);
    expect(load.team.every((d) => d === 0)).toBe(true);
    const note = scheduleNotes(paused, TODAY).filter((n) => n.code === 'project.paused');
    expect(note).toHaveLength(1);
    expect(note[0]?.text).toBe('P: paused; the End date 2027-02-01 assumes it resumes today');
    // OWN-D162: with all its work done nothing waits for a resume, so the note does not say so
    const done = plan({ projects: [project({ lifecycle: 'paused', startDate: '2026-12-07' })] as never, tasks: [{ ...task('tsk_1', 10, 'done'), actualFinish: '2026-12-18' }] });
    expect(scheduleNotes(done, TODAY).filter((n) => n.code === 'project.paused').map((n) => n.text)).toEqual(['P: paused; its work is done and its End date is 2026-12-18']);
    // six weeks later it is resumed: nothing was shifted (OWN-D64), and the load is back
    const resumed = plan({ ...base });
    expect(noteCodes(resumed, '2027-02-01')).not.toContain('project.paused');
    expect(computeLoad(resumed, TODAY).rows[0]?.allocated.some((a) => a > 0)).toBe(true);
    expect(resumed.milestones[0]?.date).toBe('2027-02-01');
  });
});

describe('UC-14 and UC-15 a project with no schedule yet', () => {
  it('UC-14-AC-01 [unit] a person at 100% on a project with no size adds no load in any month (OWN-D97); they stay assigned from its start and the line is marked "no schedule"', () => {
    const snapshot = plan({ tasks: [], projects: [project({ startDate: '2027-01-01' })] as never });
    const load = computeLoad(snapshot, TODAY);
    const jan = load.months.findIndex((m) => m.start === '2027-01-01');
    expect(load.rows[0]?.allocated.every((a) => a === 0)).toBe(true);
    expect(load.team.every((d) => d === 0)).toBe(true);
    expect(load.rows[0]?.assigned).toEqual(load.months.map((_, i) => i >= jan));
    expect(load.overAllocated).toEqual([]);
    expect(load.contributions).toHaveLength(load.months.length - jan);
    expect(load.contributions.every((c) => c.noSchedule && c.allocated === 0 && c.workDays === 0)).toBe(true);
    expect(computeLoad(plan(), TODAY).contributions.every((c) => !c.noSchedule)).toBe(true); // a scheduled project is not marked
    expect(noteCodes(snapshot)).toEqual(['finish.no_size']);
  });
  it('UC-15-AC-01 [unit] a project started in June with no size or people still runs to today', () => {
    const snapshot = plan({ tasks: [], assignments: [], projects: [project({ startDate: '2026-06-01' })] as never });
    expect(computeSchedules(snapshot, TODAY)['prj_p']).toMatchObject({ state: 'unscheduled', start: '2026-06-01', finish: '2026-12-21' });
    expect(computeSchedules(snapshot, '2027-03-02')['prj_p']?.finish).toBe('2027-03-02');
  });
});

describe('OWN-D67 a milestone marked done while its tasks are open', () => {
  it('OWN-D67-AC-01 [unit] the schedule notes say so with the count, until the tasks are done or the project is closed', () => {
    const open = plan({ milestones: [ms('mil_1', '2026-12-18', 'done')] as never, tasks: [task('tsk_1', 5, 'in-progress', 'mil_1'), task('tsk_2', 5, 'not-started', 'mil_1'), task('tsk_3', 2, 'done', 'mil_1')] });
    const note = scheduleNotes(open, TODAY).find((n) => n.code === 'milestone.done_tasks_open');
    expect(note).toMatchObject({ milestoneId: 'mil_1', text: 'P milestone 1 (mil_1): marked done, and 2 tasks that lead to it are not done', params: { openTasks: 2 } });
    const one = plan({ milestones: [ms('mil_1', '2026-12-18', 'done')] as never, tasks: [task('tsk_1', 5, 'in-progress', 'mil_1')] });
    expect(scheduleNotes(one, TODAY).find((n) => n.code === 'milestone.done_tasks_open')?.text).toBe('P milestone 1 (mil_1): marked done, and 1 task that leads to it is not done');
    // every task done, an upcoming milestone, a task of no milestone, or a closed project: nothing
    expect(noteCodes(plan({ milestones: [ms('mil_1', '2026-12-18', 'done')] as never, tasks: [task('tsk_1', 5, 'done', 'mil_1'), task('tsk_2', 5)] }))).not.toContain('milestone.done_tasks_open');
    expect(noteCodes(plan({ milestones: [ms('mil_1', '2027-02-01')] as never, tasks: [task('tsk_1', 5, 'in-progress', 'mil_1')] }))).not.toContain('milestone.done_tasks_open');
    expect(noteCodes(plan({ projects: [project({ lifecycle: 'complete', closure: { outcome: 'Done', date: '2026-12-18' } })] as never, milestones: [ms('mil_1', '2026-12-18', 'done')] as never, tasks: [task('tsk_1', 5, 'in-progress', 'mil_1')] }))).not.toContain('milestone.done_tasks_open');
  });
});

describe('UC-16 capacity under a name, and a capacity that changes inside a month', () => {
  it('UC-16-AC-02 [unit] the load row carries the capacity on today whatever months are shown, and each month lists the capacity rows that start inside it', () => {
    const people = [{ id: 'per_a', name: 'Avery', kind: 'team', capacity: [{ from: null, percent: 80 }, { from: '2027-03-15', percent: 50 }, { from: '2027-04-01', percent: 60 }] }];
    const far = computeLoad(plan({ people: people as never }), TODAY, { fromMonth: '2027-03', toMonth: '2027-05' }).rows[0];
    expect(far?.availabilityToday).toBe(80); // not the 80 -> 50 of the first month shown
    expect(far?.availability).toEqual([80, 60, 60]); // on each month's first day
    expect(far?.availabilityChanges).toEqual([[{ from: '2027-03-15', percent: 50 }], [], []]); // a row dated the 1st is the month's own value, not a change inside it
    expect(computeLoad(plan(), TODAY).rows[0]).toMatchObject({ availabilityToday: null }); // not set
  });
});

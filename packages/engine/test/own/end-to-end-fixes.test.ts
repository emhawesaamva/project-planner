import { describe, expect, it } from 'vitest';
import { computeLoad, computeSchedules, planHealth, scheduleNotes, sizeBreakdown, validate } from '../../src/index.ts';
import type { PlanCalcSnapshot } from '../../src/calc-types.ts';

// Owner decisions of 2026-12-20 from the end-to-end logic test (end-to-end-logic-test.md, section 10): OWN-D48 (capacity 0 and an inactive person),
// OWN-D49 (the load starts at the anchor), OWN-D50 (no entered size next to sized tasks), OWN-D51 (health noise removed), OWN-D52 (a quarter cell is its
// peak month). Synthetic data only; every expected value is derived by hand in the comment beside it. February 2027 has 20 working days (Mon Feb 1).
const SETTINGS = {
  fiscalYearStartMonth: 1, windowMonths: 12, loadBands: [0.75, 0.9, 1.1, 1.3, 1.5], dependencySoonDays: 30, staleDaysDefault: 30, peopleOrder: ['per_a', 'per_b'], horizonNotes: [],
  sizeBands: [{ size: 'XS', maxDays: 5 }, { size: 'S', maxDays: 15 }, { size: 'M', maxDays: 30 }, { size: 'L', maxDays: 60 }, { size: 'XL', maxDays: null }],
};
const project = (id: string, over: Record<string, unknown> = {}) => ({
  id, key: id.slice(4), title: id.slice(4).toUpperCase(), type: 'work', lifecycle: 'active', rank: 1, groupId: null, startDate: '2027-02-01', finishDate: null, sizeDays: 10, remainingDays: 10, epic: null, remainingAsOf: null, goalIds: [], visibility: 'normal', restrictedTo: [], brief: 'B', closure: null, nextMilestoneNumber: 9, ...over,
});
const person = (id: string, name: string, capacity: { from: string | null; percent: number | null }[] = [], over: Record<string, unknown> = {}) => ({ id, name, capacity, kind: 'team', ...over });
const asg = (id: string, projectId: string, personId: string, allocationPercent: number | null, sortOrder = 1) => ({ id, projectId, personId, allocationPercent, sortOrder });
const plan = (over: Partial<PlanCalcSnapshot> = {}): PlanCalcSnapshot => ({
  settings: SETTINGS as never, people: [person('per_a', 'Avery'), person('per_b', 'Blake')], events: [], projects: [project('prj_p')] as never,
  milestones: [], tasks: [], assignments: [asg('asg_a', 'prj_p', 'per_a', 100)], dependencies: [], waits: [], ...({ goals: [], groups: [] } as object), ...over,
}) as PlanCalcSnapshot;
const TODAY = '2027-01-15';
const RANGE = { fromMonth: '2027-01', toMonth: '2027-04' };
const row = (load: ReturnType<typeof computeLoad>, id: string) => load.rows.find((r) => r.personId === id);
const at = (load: ReturnType<typeof computeLoad>, ym: string): number => load.months.findIndex((m) => m.start.startsWith(ym));

describe('OWN-D48 capacity 0 and an inactive person', () => {
  it('a week at capacity 0 delivers nothing: the End date moves a week and the load skips the week', () => {
    // Avery 100% on P (10 days from Mon Feb 1), capacity 0 for Feb 8-12: Feb 1-5 deliver 5, Feb 8-12 nothing, Feb 16-19 and 22 the other 5 (Feb 15 is a holiday, OWN-D99): effort finish Mon Feb 22
    // (Fri Feb 12 without the week off). February: 10 active days of the 14 Avery is there (19 less the 5 off; owner 2026-12-30), 100 x 10 / 14 = 71.4%, 10 days of work; the 5 days off are counted with the paused days.
    const snapshot = plan({ people: [person('per_a', 'Avery', [{ from: null, percent: 100 }, { from: '2027-02-08', percent: 0 }, { from: '2027-02-15', percent: 100 }])] });
    expect(computeSchedules(snapshot, TODAY)['prj_p']).toMatchObject({ effortFinish: '2027-02-22', finish: '2027-02-22' });
    const load = computeLoad(snapshot, TODAY, RANGE);
    const feb = at(load, '2027-02');
    expect(row(load, 'per_a')?.allocated[feb]).toBeCloseTo((100 * 10) / 14, 9);
    expect(row(load, 'per_a')?.workDays[feb]).toBeCloseTo(10, 9);
    expect(load.pauses.filter((p) => p.key === 'per_a' && p.monthIndex === load.months[feb]?.index).reduce((sum, p) => sum + p.pausedDays, 0)).toBe(5);
    expect(validate({ ...snapshot, users: [] } as never, TODAY).errors.map((issue) => issue.code)).not.toContain('capacity.percent_range');
  });

  it('capacity 0 from a date on (the person leaves): no work after it, the work cannot finish, and the month reads as not available', () => {
    // Avery leaves on Feb 8: Feb 1-5 deliver 5 of 10 days and nothing ever after: the walk finds no finish within the horizon (beyond-horizon).
    // March has 0 available days for Avery (capacity 0 on every working day).
    const snapshot = plan({ people: [person('per_a', 'Avery', [{ from: null, percent: 100 }, { from: '2027-02-08', percent: 0 }])] });
    expect(computeSchedules(snapshot, TODAY)['prj_p']).toMatchObject({ state: 'beyond-horizon', finish: null });
    const load = computeLoad(snapshot, TODAY, RANGE);
    const mar = at(load, '2027-03');
    expect(row(load, 'per_a')?.availableDays[mar]).toBe(0);
    expect(row(load, 'per_a')?.allocated[mar]).toBe(0);
    expect(row(load, 'per_a')?.workDays[mar]).toBe(0);
  });

  it('an inactive person delivers no work, has no load row and is not active in the sizing', () => {
    // Avery (100%) is inactive and Blake holds 50% at 100%: the rate is Blake's 0.5 alone, 10 days take 20 working days: Feb 1 .. Mar 1 (Feb 15 is a holiday)
    const withBlake = plan({ people: [person('per_a', 'Avery', [], { active: false }), person('per_b', 'Blake')], assignments: [asg('asg_a', 'prj_p', 'per_a', 100), asg('asg_b', 'prj_p', 'per_b', 50, 2)] });
    expect(computeSchedules(withBlake, TODAY)['prj_p']).toMatchObject({ ratePerDay: 0.5, effortFinish: '2027-03-01' });
    const load = computeLoad(withBlake, TODAY, RANGE);
    expect(load.rows.map((r) => r.personId)).toEqual(['per_b']);
    const sizing = sizeBreakdown(withBlake, TODAY, 'prj_p');
    expect(sizing?.assignments.find((a) => a.personId === 'per_a')).toMatchObject({ activeOnAnchor: false, ratePerDay: 0 });
    // alone on the project, the inactive person leaves it with no allocation: no schedule, missing allocation
    const alone = plan({ people: [person('per_a', 'Avery', [], { active: false })] });
    expect(computeSchedules(alone, TODAY)['prj_p']).toMatchObject({ state: 'unscheduled', missing: ['allocation'] });
  });
});

describe('OWN-D49 the load starts at the anchor', () => {
  it('a project that started before today carries nothing on the days already gone', () => {
    // P started Mon Jan 4 with 20 days, 5 remain at Avery 100%, today Fri Jan 15: Jan 15, 19, 20, 21, 22 (Jan 18 is a holiday, OWN-D99) carry the 5 days; Jan 4-14 carry nothing.
    // January: 100 x 5 / 19 = 26.315789% and 5 days (before: 13 days, 68.4%).
    const snapshot = plan({ projects: [project('prj_p', { startDate: '2027-01-04', sizeDays: 20, remainingDays: 5 })] as never });
    const load = computeLoad(snapshot, TODAY, RANGE);
    const jan = at(load, '2027-01');
    expect(row(load, 'per_a')?.workDays[jan]).toBeCloseTo(5, 9);
    expect(row(load, 'per_a')?.allocated[jan]).toBeCloseTo((100 * 5) / 19, 9);
  });
});

describe('OWN-D50 no entered size next to sized tasks', () => {
  it('a project with an entered size and a task that carries days is refused with project.size_from_tasks; with no sized task it is valid', () => {
    const task = (effortDays: number | null) => ({ id: 'tsk_1', projectId: 'prj_p', name: 'T', effortDays, milestoneId: null, status: 'not-started', actualFinish: null, sortOrder: 1 });
    const base = { users: [], redirects: [] };
    const sized = validate({ ...plan({ tasks: [task(3)] as never }), ...base } as never, TODAY);
    expect(sized.errors.filter((issue) => issue.code === 'project.size_from_tasks').map((issue) => issue.message)).toEqual(['The size comes from the task days (3 days); remove the days from every task to enter a size.']);
    const unsized = validate({ ...plan({ tasks: [task(null)] as never }), ...base } as never, TODAY);
    expect(unsized.errors.map((issue) => issue.code)).not.toContain('project.size_from_tasks');
    const cleared = validate({ ...plan({ projects: [project('prj_p', { sizeDays: null, remainingDays: null })] as never, tasks: [task(3)] as never }), ...base } as never, TODAY);
    expect(cleared.errors.map((issue) => issue.code)).not.toContain('project.size_from_tasks');
    expect([...sized.warnings, ...unsized.warnings].map((issue) => issue.code)).not.toContain('project.size_ignored_tasks');
  });
});

describe('OWN-D51 the health noise is gone', () => {
  it('five checks remain, and none of the retired findings is reported', () => {
    // P: entered size never confirmed (was stale), no epic (was external_ref), a done task with no days (was task.unsized), a dependency with no owner
    // (was dependency.no_owner), and a plan that ends in February (was plan.horizon_empty for the later months); Avery's capacity is not set (was
    // person.capacity_not_set in validation).
    const snapshot = plan({
      projects: [project('prj_p', { sizeDays: null, remainingDays: null })] as never,
      tasks: [{ id: 'tsk_1', projectId: 'prj_p', name: 'Done without days', effortDays: null, milestoneId: null, status: 'done', actualFinish: '2027-01-10', sortOrder: 1 }, { id: 'tsk_2', projectId: 'prj_p', name: 'Work', effortDays: 10, milestoneId: null, status: 'not-started', actualFinish: null, sortOrder: 2 }] as never,
      dependencies: [{ id: 'dep_1', projectId: 'prj_p', milestoneId: null, type: 'decision', title: 'Pick a vendor', target: null, eventId: null, ownerId: null, ownerText: null, needBy: '2027-03-01', window: null, status: 'open', resolvedOn: null, sortOrder: 1 }] as never,
    });
    const report = planHealth(snapshot, TODAY);
    expect(report.checks.map((check) => check.id)).toEqual(['schedulable', 'past_dates', 'done', 'dependencies', 'load']);
    const codes = report.checks.flatMap((check) => check.findings.map((finding) => finding.code));
    for (const retired of ['task.unsized', 'dependency.no_owner', 'plan.horizon_empty', 'project.remaining_stale', 'project.no_external_ref']) expect(codes).not.toContain(retired);
    const issues = validate({ ...snapshot, users: [], redirects: [] } as never, TODAY);
    expect([...issues.warnings, ...issues.errors].map((issue) => issue.code).filter((code) => code.startsWith('person.capacity'))).toEqual([]);
    // an open task with no days still counts
    const open = planHealth({ ...snapshot, tasks: [{ ...(snapshot.tasks[0] as object), status: 'not-started' }, snapshot.tasks[1]] as never }, TODAY);
    expect(open.checks.find((check) => check.id === 'schedulable')?.findings.map((finding) => finding.code)).toEqual(['task.unsized']);
  });

  it('a past milestone before the project start is reported as past, not as outside the dates; an upcoming one before the start still is', () => {
    // P starts Feb 1, today Jan 15. Milestone 1 dated Jan 11 (past, before the start): past_not_done only. Milestone 2 dated Jan 25 (upcoming, before the start): outside.
    const ms = (id: string, number: number, date: string) => ({ id, projectId: 'prj_p', kind: 'milestone', number, name: `M${number}`, date, deadlineType: null, status: 'upcoming' });
    const snapshot = plan({ milestones: [ms('mil_1', 1, '2027-01-11'), ms('mil_2', 2, '2027-01-25')] as never });
    const notes = scheduleNotes(snapshot, TODAY);
    expect(notes.filter((n) => n.milestoneId === 'mil_1').map((n) => n.code)).toEqual(['milestone.past_not_done']);
    expect(notes.filter((n) => n.milestoneId === 'mil_2').map((n) => n.code)).toEqual(['milestone.outside_project_dates']);
  });
});

describe('OWN-D52 a quarter cell is its peak month', () => {
  it('150% in January and about 50% in February and March reads 150% over-allocated for the quarter (the average was 85%)', () => {
    // Today Jan 1, both projects start Mon Jan 4 (all 19 working days of January, OWN-D99). Big: 1000 days, Avery 50%: 50 in January,
    // February and March. Small: 20 days at Avery 100%, Jan 4 .. Feb 1: 100 in January, 100 x 1 / 19 = 5.263 in February. January 150, February 55.263, March 50.
    // Q1 (Jan-Mar, fiscal year starting in January): the peak 150 (band critical: from 150), over-allocated. The average would be 85.09.
    const snapshot = plan({
      projects: [project('prj_big', { startDate: '2027-01-04', sizeDays: 1000, remainingDays: null }), project('prj_small', { startDate: '2027-01-04', sizeDays: 20, remainingDays: null, rank: 2 })] as never,
      assignments: [asg('asg_big', 'prj_big', 'per_a', 50), asg('asg_small', 'prj_small', 'per_a', 100, 2)],
    });
    const load = computeLoad(snapshot, '2027-01-01', { fromMonth: '2027-01', toMonth: '2027-03' });
    const avery = row(load, 'per_a');
    expect(avery?.allocated[0]).toBeCloseTo(150, 9);
    expect(avery?.allocated[1]).toBeCloseTo(50 + 100 / 19, 9);
    expect(avery?.allocated[2]).toBeCloseTo(50, 9);
    expect(avery?.qAllocated[0]).toBeCloseTo(150, 9);
    expect(avery?.qCell[0]).toBe('150.0%');
    expect(avery?.qBand[0]).toBe('critical');
    expect(avery?.qOver[0]).toBe(true);
    // the team's quarter work days stay a sum: January 19 x 0.5 + 19 + February 19 x 0.5 + 1 + March 11.5 (23 working days x 0.5)
    expect(load.teamQ[0]).toBeCloseTo(9.5 + 19 + 9.5 + 1 + 11.5, 9);
  });
});

// REL-138 (OWN-D63): planner journeys over the dependency tracker. Project P waits on project U. Today is Mon 2026-12-21.
import { describe, expect, it } from 'vitest';
import { dependencyTracker } from '../../src/index.ts';
import { dependencyDeliveries } from '../../src/internal.ts';
import type { PlanCalcSnapshot } from '../../src/calc-types.ts';

const SETTINGS = {
  fiscalYearStartMonth: 1, windowMonths: 12, loadBands: [0.75, 0.9, 1.1, 1.3, 1.5], dependencySoonDays: 30, staleDaysDefault: 30, peopleOrder: ['per_a'], horizonNotes: [],
  sizeBands: [{ size: 'XS', maxDays: 5 }, { size: 'S', maxDays: 15 }, { size: 'M', maxDays: 30 }, { size: 'L', maxDays: 60 }, { size: 'XL', maxDays: null }],
};
const project = (id: string, over: Record<string, unknown> = {}) => ({ id, key: id.slice(4), title: id.slice(4).toUpperCase(), type: 'work', lifecycle: 'active', rank: 1, groupId: null, startDate: '2027-01-04', finishDate: null, sizeDays: null, remainingDays: null, closure: null, goalIds: [], brief: 'B', ...over });
const dep = (over: Record<string, unknown> = {}) => ({ id: 'dep_1', projectId: 'prj_p', type: 'project', title: 'U delivers', status: 'open', target: { projectId: 'prj_u', milestoneId: null }, milestoneId: null, needBy: null, eventId: null, window: null, ownerId: null, ownerText: null, sortOrder: 1, ...over });
const plan = (over: Partial<PlanCalcSnapshot> = {}): PlanCalcSnapshot => ({
  settings: SETTINGS as never, people: [{ id: 'per_a', name: 'Avery', capacity: [], kind: 'team' }], events: [],
  projects: [project('prj_p'), project('prj_u', { startDate: '2026-12-21' })] as never, milestones: [],
  tasks: [{ id: 'tsk_u', projectId: 'prj_u', name: 'u', effortDays: 10, status: 'not-started', actualFinish: null, sortOrder: 1, milestoneId: 'mil_u' }],
  assignments: [{ id: 'asg_u', projectId: 'prj_u', personId: 'per_a', allocationPercent: 50, sortOrder: 1 }],
  dependencies: [dep()] as never, waits: [], ...({ goals: [], groups: [] } as object), ...over,
}) as PlanCalcSnapshot;
const TODAY = '2026-12-21';
const rowOf = (snapshot: PlanCalcSnapshot) => dependencyTracker(snapshot, TODAY).groups.flatMap((g) => g.rows)[0];
const msU = (date: string, status = 'upcoming') => ({ id: 'mil_u', projectId: 'prj_u', kind: 'milestone', number: 1, name: 'U1', date, deadlineType: null, status });

describe('UC-19 the project a row waits on leaves the plan', () => {
  it('UC-19-AC-01 [unit] the row says the project is cancelled or deferred, not that the plan does not have it', () => {
    expect(rowOf(plan({ projects: [project('prj_p'), project('prj_u', { lifecycle: 'cancelled' })] as never }))?.notes).toEqual(['U is cancelled']);
    expect(rowOf(plan({ projects: [project('prj_p'), project('prj_u', { lifecycle: 'deferred' })] as never }))?.notes).toEqual(['U is deferred']);
  });
});

describe('UC-22 a dependency on a milestone that cannot arrive on its date', () => {
  // U: 10 days at 50% from Mon 12/21 = 20 working days: its task end date is Fri 2027-01-15
  it('UC-22-AC-01 [unit] an overdue milestone is said to be overdue; one whose tasks end after the need date lands late; an undated row says when it arrives', () => {
    const target = { projectId: 'prj_u', milestoneId: 'mil_u' };
    // needed 2/1, target milestone dated 12/4 and not done: it cannot be delivered before its tasks end 1/20, which is in time, but it is overdue
    const overdue = rowOf(plan({ milestones: [msU('2026-12-04')] as never, dependencies: [dep({ target, needBy: '2027-02-01' })] as never }));
    expect(overdue).toMatchObject({ landsLate: false, notes: ['U milestone 1 was due 2026-12-04 and is not done'] });
    // needed 1/8: the milestone says 1/6, its tasks end 1/20
    const late = rowOf(plan({ milestones: [msU('2027-01-06')] as never, dependencies: [dep({ target, needBy: '2027-01-08' })] as never }));
    expect(late).toMatchObject({ landsLate: true, notes: ['Lands late for P: U milestone 1 is dated 2027-01-06 and cannot be done before 2027-01-20'] });
    // in time and reachable: nothing is said
    expect(rowOf(plan({ milestones: [msU('2027-01-20')] as never, dependencies: [dep({ target, needBy: '2027-01-20' })] as never }))).toMatchObject({ landsLate: false, notes: [] });
    // done: the row closes, whatever the dates
    expect(rowOf(plan({ milestones: [msU('2026-12-04', 'done')] as never, dependencies: [dep({ target, needBy: '2027-02-01' })] as never }))?.close).toBe('U milestone 1 is done');
    // no needed-by date: P starts 1/4 and U's milestone arrives 1/20
    const undated = rowOf(plan({ milestones: [msU('2027-01-20')] as never, dependencies: [dep({ target })] as never }));
    expect(undated).toMatchObject({ need: null, landsLate: false, notes: ['No needed-by date: U milestone 1 is due 2027-01-20, after P starts (2027-01-04)'] });
  });
});

describe('OWN-D67 a needed-by date earlier than the milestone the dependency is tied to', () => {
  it('OWN-D67-AC-02 [unit] the row says so; a date equal to the milestone, or no entered date, says nothing', () => {
    const own = { id: 'mil_p', projectId: 'prj_p', kind: 'milestone', number: 2, name: 'P2', date: '2027-03-01', deadlineType: null, status: 'upcoming' };
    const tied = (needBy: string | null) => rowOf(plan({ projects: [project('prj_p')] as never, tasks: [], assignments: [], milestones: [own] as never, dependencies: [dep({ type: 'vendor', target: null, milestoneId: 'mil_p', needBy })] as never }));
    expect(tied('2027-02-01')).toMatchObject({ need: '2027-02-01', notes: ['P: needed by 2027-02-01, before milestone 2 (2027-03-01)'] });
    expect(tied('2027-03-01')?.notes).toEqual([]);
    expect(tied(null)).toMatchObject({ need: '2027-03-01', notes: [] });
  });
});

describe('OWN-D150 (b) what a dependency on a project waits for, and when it is delivered', () => {
  const target = { projectId: 'prj_u', milestoneId: 'mil_u' };
  it('OWN-D150-AC-03 [unit] a milestone is delivered on its date, never before its tasks can finish; a project on its End date; a done milestone, a vendor and a project outside the plan deliver nothing', () => {
    // U: 10 days at 50% from Mon 12/21: the tasks end, and the project ends, on Wed 2027-01-20 (12/25, 1/1 and 1/18 are holidays)
    expect(dependencyDeliveries(plan({ milestones: [msU('2027-02-01')] as never, dependencies: [dep({ target, needBy: '2027-01-08' })] as never }), TODAY))
      .toEqual([{ dependencyId: 'dep_1', projectId: 'prj_p', projectName: 'P', title: 'U delivers', waitsOn: 'U milestone 1', delivers: '2027-02-01', need: '2027-01-08' }]);
    expect(dependencyDeliveries(plan({ milestones: [msU('2027-01-06')] as never, dependencies: [dep({ target })] as never }), TODAY)[0]).toMatchObject({ delivers: '2027-01-20', need: null });
    expect(dependencyDeliveries(plan(), TODAY)).toEqual([{ dependencyId: 'dep_1', projectId: 'prj_p', projectName: 'P', title: 'U delivers', waitsOn: 'U', delivers: '2027-01-20', need: null }]);
    expect(dependencyDeliveries(plan({ milestones: [msU('2026-12-04', 'done')] as never, dependencies: [dep({ target })] as never }), TODAY)).toEqual([]);
    expect(dependencyDeliveries(plan({ dependencies: [dep({ type: 'vendor', target: null })] as never }), TODAY)).toEqual([]);
    expect(dependencyDeliveries(plan({ projects: [project('prj_p'), project('prj_u', { lifecycle: 'cancelled' })] as never }), TODAY)).toEqual([]);
    expect(dependencyDeliveries(plan({ dependencies: [dep({ status: 'resolved' })] as never }), TODAY)).toEqual([]);
  });
  it('OWN-D150-AC-04 [unit] the visibility of the tracker holds: no row of a hidden project, and none that waits on a hidden one', () => {
    expect(dependencyDeliveries(plan(), TODAY, { hiddenProjectIds: ['prj_p'] })).toEqual([]);
    expect(dependencyDeliveries(plan(), TODAY, { hiddenProjectIds: ['prj_u'] })).toEqual([]);
    expect(dependencyDeliveries(plan(), TODAY, { projectIds: ['prj_u'] })).toEqual([]);
    expect(dependencyDeliveries(plan(), TODAY, { projectIds: ['prj_p'] })).toHaveLength(1);
  });
});

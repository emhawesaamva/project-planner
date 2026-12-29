// OWN-D122 (2026-12-26): a consultant is counted as a team member; an assignment of a stakeholder counts for nothing. Synthetic data; February 2027 starts on a Monday.
import { describe, expect, it } from 'vitest';
import { computeLoad, computeSchedules, planHealth, scheduleNotes, sizeBreakdown, validate } from '../../src/index.ts';
import { countsForNothing, milestonePlannedDates, milestoneTaskEnds } from '../../src/internal.ts';
import type { PlanCalcSnapshot } from '../../src/calc-types.ts';

const TODAY = '2027-01-15';
const project = (id: string, over: Record<string, unknown> = {}) => ({
  id, key: id.slice(4), title: id.slice(4).toUpperCase(), type: 'work', lifecycle: 'active', rank: 1, groupId: null, startDate: '2027-02-01', finishDate: null, sizeDays: null, remainingDays: null,
  epic: null, remainingAsOf: null, goalIds: [], visibility: 'normal', restrictedTo: [], brief: 'B', closure: null, nextMilestoneNumber: 9, ...over,
});
const person = (id: string, kind: string, over: Record<string, unknown> = {}) => ({ id, name: `Person ${id}`, kind, capacity: [{ from: null, percent: 80 }, { from: '2027-02-10', percent: 50 }], ...over });
const asg = (id: string, projectId: string, personId: string, allocationPercent: number | null, sortOrder: number) => ({ id, projectId, personId, allocationPercent, sortOrder });
/** A project with tasks and an undated milestone, one with an entered size, an event, and one that only `per_x` is on. */
const plan = (kind: string, extra: ReturnType<typeof asg>[]): PlanCalcSnapshot => ({
  settings: {
    fiscalYearStartMonth: 1, windowMonths: 12, loadBands: [0.75, 0.9, 1.1, 1.3, 1.5], dependencySoonDays: 30, staleDaysDefault: 30, peopleOrder: ['per_x', 'per_a'], horizonNotes: [],
    sizeBands: [{ size: 'XS', maxDays: 5 }, { size: 'S', maxDays: 15 }, { size: 'M', maxDays: 30 }, { size: 'L', maxDays: 60 }, { size: 'XL', maxDays: null }],
  },
  people: [person('per_a', 'team'), person('per_x', kind, kind === 'stakeholder' ? { capacity: [] } : {})], events: [], goals: [], groups: [],
  projects: [project('prj_tasks'), project('prj_sized', { sizeDays: 12, remainingDays: 9 }), project('prj_event', { type: 'event', finishDate: '2027-03-31' }), project('prj_only', { sizeDays: 5, remainingDays: 5 })],
  milestones: [{ id: 'mil_1', projectId: 'prj_tasks', kind: 'milestone', number: 1, name: 'One', date: null, deadlineType: null, status: 'upcoming' }],
  tasks: [{ id: 'tsk_1', projectId: 'prj_tasks', name: 'T', effortDays: 6, status: 'not-started', milestoneId: 'mil_1', actualFinish: null, sortOrder: 1 }],
  assignments: [asg('asg_1', 'prj_tasks', 'per_a', 60, 1), asg('asg_2', 'prj_sized', 'per_a', 30, 1), asg('asg_3', 'prj_event', 'per_a', 20, 1), ...extra],
  dependencies: [], waits: [],
}) as unknown as PlanCalcSnapshot;
const onAll = (pct: number | null) => [asg('asg_x1', 'prj_tasks', 'per_x', pct, 2), asg('asg_x2', 'prj_sized', 'per_x', pct, 2), asg('asg_x3', 'prj_event', 'per_x', pct, 2), asg('asg_x4', 'prj_only', 'per_x', pct, 1)];
const results = (s: PlanCalcSnapshot) => ({
  schedules: computeSchedules(s, TODAY), load: computeLoad(s, TODAY), notes: scheduleNotes(s, TODAY), health: planHealth(s, TODAY),
  ends: milestoneTaskEnds(s, TODAY, 'prj_tasks'), planned: milestonePlannedDates(s, TODAY, 'prj_tasks'),
});

describe('OWN-D122 a stakeholder counts for nothing', () => {
  it('OWN-D122-AC-03 [unit] the plan with a stakeholder on every project equals the plan without them: schedules, milestone dates, load, notes and health, whatever the allocation', () => {
    const without = results(plan('stakeholder', []));
    for (const pct of [null, 0, 40, 100]) expect(results(plan('stakeholder', onAll(pct))), String(pct)).toEqual(without);
    // the comparison is a real one: a team member in the same place moves the End dates and has a load row
    const team = results(plan('team', onAll(100)));
    expect(team.schedules['prj_tasks']?.finish).not.toBe(without.schedules['prj_tasks']?.finish);
    expect(team.load.rows.map((r) => r.personId)).toEqual(['per_x', 'per_a']);
    expect(without.load.rows.map((r) => r.personId)).toEqual(['per_a']);
  });

  it('OWN-D122-AC-03 [unit] a project only a stakeholder is on has no allocation; the size breakdown lists the person with nothing; capacity rows left on a stakeholder change nothing', () => {
    const s = plan('stakeholder', onAll(100));
    expect(computeSchedules(s, TODAY)['prj_only']).toMatchObject({ state: 'unscheduled', missing: ['allocation'], ratePerDay: 0 });
    const load = computeLoad(s, TODAY);
    expect(load.unownedProjectIds).toEqual(['prj_only']);
    expect(load.contributions.some((c) => c.key === 'per_x')).toBe(false);
    expect(load.overAllocated).toEqual([]);
    expect(computeLoad(s, TODAY, { personKinds: ['stakeholder'] }).rows).toEqual([]);
    const sizing = sizeBreakdown(s, TODAY, 'prj_tasks');
    expect(sizing?.assignments.find((a) => a.personId === 'per_x')).toMatchObject({ allocationPercent: 100, availability: 0, availabilitySet: false, ratePerDay: 0, activeOnAnchor: false });
    const alone = sizeBreakdown(plan('stakeholder', []), TODAY, 'prj_tasks');
    expect({ ...sizing, assignments: null }).toEqual({ ...alone, assignments: null }); // the day the rate changes is Avery's alone
    const withRows = { ...s, people: s.people.map((p) => (p.id === 'per_x' ? { ...p, capacity: [{ from: null, percent: 100 }, { from: '2027-02-03', percent: 10 }] } : p)) };
    expect(results(withRows)).toEqual(results(s));
    expect(validate(withRows as never, TODAY).errors.map((e) => e.code)).toEqual(['person.stakeholder_capacity']);
  });

  it('OWN-D151-AC-01 [unit] a stakeholder on every project, with or without an allocation, raises no warning and nothing names them', () => {
    const quiet = validate(plan('stakeholder', []) as never, TODAY);
    for (const pct of [null, 0, 40, 100]) {
      const found = validate(plan('stakeholder', onAll(pct)) as never, TODAY);
      expect(found.warnings.filter((w) => w.entity === 'assignments'), String(pct)).toEqual([]);
      expect(JSON.stringify(found), String(pct)).not.toContain('stakeholder');
      // what is said of the projects is what is said without them, but for the one project that now has an assignment
      expect(found.errors, String(pct)).toEqual(quiet.errors);
      expect(found.warnings.filter((w) => w.code !== 'project.no_assignments'), String(pct)).toEqual(quiet.warnings.filter((w) => w.code !== 'project.no_assignments'));
    }
  });

  it('OWN-D122-AC-04 [unit] a consultant equals a team member in every result, over-allocation included', () => {
    const team = results(plan('team', onAll(100)));
    expect(team.load.overAllocated).toContain('per_x');
    expect(results(plan('consultant', onAll(100)))).toEqual(team);
    expect(sizeBreakdown(plan('consultant', onAll(40)), TODAY, 'prj_tasks')).toEqual(sizeBreakdown(plan('team', onAll(40)), TODAY, 'prj_tasks'));
    expect(validate(plan('consultant', onAll(40)) as never, TODAY).warnings).toEqual(validate(plan('team', onAll(40)) as never, TODAY).warnings);
    expect(['team', 'consultant', 'placeholder', 'project-manager', 'stakeholder'].filter((kind) => countsForNothing({ kind }))).toEqual(['stakeholder']);
    expect(countsForNothing({ kind: 'team', active: false })).toBe(true);
  });
});

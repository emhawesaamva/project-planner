import { describe, expect, it } from 'vitest';
import { computeLoad, computeSchedules, loadBand, planHealth, scheduleNotes, sizeBreakdown } from '../../src/index.ts';
import { isOverAllocated } from '../../src/load.ts';
import { validateAssignment } from '../../src/links.ts';
import type { PlanCalcSnapshot } from '../../src/calc-types.ts';

// Owner decisions of 2026-12-22: OWN-D74 (over-allocated means over 110 %, with the 0.05 points of tolerance as before) and OWN-D73 (the person kind `project-manager`:
// every cell of the row is light, never over-allocated, all figures unchanged). Synthetic data only. An event carries its allocations on every one of its days, so two
// events over whole months give exact percentages: per_m holds 100 + `second` in January and February 2027, and 50 on the work project P from Mon Mar 1.
const SETTINGS = {
  fiscalYearStartMonth: 1, windowMonths: 12, loadBands: [0.75, 0.9, 1.1, 1.3, 1.5], dependencySoonDays: 30, staleDaysDefault: 30, peopleOrder: [], horizonNotes: [],
  sizeBands: [{ size: 'XS', maxDays: 5 }, { size: 'S', maxDays: 15 }, { size: 'M', maxDays: 30 }, { size: 'L', maxDays: 60 }, { size: 'XL', maxDays: null }],
};
const project = (id: string, rank: number, over: Record<string, unknown>) => ({
  id, key: id.slice(4), title: id.slice(4).toUpperCase(), type: 'event', lifecycle: 'active', rank, groupId: null, startDate: '2027-01-01', finishDate: '2027-02-28', sizeDays: null, remainingDays: null, epic: null,
  remainingAsOf: null, goalIds: [], visibility: 'normal', restrictedTo: [], brief: 'B', closure: null, nextMilestoneNumber: 9, ...over,
});
const asg = (id: string, projectId: string, personId: string, allocationPercent: number) => ({ id, projectId, personId, allocationPercent, sortOrder: 1 });
const plan = (kind: string, second: number, loadBands: readonly number[] = SETTINGS.loadBands): PlanCalcSnapshot => ({
  settings: { ...SETTINGS, loadBands }, events: [], milestones: [], tasks: [], dependencies: [], waits: [], goals: [], groups: [],
  people: [{ id: 'per_m', name: 'Morgan', kind, capacity: [{ from: null, percent: 80 }] }, { id: 'per_t', name: 'Taylor', kind: 'team', capacity: [] }],
  projects: [project('prj_one', 1, {}), project('prj_two', 2, {}), project('prj_p', 3, { type: 'work', startDate: '2027-03-01', finishDate: null, sizeDays: 12 })],
  assignments: [asg('asg_1', 'prj_one', 'per_m', 100), asg('asg_2', 'prj_two', 'per_m', second), asg('asg_3', 'prj_p', 'per_m', 50), asg('asg_4', 'prj_p', 'per_t', 50)],
}) as unknown as PlanCalcSnapshot;
const TODAY = '2026-12-04';
const OVER = 'person.over_allocated';
const morgan = (load: ReturnType<typeof computeLoad>) => {
  const row = load.rows.find((r) => r.personId === 'per_m');
  if (!row) throw new Error('no row');
  return row;
};
const notes = (snapshot: PlanCalcSnapshot) => scheduleNotes(snapshot, TODAY).filter((n) => n.code === OVER);
const loadCheck = (snapshot: PlanCalcSnapshot) => planHealth(snapshot, TODAY).checks.find((c) => c.id === 'load');

describe('OWN-D74 over-allocated means over 110 %', () => {
  it('OWN-D74 [unit] the limit is above 110.05; at the default bands a person is over-allocated exactly when the cell is heavy or worse, for every hundredth of a point from 0 to 200', () => {
    expect([100, 100.06, 105, 110, 110.0499, 110.05].map(isOverAllocated)).toEqual([false, false, false, false, false, false]);
    expect([110.0501, 110.06, 111, 160].map(isOverAllocated)).toEqual([true, true, true, true]);
    for (let n = 0; n <= 20_000; n += 1) {
      const allocated = n / 100;
      if (isOverAllocated(allocated) !== ['heavy', 'over', 'critical'].includes(loadBand(allocated / 100, SETTINGS.loadBands))) throw new Error(`the limit and the bands disagree at ${allocated}`);
    }
  });

  it('OWN-D74 [unit] 105 and 110 raise nothing in the load, the schedule notes or the health; 112 does, and the words say 110%', () => {
    for (const second of [5, 10]) {
      const snapshot = plan('team', second);
      const load = computeLoad(snapshot, TODAY);
      expect(morgan(load).allocated[1]).toBeCloseTo(100 + second, 9);
      expect([...morgan(load).over, ...morgan(load).qOver]).not.toContain(true);
      expect(load.overAllocated).toEqual([]);
      expect(notes(snapshot)).toEqual([]);
      expect(loadCheck(snapshot)).toMatchObject({ status: 'pass', label: 'Allocation within 110%' });
    }
    const snapshot = plan('team', 12);
    expect(computeLoad(snapshot, TODAY).overAllocated).toEqual(['per_m']);
    expect(notes(snapshot).map((n) => n.text)).toEqual(['Morgan is allocated over 110% in Jan 27, Feb 27 (peak 112.0%)']);
    expect(loadCheck(snapshot)?.findings.map((f) => f.message)).toEqual(['Morgan is allocated over 110% in Jan 27, Feb 27 (peak 112.0%)']);
  });

  it('OWN-D74 [unit] the limit is fixed: other load bands change the colour and never who is over-allocated', () => {
    const wide = [1.2, 1.3, 1.4, 1.5, 1.6];
    expect(morgan(computeLoad(plan('team', 12, wide), TODAY))).toMatchObject({ over: expect.arrayContaining([true]) });
    expect(morgan(computeLoad(plan('team', 12, wide), TODAY)).band[1]).toBe('light');
    expect(computeLoad(plan('team', 8, [0.1, 0.2, 0.3, 0.4, 0.5]), TODAY).overAllocated).toEqual([]);
  });
});

describe('OWN-D73 the kind project-manager', () => {
  it('OWN-D73 [unit] every month and quarter of the row is light, empty months too, and none is over-allocated at 160 %; no list, note or finding names the person; the row shows with no filter', () => {
    const snapshot = plan('project-manager', 60);
    const load = computeLoad(snapshot, TODAY);
    const row = morgan(load);
    expect(row.allocated[1]).toBeCloseTo(160, 9);
    expect(row.cell.slice(0, 2)).toEqual(['—', '160.0%']); // December: no assignment
    expect(new Set(row.band)).toEqual(new Set(['light']));
    expect(row.band).toHaveLength(load.months.length);
    expect(new Set(row.qBand)).toEqual(new Set(['light']));
    expect([...row.over, ...row.qOver]).not.toContain(true);
    expect(load.overAllocated).toEqual([]);
    expect(notes(snapshot)).toEqual([]);
    expect(loadCheck(snapshot)).toMatchObject({ status: 'pass', findings: [] });
    // the filter names the kind like any other
    expect(computeLoad(snapshot, TODAY, { personKinds: ['project-manager'] }).rows.map((r) => r.personId)).toEqual(['per_m']);
    const team = computeLoad(snapshot, TODAY, { personKinds: ['team'] });
    expect(team.rows.map((r) => r.personId)).toEqual(['per_t']);
    expect(team.team).toEqual(load.team); // BR-LOAD-8
  });

  it('OWN-D73 [unit] team to project-manager moves no date and no number: schedules, sizing and the load are identical except band, qBand, over, qOver and overAllocated', () => {
    const was = plan('team', 60);
    const now = plan('project-manager', 60);
    expect(computeSchedules(now, TODAY)).toEqual(computeSchedules(was, TODAY));
    expect(computeSchedules(now, TODAY)['prj_p']?.state).toBe('scheduled');
    expect(sizeBreakdown(now, 'prj_p', TODAY)).toEqual(sizeBreakdown(was, 'prj_p', TODAY));
    const before = computeLoad(was, TODAY);
    const after = computeLoad(now, TODAY);
    expect(before.overAllocated).toEqual(['per_m']); // the exceptions are real
    const bare = (load: ReturnType<typeof computeLoad>) => ({ ...load, overAllocated: null, rows: load.rows.map((r) => ({ ...r, band: null, qBand: null, over: null, qOver: null })) });
    expect(bare(after)).toEqual(bare(before));
    // everyone else's row is untouched, bands included
    expect(after.rows.find((r) => r.personId === 'per_t')).toEqual(before.rows.find((r) => r.personId === 'per_t'));
    // every other note and finding is the same
    const rest = (s: PlanCalcSnapshot) => scheduleNotes(s, TODAY).filter((n) => n.code !== OVER);
    expect(rest(now)).toEqual(rest(was));
  });

  it('OWN-D73 [unit] an allocation held by a project manager raises no warning; nor does one held by a stakeholder (OWN-D151) or a consultant', () => {
    const codes = (personKind: string) => validateAssignment({ id: 'asg_1', projectId: 'prj_p', personId: 'per_m', allocationPercent: 50 } as never, { personKind, siblings: [] }).map((i) => i.code);
    expect(codes('project-manager')).toEqual([]);
    expect(codes('stakeholder')).toEqual([]); // OWN-D151 (before, OWN-D122: assignment.person_stakeholder)
    expect(codes('consultant')).toEqual([]);
  });
});

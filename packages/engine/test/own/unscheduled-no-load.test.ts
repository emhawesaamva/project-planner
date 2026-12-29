// OWN-D97 (owner, 2026-12-23): "an unsized project adds no load." It supersedes UC-14's "counted with no end". Synthetic data; today is Mon 2026-12-21.
import { describe, expect, it } from 'vitest';
import { computeLoad, computeSchedules, planHealth, scheduleNotes } from '../../src/index.ts';
import type { PlanCalcSnapshot } from '../../src/calc-types.ts';

const TODAY = '2026-12-21';
const RANGE = { fromMonth: '2026-12', toMonth: '2027-06' };
const SETTINGS = {
  fiscalYearStartMonth: 1, windowMonths: 12, loadBands: [0.75, 0.9, 1.1, 1.3, 1.5], dependencySoonDays: 30, staleDaysDefault: 30, peopleOrder: ['per_a'], horizonNotes: [],
  sizeBands: [{ size: 'XS', maxDays: 5 }, { size: 'S', maxDays: 15 }, { size: 'M', maxDays: 30 }, { size: 'L', maxDays: 60 }, { size: 'XL', maxDays: null }],
};
const project = (id: string, over: Record<string, unknown> = {}) => ({ id, key: id, title: id, type: 'work', lifecycle: 'active', rank: 1, groupId: null, startDate: '2026-12-21', finishDate: null, sizeDays: null, remainingDays: null, closure: null, goalIds: [], brief: 'B', ...over });
const asg = (projectId: string, allocationPercent: number | null) => ({ id: `asg_${projectId}`, projectId, personId: 'per_a', allocationPercent, sortOrder: 1 });
const plan = (projects: unknown[], assignments: unknown[], over: Partial<PlanCalcSnapshot> = {}): PlanCalcSnapshot => ({
  settings: SETTINGS as never, people: [{ id: 'per_a', name: 'Avery', capacity: [], kind: 'team' }], events: [], projects, assignments,
  milestones: [], tasks: [], dependencies: [], waits: [], ...({ goals: [], groups: [] } as object), ...over,
}) as PlanCalcSnapshot;

/** 200 days at 100% from today: Avery is at 100% in every whole month of the range. */
const SIZED = project('prj_sized', { sizeDays: 200, remainingDays: 200 });
const NEW = 'prj_new';
const load = (snapshot: PlanCalcSnapshot) => computeLoad(snapshot, TODAY, RANGE);
const stateOf = (snapshot: PlanCalcSnapshot) => computeSchedules(snapshot, TODAY)[NEW]?.state;
const zeros = (n: number): number[] => Array.from({ length: n }, () => 0);

describe('OWN-D97 a project with no schedule adds no load', () => {
  const alone = load(plan([SIZED], [asg('prj_sized', 100)]));
  const cases: [string, Record<string, unknown>, number][] = [
    ['no size', {}, 100],
    ['no start', { startDate: null, sizeDays: 10, remainingDays: 10 }, 100],
    ['no size and no start', { startDate: null }, 100],
    ['an allocation of 0 only', { sizeDays: 10, remainingDays: 10 }, 0],
  ];
  it.each(cases)('OWN-D97 [unit] %s: a person at 100%% elsewhere stays at 100%%, is not over-allocated, and the team work is unchanged', (_name, fields, percent) => {
    const snapshot = plan([SIZED, project(NEW, fields)], [asg('prj_sized', 100), asg(NEW, percent)]);
    expect(stateOf(snapshot)).toBe('unscheduled');
    const both = load(snapshot);
    expect(both.rows[0]?.allocated.slice(1).every((a) => Math.abs(a - 100) < 1e-9)).toBe(true); // January to June
    expect(both.rows).toEqual(alone.rows);
    expect(both.team).toEqual(alone.team);
    expect(both.teamQ).toEqual(alone.teamQ);
    expect(both.overAllocated).toEqual([]);
    expect(scheduleNotes(snapshot, TODAY).map((n) => n.code)).not.toContain('person.over_allocated');
    expect(planHealth(snapshot, TODAY).checks.flatMap((c) => c.findings.map((f) => f.code))).not.toContain('person.over_allocated');
    // the breakdown still lists the project, marked, in every month
    expect(both.contributions.filter((c) => c.projectId === NEW)).toEqual(both.months.map((m) => expect.objectContaining({
      key: 'per_a', monthIndex: m.index, assignmentId: `asg_${NEW}`, allocationPercent: percent, activeDays: 0, allocated: 0, workDays: 0, restricted: false, noSchedule: true,
    })));
  });

  it('OWN-D97 [unit] the person is still assigned from the project\'s start (BR-LOAD-4), so the cell is empty and not "—"; the months before the start are not', () => {
    const only = load(plan([project(NEW, { startDate: '2027-02-01' })], [asg(NEW, 100)]));
    expect(only.rows[0]).toMatchObject({ assigned: [false, false, true, true, true, true, true], cell: ['—', '—', '', '', '', '', ''], allocated: zeros(7), workDays: zeros(7) });
    expect(only.contributions.map((c) => c.monthIndex)).toEqual(only.months.slice(2).map((m) => m.index));
    expect(only.team).toEqual(zeros(7));
  });

  it('OWN-D97 [unit] the load appears once a size is entered, and the mark is gone', () => {
    const sized = plan([project(NEW, { sizeDays: 10, remainingDays: 10 })], [asg(NEW, 100)]);
    expect(stateOf(sized)).toBe('scheduled');
    const after = load(sized);
    expect(after.team.reduce((s, d) => s + d, 0)).toBeCloseTo(10, 9);
    expect(after.contributions.length).toBeGreaterThan(0);
    expect(after.contributions.every((c) => !c.noSchedule && c.allocated > 0)).toBe(true);
  });

  it('OWN-D97 [unit] a beyond-horizon project has a size and is not changed: it is counted at its allocation with no end', () => {
    // 1000 days at 10% is 10000 working days, past the walk's horizon
    const far = plan([project(NEW, { sizeDays: 1000, remainingDays: 1000 })], [asg(NEW, 10)]);
    expect(stateOf(far)).toBe('beyond-horizon');
    const result = load(far);
    result.rows[0]?.allocated.slice(1).forEach((a) => expect(a).toBeCloseTo(10, 9));
    expect(result.contributions).toHaveLength(7);
    expect(result.contributions.every((c) => c.noSchedule && c.allocated > 0 && (c.activeDays as number) > 0)).toBe(true);
  });

  it('OWN-D97 [unit] paused, waiting or hidden: no line for a paused one, no paused days for a wait, and no empty "Restricted project" line', () => {
    const assignments = [asg(NEW, 100)];
    expect(load(plan([project(NEW, { lifecycle: 'paused' })], assignments)).contributions).toEqual([]);
    const waiting = load(plan([project(NEW)], assignments, { waits: [{ id: 'wai_1', projectId: NEW, name: 'Vendor', startDate: '2027-01-04', days: 40 }] as never }));
    expect(waiting.pauses).toEqual([]);
    expect(waiting.contributions).toHaveLength(7);
    const hidden = computeLoad(plan([project(NEW)], assignments), TODAY, { ...RANGE, view: { hiddenProjectIds: [NEW] } });
    expect(hidden.contributions).toEqual([]);
    expect(hidden.rows[0]?.assigned.every(Boolean)).toBe(true);
  });
});

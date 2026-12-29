import { describe, expect, it } from 'vitest';
import * as engine from '../../src/index.ts';
import { ceil1, validate } from '../../src/index.ts';
import { decimalPlaces, validateAssignment, validateCapacity, validateTask } from '../../src/internal.ts';
import type { PlanSnapshot } from '../../src/index.ts';
import { allocationBasisLabel, deadlineTypeLabel, dependencyStatusLabel, finishLabel, milestoneKindLabel, milestoneStatusLabel, projectTypeLabel, projectStatusLabel, taskStatusLabel } from '../../src/labels.ts';
import { goldenCases } from './golden.ts';

const task = (effortDays: number | null) => ({ id: 'tsk_1', projectId: 'prj_alpha', name: 'T', effortDays, milestoneId: null, status: 'not-started', actualFinish: null });
const codesOf = (issues: { code: string }[]): string[] => issues.map((issue) => issue.code);

describe('BR-GEN-4 and BR-GEN-10', () => {
  it('P05-AC-08 [unit] input precision is refused with value.precision_exceeded and never rounded, a value at the limit is accepted; the BR-GEN-10 label table; the engine does not export legacyStatus', () => {
    // BR-GEN-4: effortDays (3 decimals), allocationPercent and capacity percent (1 decimal)
    expect(codesOf(validateTask(task(0.0004), { today: '2026-12-04', projectKind: 'work', milestone: null, siblingNames: new Set() }))).toEqual(['value.precision_exceeded']);
    expect(codesOf(validateTask(task(0.5), { today: '2026-12-04', projectKind: 'work', milestone: null, siblingNames: new Set() }))).toEqual([]);
    expect(codesOf(validateTask(task(1.001), { today: '2026-12-04', projectKind: 'work', milestone: null, siblingNames: new Set() }))).toEqual([]); // exactly 3 decimals
    expect(codesOf(validateTask(task(1001), { today: '2026-12-04', projectKind: 'work', milestone: null, siblingNames: new Set() }))).toEqual(['task.effort_invalid']);
    const assignment = (allocationPercent: number) => ({ id: 'asg_1', projectId: 'prj_alpha', personId: 'per_avery', allocationPercent });
    const extras = { personKind: 'team', project: { type: 'work', startDate: '2027-02-01', finishDate: null }, siblings: [] };
    expect(codesOf(validateAssignment(assignment(33.33), extras))).toEqual(['value.precision_exceeded']);
    expect(codesOf(validateAssignment(assignment(33.3), extras))).toEqual([]);
    expect(codesOf(validateAssignment(assignment(120), extras))).toEqual(['assignment.allocation_invalid']);
    expect(codesOf(validateCapacity([{ percent: 85.04 }], 'per_x'))).toEqual(['value.precision_exceeded']);
    expect(codesOf(validateCapacity([{ percent: 85 }], 'per_x'))).toEqual([]);
    // sizeDays and remainingDays through the plan-wide validate; the stored value is whatever was sent (nothing rounds it)
    const entry = goldenCases('y21-a')['a'];
    if (!entry) throw new Error('missing golden');
    const run = (sizeDays: number, remainingDays: number | null): string[] =>
      codesOf(validate({
        settings: entry.snapshot.settings, goals: [], groups: [], events: [], dependencies: [], milestones: [], tasks: [], assignments: [],
        people: entry.snapshot.people.map((person) => ({ ...person, kind: 'team' })),
        projects: entry.snapshot.projects.map((p) => ({ ...p, sizeDays, remainingDays, visibility: 'normal', restrictedTo: [], brief: null, goalIds: [] })),
      } as unknown as PlanSnapshot, entry.today).errors);
    expect(run(10.0004, null)).toEqual(['value.precision_exceeded']);
    expect(run(10, 6.0004)).toEqual(['value.precision_exceeded']);
    expect(run(10.001, 6.125)).toEqual([]);
    expect(run(10, null)).toEqual([]);
    // the only values the engine rounds before proposing them are the scaled allocations (ceil1), which pass the rule
    for (const x of [66.9642857, 26.7857143, 67.0000000001, 0.0001, 12.34, 99.95]) expect(decimalPlaces(ceil1(x)), String(x)).toBeLessThanOrEqual(1);

    // BR-GEN-10 label table
    expect(projectStatusLabel('complete', 'on-track')).toBe('Complete');
    expect(projectStatusLabel('paused', 'on-track')).toBe('Paused');
    expect(projectStatusLabel('active', 'on-track')).toBe('Active');
    expect(projectStatusLabel('active', 'at-risk')).toBe('At risk');
    expect(projectStatusLabel('active', 'off-track')).toBe('At risk');
    expect(projectStatusLabel('proposed', 'on-track')).toBe('Proposed'); // OWN-D168 supersedes ruling R16
    expect(projectStatusLabel('proposed', 'at-risk')).toBe('Proposed');
    expect(projectTypeLabel('work')).toBe('Project');
    expect(projectTypeLabel('event')).toBe('Event');
    expect(['milestone', 'deadline'].map(milestoneKindLabel)).toEqual(['Milestone', 'Deadline']);
    expect(milestoneStatusLabel({ kind: 'milestone', status: 'done' })).toBe('Done');
    expect(milestoneStatusLabel({ kind: 'deadline', status: 'done' })).toBe('Met');
    expect(milestoneStatusLabel({ kind: 'milestone', status: 'upcoming' })).toBe('Upcoming'); // OWN-D37: no "Date unconfirmed"
    expect(milestoneStatusLabel({ kind: 'deadline', status: 'upcoming' })).toBe('Upcoming');
    expect([deadlineTypeLabel('hard'), deadlineTypeLabel('soft'), deadlineTypeLabel(null)]).toEqual(['Hard', 'Soft', '']);
    expect(['done', 'in-progress', 'not-started'].map(taskStatusLabel)).toEqual(['Done', 'In progress', 'Not started']); // OWN-D42: the label of `under-way` (before: 'Under way'); the stored value is unchanged
    expect([allocationBasisLabel(50), allocationBasisLabel(0), allocationBasisLabel(null)]).toEqual(['Set', 'Set', 'No allocation set']);
    expect(['open', 'resolved', 'conflict', 'superseded'].map(dependencyStatusLabel)).toEqual(['Open', 'Resolved', 'Conflict to resolve', 'Superseded']);
    expect(finishLabel({ finishSource: 'calculated', state: 'scheduled' })).toBe('Calculated');
    expect(finishLabel({ finishSource: 'entered', state: 'scheduled' })).toBe('Entered');
    expect(finishLabel({ finishSource: 'actual', state: 'scheduled' })).toBe('Actual');
    expect(finishLabel({ finishSource: 'calculated', state: 'unscheduled' })).toBe('No schedule');
    expect(finishLabel({ finishSource: 'calculated', state: 'beyond-horizon' })).toBe('Beyond horizon');

    // the engine has no legacyStatus (the wiki importer that used one is removed, OWN-D58)
    expect(Object.keys(engine)).not.toContain('legacyStatus');
  });
});

// P5c: BR-ORACLE-9 properties not proved elsewhere, and the code-registry lint (section 26.8 item 4): every code the engine returns on
// the golden fixtures and the plan fixture is in the registry, and the registry totals are those of BR-CODES-4.
import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyFollows, capacityAt, dayNumber, fromDayNumber, isWeekday, planHealth, planOrder, scheduleNotes, sizeBreakdown, validate, weekdays } from '../../../../packages/engine/src/index.ts';
import type { PlanSnapshot, ValidationExtras } from '../../../../packages/engine/src/index.ts';
import { ALL_CODES, CODE_FAMILIES, CODE_FORMAT, lintRegistry } from '../../../../packages/engine/src/internal.ts';
import { goldenCases, asPlan } from '../../../../packages/engine/test/p05/golden.ts';
import { loadedFixture } from '../loaded.ts';
import { planCalc } from './calc-snapshot.ts';

const GOLDEN = new URL('../../golden/', import.meta.url).pathname;
const withId = (docs: readonly Record<string, unknown>[] | undefined): Record<string, unknown>[] => (docs ?? []).map((doc) => ({ ...doc, id: String(doc._id) }));

function generator(start: number): (limit: number) => number {
  let seed = start;
  return (limit) => {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    return seed % limit;
  };
}

describe('P5c registry lint and properties', () => {
  it('P05-AC-21 [unit] BR-ORACLE-9: weekdays equals a brute-force count, planOrder is a permutation with contiguous groups, applyFollows is a permutation that never moves a grouped project, capacityAt is monotone in rows, a breakdown sums to the rate; section 26.8: every Issue, ScheduleNote and HealthFinding code the engine returns on the goldens and the plan fixture is in the registry, and the registry totals are 58, 20, 10, 11, 1', async () => {
    const next = generator(2027);

    // weekdays: closed form = brute force
    for (let i = 0; i < 200; i += 1) {
      const start = fromDayNumber(dayNumber('2026-01-01') + next(900));
      const finish = fromDayNumber(dayNumber(start) + next(120) - 5);
      let brute = 0;
      for (let d = dayNumber(start); d <= dayNumber(finish); d += 1) if (isWeekday(fromDayNumber(d))) brute += 1;
      expect(weekdays(start, finish)).toBe(finish < start ? 0 : brute);
    }

    // planOrder and applyFollows on random ranked projects with groups and "follows" dependencies
    for (let round = 0; round < 60; round += 1) {
      const projects = Array.from({ length: 8 }, (_, i) => ({ id: `prj_${i}`, rank: i + 1, groupId: next(3) === 0 ? `grp_${next(2)}` : null, lifecycle: 'active', type: 'work', startDate: next(4) === 0 ? null : `2027-0${1 + next(6)}-01`, deletedAt: null }));
      const dependencies = Array.from({ length: next(5) }, (_, k) => ({ id: `dep_${k}`, projectId: `prj_${next(8)}`, type: 'follows', target: { projectId: `prj_${next(8)}`, milestoneId: null }, sortOrder: k }));
      const order = planOrder(projects as never) as string[];
      expect([...order].sort()).toEqual(projects.map((p) => p.id).sort());
      const groupOf = new Map(projects.map((p) => [p.id, p.groupId]));
      for (const group of new Set(projects.map((p) => p.groupId).filter((g) => g !== null))) {
        const at = order.flatMap((id, i) => (groupOf.get(id) === group ? [i] : []));
        expect((at[at.length - 1] as number) - (at[0] as number) + 1, `group ${String(group)} contiguous`).toBe(at.length);
      }
      const followed = applyFollows({ projects, dependencies } as never, '2026-12-04', order);
      expect([...followed].sort()).toEqual([...order].sort());
      const grouped = order.filter((id) => groupOf.get(id) !== null);
      expect(followed.filter((id) => groupOf.get(id) !== null)).toEqual(grouped);
    }

    // capacityAt: adding a row never changes the value on a day before that row's date
    for (let round = 0; round < 100; round += 1) {
      const rows = Array.from({ length: 1 + next(4) }, (_, k) => ({ from: k === 0 ? null : fromDayNumber(dayNumber('2027-01-01') + next(300)), percent: next(5) === 0 ? null : 10 * (1 + next(10)) }));
      const extra = { from: fromDayNumber(dayNumber('2027-06-01') + next(100)), percent: 10 * (1 + next(10)) };
      for (let probe = 0; probe < 5; probe += 1) {
        const day = fromDayNumber(dayNumber('2027-01-01') + next(300));
        if (day < extra.from) expect(capacityAt({ capacity: [...rows, extra] }, day)).toBe(capacityAt({ capacity: rows }, day));
      }
    }

    // the registry totals (BR-CODES-4) and the lint
    expect([CODE_FAMILIES.validationError, CODE_FAMILIES.projectError, CODE_FAMILIES.milestoneError, CODE_FAMILIES.taskError, CODE_FAMILIES.assignmentError, CODE_FAMILIES.dependencyError].flat()).toHaveLength(55); // OWN-D128: three assignment codes replaced by assignment.person_duplicate; OWN-D122: + person.stakeholder_capacity; OWN-D37: milestone.owner_required and the two milestone.actual_date_* codes are gone; OWN-D50 adds project.size_from_tasks
    expect(CODE_FAMILIES.waitError).toHaveLength(5); // OWN-D25: the five wait.* errors are a family of their own (55 + 5 = 60 validation errors)
    expect([CODE_FAMILIES.validationWarning, CODE_FAMILIES.projectWarning, CODE_FAMILIES.milestoneWarning, CODE_FAMILIES.taskWarning, CODE_FAMILIES.writeWarning, CODE_FAMILIES.projectChildWarning, CODE_FAMILIES.assignmentWarning, CODE_FAMILIES.dependencyWarning].flat()).toHaveLength(23); // owner 2026-12-30: person.capacity_removed is gone; OWN-D151: assignment.person_stakeholder is gone; OWN-D122: + person.stakeholder_assigned (assignment.person_stakeholder replaces allocation_non_team); lane J3: + five; UC-09 (OWN-D63): + deadline.before_start and three wait warnings; OWN-D29: project.no_brief is gone; OWN-D37: milestone.done_without_actual_date; OWN-D40: assignment.outside_project_dates; OWN-D37: milestone.done_without_actual_date is gone; OWN-D50: project.size_ignored_tasks; OWN-D51: person.capacity_not_set, person.capacity_starts_late
    expect(CODE_FAMILIES.scheduleNote).toHaveLength(16); // OWN-D67: + milestone.done_tasks_open; OWN-D64: + project.paused; OWN-D63: + milestone.before_task_end, finish.beyond_horizon, finish.in_event_window, project.start_passed_not_started; // OWN-D31: finish.held_by_wait; OWN-D37: milestone.person_clash is gone
    expect(CODE_FAMILIES.healthOnly).toHaveLength(6); // OWN-D63: + event.past_not_closed; // OWN-D37: milestone.owner_without_assignment and milestone.unconfirmed_date_near are gone; OWN-D51: dependency.no_owner, plan.horizon_empty, project.remaining_stale, project.no_external_ref
    expect(CODE_FAMILIES.deadlineHelperUnavailable).toHaveLength(2); // OWN-D145: + project.finish_by_unavailable; project.no_deadline stays reserved
    expect(new Set(ALL_CODES).size).toBe(108); // OWN-D151: - one; OWN-D145: + one; OWN-D128: - two; OWN-D122: + three; OWN-D67: + milestone.done_tasks_open; lane J3: + five warnings and project.closure_before_start; UC-09: + four write warnings; OWN-D64: + project.paused; OWN-D63: + five; // OWN-D37: 105 less the seven removed codes; OWN-D40: less assignment.outside_project_dates; OWN-D50: + project.size_from_tasks - project.size_ignored_tasks; OWN-D51: less six
    expect(lintRegistry()).toEqual([]);
    for (const code of ALL_CODES) expect(CODE_FORMAT.test(code), code).toBe(true);

    // codes returned by the engine: every golden case, plus the plan fixture
    const returned = new Set<string>();
    const snapshots = readdirSync(GOLDEN).filter((file) => file.endsWith('.json')).flatMap((file) => Object.values(goldenCases(file.replace('.json', ''))).map((entry) => ({ today: entry.today, snapshot: asPlan(entry.snapshot) })));
    const loaded = await loadedFixture();
    const plan = planCalc(loaded.data);
    snapshots.push({ today: '2026-12-04', snapshot: plan });
    for (const { today, snapshot } of snapshots) {
      for (const note of scheduleNotes(snapshot, today)) returned.add(note.code);
      for (const check of planHealth(snapshot, today).checks) for (const finding of check.findings) returned.add(finding.code);
      // a breakdown sums to the rate (BR-SIZE-2)
      for (const project of snapshot.projects.slice(0, 6)) {
        const breakdown = sizeBreakdown(snapshot, today, project.id);
        if (breakdown === null || typeof breakdown.schedule?.ratePerDay !== 'number') continue; // a project with no schedule (an event, a closed project) has no rate to equal
        expect(breakdown.assignments.reduce((sum, a) => sum + a.ratePerDay, 0)).toBeCloseTo(breakdown.schedule?.ratePerDay as number, 9);
      }
    }
    const extras = { goals: withId(loaded.data.goals), groups: withId(loaded.data.groups), users: withId(loaded.data.users) };
    for (const issue of [...validate({ ...plan, ...extras } as unknown as PlanSnapshot & ValidationExtras, '2026-12-04').errors, ...validate({ ...plan, ...extras } as unknown as PlanSnapshot & ValidationExtras, '2026-12-04').warnings]) returned.add(issue.code);
    expect(returned.size).toBeGreaterThan(10);
    expect(lintRegistry(CODE_FAMILIES, [...returned])).toEqual([]);
  });
});

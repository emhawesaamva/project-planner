// P5b property tests (BR-ORACLE-9) on reproducible pseudo-random snapshots (a fixed linear congruential generator, as P5a's weekdays property).
import { describe, expect, it } from 'vitest';
import { addDays, addWorkingDays, computeLoad, computeSchedules, dependencyTracker, loadBand, planOrder, sizeBreakdown } from '../../src/index.ts';
import { isOverAllocated } from '../../src/load.ts';
import { rateOn } from '../../src/finish.ts';
import type { PlanCalcSnapshot } from '../../src/calc-types.ts';
import { PLAN_SETTING_DEFAULTS, goldenPlan } from './golden.ts';

const BANDS = [{ size: 'XS', maxDays: 5 }, { size: 'S', maxDays: 15 }, { size: 'M', maxDays: 40 }, { size: 'L', maxDays: 90 }, { size: 'XL', maxDays: null }];

function generator(start: number): (limit: number) => number {
  let seed = start;
  return (limit) => {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    return seed % limit;
  };
}

/** A random plan: 4 work projects and an event, 4 people (one with an unset availability), random starts, sizes, allocations and periods. */
function randomPlan(next: (limit: number) => number): PlanCalcSnapshot {
  const people = ['per_a', 'per_b', 'per_c', 'per_d'].map((id, i) => ({
    id, name: `P${i}`, kind: 'team', capacity: i === 3 ? [] : [{ from: null, percent: 50 + next(51) }, ...(next(2) === 0 ? [{ from: addDays('2027-01-04', next(60)), percent: 40 + next(61) }] : [])],
  }));
  const projects = Array.from({ length: 5 }, (_, i) => ({
    id: `prj_${i}`, key: `p-${i}`, title: `Project ${i}`, planTitle: null, type: i === 4 ? 'event' : 'work', lifecycle: 'active', rank: i + 1, groupId: null,
    startDate: addDays('2027-01-04', next(45)), finishDate: i === 4 ? addDays('2027-03-01', next(60)) : null, sizeDays: i === 4 ? null : 3 + next(60), remainingDays: null, remainingAsOf: null, externalRefs: [], closure: null, deletedAt: null, version: 1,
  }));
  const assignments = projects.flatMap((p, i) => Array.from({ length: next(4) }, (_, k) => ({
    id: `asg_${i}_${k}`, projectId: p.id, personId: (people[next(4)] as { id: string }).id, allocationPercent: next(5) === 0 ? null : next(11) * 10, from: next(3) === 0 ? addDays('2027-01-04', next(90)) : null, to: next(3) === 0 ? addDays('2027-04-01', next(120)) : null, sortOrder: k + 1,
  })));
  return { settings: { fiscalYearStartMonth: 10, windowMonths: 12, sizeBands: BANDS, ...PLAN_SETTING_DEFAULTS }, people, events: [], projects, milestones: [], tasks: [], assignments, dependencies: [] } as PlanCalcSnapshot;
}

describe('P5b properties', () => {
  it('P05-AC-17 [unit] BR-ORACLE-9 properties: a cell is the sum of its contributions, schedules are independent, the walk finish is the first day the sum reaches the work, raising allocations never moves a finish later, the tracker scenario, the band sweep, over and unownedProjectIds', () => {
    const next = generator(20_261_206);
    const today = '2026-12-04';
    let walks = 0;
    let cells = 0;
    let overs = 0;

    for (let round = 0; round < 40; round += 1) {
      const snapshot = randomPlan(next);
      const load = computeLoad(snapshot, today);
      const schedules = computeSchedules(snapshot, today);

      // Σ contributions of a load cell = its allocated and its workDays; `over` is the literal test; the band follows the allocated fraction
      for (const row of load.rows) {
        load.months.forEach((month, i) => {
          const parts = load.contributions.filter((c) => c.key === row.key && c.monthIndex === month.index);
          expect(parts.reduce((s, c) => s + c.allocated, 0)).toBeCloseTo(row.allocated[i] as number, 9);
          expect(parts.reduce((s, c) => s + c.workDays, 0)).toBeCloseTo(row.workDays[i] as number, 9);
          cells += parts.length > 0 ? 1 : 0;
          overs += row.over[i] ? 1 : 0;
          expect(row.over[i]).toBe(isOverAllocated(row.allocated[i] as number));
          expect(row.band[i]).toBe(loadBand((row.allocated[i] as number) / 100, snapshot.settings.loadBands));
        });
      }
      // the team is the sum of the rows' workDays
      load.team.forEach((value, i) => expect(value).toBeCloseTo(load.rows.reduce((s, r) => s + (r.workDays[i] as number), 0), 9));
      // overAllocated names exactly the rows with an over month; unownedProjectIds are the in-plan work projects with no allocation
      expect(load.overAllocated).toEqual(load.rows.filter((r) => r.over.some(Boolean)).map((r) => r.key));
      const inPlanWork = planOrder(snapshot, today).filter((id) => snapshot.projects.find((p) => p.id === id)?.type === 'work');
      expect(load.unownedProjectIds).toEqual(inPlanWork.filter((id) => !snapshot.assignments.some((a) => a.projectId === id && a.allocationPercent !== null)));

      // a project's schedule is unchanged by any edit to another project (BR-FINISH-12)
      const edited: PlanCalcSnapshot = {
        ...snapshot,
        projects: snapshot.projects.map((p) => (p.id === 'prj_1' ? { ...p, sizeDays: 77, startDate: '2027-02-01' } : p)),
        assignments: snapshot.assignments.map((a) => (a.projectId === 'prj_1' ? { ...a, allocationPercent: 90 } : a)),
      };
      const after = computeSchedules(edited, today);
      for (const id of Object.keys(schedules)) if (id !== 'prj_1') expect(after[id], id).toEqual(schedules[id]);

      // a walk's effortFinish is the first working day whose running sum reaches the remaining work
      for (const project of snapshot.projects.filter((p) => p.type === 'work')) {
        const schedule = schedules[project.id];
        if (schedule === undefined || schedule.state !== 'scheduled' || schedule.effortFinish === null || schedule.anchor === null || schedule.remainingDays === null || schedule.remainingDays <= 1e-9) continue;
        const own = snapshot.assignments.filter((a) => a.projectId === project.id);
        let sum = 0;
        let day = schedule.anchor;
        let previous = 0;
        for (let n = 0; n < 1305; n += 1) {
          day = addWorkingDays(schedule.anchor, n);
          previous = sum;
          sum += rateOn(project, own, snapshot.people, day);
          if (day >= schedule.effortFinish) break;
        }
        walks += 1;
        expect(day).toBe(schedule.effortFinish);
        expect(sum).toBeGreaterThanOrEqual(schedule.remainingDays - 1e-9);
        expect(previous).toBeLessThan(schedule.remainingDays - 1e-9); // removing that day's rate leaves the sum below R
      }

      // raising every allocation never moves a finish later
      const raised: PlanCalcSnapshot = { ...snapshot, assignments: snapshot.assignments.map((a) => ({ ...a, allocationPercent: a.allocationPercent === null ? null : Math.min(100, a.allocationPercent * 1.5) })) };
      const higher = computeSchedules(raised, today);
      for (const [id, schedule] of Object.entries(schedules)) {
        const other = higher[id];
        if (schedule.state === 'scheduled' && other !== undefined && other.state === 'scheduled') expect((other.finish as string) <= (schedule.finish as string), id).toBe(true);
        if (schedule.state === 'scheduled') expect(other?.state, id).toBe('scheduled'); // more allocation never un-schedules
      }

      // BR-SIZE-2: the people rows sum to the schedule's rate
      for (const project of snapshot.projects) {
        const breakdown = sizeBreakdown(snapshot, today, project.id);
        if (breakdown?.schedule?.ratePerDay !== null && breakdown?.schedule?.ratePerDay !== undefined) expect(breakdown.assignments.reduce((s, a) => s + a.ratePerDay, 0)).toBeCloseTo(breakdown.schedule.ratePerDay, 9);
      }
    }

    // the random rounds exercised the properties (not vacuous)
    expect(walks).toBeGreaterThan(20);
    expect(cells).toBeGreaterThan(200);
    expect(overs).toBeGreaterThan(0);

    // the loadBand sweep: every threshold of random band sets, +-0.0001 around it, agrees with the written ordering rule
    for (let round = 0; round < 25; round += 1) {
      // thresholds are whole percentages so that percent / 100 is the very float the band holds (the written rule compares fractions)
      const p0 = 30 + next(60);
      const p1 = p0 + 10 + next(30);
      const p2 = p1 + 10 + next(30);
      const p3 = p2 + 10 + next(30);
      const p4 = p3 + 10 + next(30);
      const bands = [p0 / 100, p1 / 100, p2 / 100, p3 / 100, p4 / 100]; // OWN-D72: five thresholds
      for (const [percent, expected] of [[p0 - 0.0001, 'light'], [p0, 'under'], [p1 - 0.0001, 'under'], [p1, 'full'], [p2 + 0.0499, 'full'], [p2 + 0.0501, 'heavy'], [p3 + 0.0499, 'heavy'], [p3 + 0.0501, 'over'], [p4 - 0.0001, 'over'], [p4, 'critical']] as const) {
        expect(loadBand(percent / 100, bands), `${bands.join('/')} at ${percent}`).toBe(expected);
      }
    }

    // the dependency tracker on the section 13 scenario: groups partition the rows, counts add up, every group has the fields of its rows
    const scenario = goldenPlan('tracker-13', 'tracker');
    const tracker = dependencyTracker(scenario.snapshot, scenario.today);
    const rowIds = tracker.groups.flatMap((g) => g.rows.map((r) => r.dependencyId));
    expect(new Set(rowIds).size).toBe(rowIds.length);
    expect(rowIds).toHaveLength(tracker.counts.rows);
    expect(tracker.counts.rows).toBe(10);
    expect(tracker.counts.open).toBe(tracker.counts.overdue + tracker.counts.soon + tracker.counts.later + tracker.counts.nodate);
    expect(tracker.counts.open + tracker.counts.done).toBe(tracker.groups.length);
    // OWN-D24: no rank tie-break, so the groups with no need date keep their first-appearance order (start-date order)
    expect(tracker.groups.map((g) => g.state)).toEqual(['overdue', 'soon', 'later', 'later', 'later', 'done', 'nodate', 'nodate']);
    expect(tracker.counts).toEqual({ rows: 10, open: 7, overdue: 1, soon: 1, later: 3, nodate: 2, done: 1, noOwner: 2 });
    for (const g of tracker.groups) {
      expect(g.state === 'done').toBe(g.rows.every((r) => r.close !== ''));
      expect(g.need === null).toBe(g.state === 'nodate' || g.state === 'done');
    }
    // groups are ordered by need ascending with null last, then first appearance (OWN-D24)
    const needs = tracker.groups.map((g) => g.need);
    const dated = needs.filter((n): n is string => n !== null);
    expect(dated).toEqual([...dated].sort());
    expect(needs.slice(dated.length).every((n) => n === null)).toBe(true);
    // no input is mutated (BR-API-2): the same call twice gives deeply equal results
    expect(dependencyTracker(scenario.snapshot, scenario.today)).toEqual(tracker);
  });
});

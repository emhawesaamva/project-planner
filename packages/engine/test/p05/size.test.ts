// P5b BR-SIZE goldens (Part 4 section 16, the tasks variant of section 4.8). Expected values are typed from the spec (GR-11).
import { describe, expect, it } from 'vitest';
import { computeSchedules, sizeBreakdown } from '../../src/index.ts';
import type { PlanCalcSnapshot } from '../../src/calc-types.ts';
import { goldenPlan } from './golden.ts';

const need = <T>(value: T | null | undefined): T => {
  if (value === null || value === undefined) throw new Error('expected a value');
  return value;
};

describe('P5b size breakdown', () => {
  it('P05-AC-15 [unit] BR-SIZE goldens: the tasks variant breakdown, rate and people rows, missing items, availability and period variants, an event, a deferred project, consistency of the rate, and nothing written', () => {
    const { today, snapshot } = goldenPlan('y21-tasks', 'tasks');
    expect(today).toBe('2027-02-08');
    const frozen = structuredClone(snapshot);
    const b = need(sizeBreakdown(snapshot, today, 'prj_alpha'));
    expect(snapshot).toEqual(frozen); // BR-SIZE-3: nothing is written
    expect(JSON.stringify(b)).not.toContain('"op"'); // and no Operation is ever built
    // the schedule: start 2027-02-01, finish 2027-03-01 (over the holiday Mon 2027-02-15), calculated, driver effort, anchor 2027-02-08, size 12 (S), remaining 8, done 4, rate 0.56, 20 working days
    expect(b.schedule).toMatchObject({ start: '2027-02-01', finish: '2027-03-01', finishSource: 'calculated', state: 'scheduled', driver: 'effort', anchor: '2027-02-08', sizeDays: 12, sizeSource: 'tasks', sizeBand: 'S', remainingDays: 8, doneDays: 4, durationWorkingDays: 20 });
    expect(need(b.schedule).ratePerDay).toBeCloseTo(0.56, 9);
    expect(b.schedule).toEqual(computeSchedules(snapshot, today)['prj_alpha']); // exactly the map's entry
    // the tasks: Design 4 done, Build 5, Test 3, Docs unsized; every task counted; taskSum 12
    expect(b.tasks.map((t) => [t.name, t.effortDays, t.done, t.counted])).toEqual([['Design', 4, true, true], ['Build', 5, false, true], ['Test', 3, false, true], ['Docs', null, false, true]]);
    expect(b.taskSum).toBe(12);
    // one row per assignment: Avery {50, 80, set, 0.4}, Blake {20, 80, set, 0.16}
    expect(b.assignments.map((a) => [a.personId, a.name, a.allocationPercent, a.availability, a.availabilitySet, a.activeOnAnchor])).toEqual([
      ['per_avery', 'Avery', 50, 80, true, true], ['per_blake', 'Blake', 20, 80, true, true],
    ]);
    expect(b.assignments[0]?.ratePerDay).toBeCloseTo(0.4, 9);
    expect(b.assignments[1]?.ratePerDay).toBeCloseTo(0.16, 9);
    // BR-SIZE-2: 0.4 + 0.16 = 0.56 = schedule.ratePerDay
    expect(b.assignments.reduce((s, a) => s + a.ratePerDay, 0)).toBeCloseTo(need(b.schedule?.ratePerDay), 9);
    expect(b).toMatchObject({ missing: [], lifecycle: 'active', closure: null, type: 'work', referenceDay: '2027-02-08', rateChangesOn: null, enteredSizeDays: null, enteredRemainingDays: null, remainingAsOf: null });
    expect(b.bands.map((x) => [x.size, x.maxDays])).toEqual([['XS', 5], ['S', 15], ['M', 30], ['L', 60], ['XL', null]]);
    // BR-SIZE-2 for tasks: the sums equal the schedule's size and remaining work
    expect(b.tasks.reduce((s, t) => s + (t.effortDays ?? 0), 0)).toBe(need(b.schedule).sizeDays);
    expect(b.tasks.filter((t) => !t.done).reduce((s, t) => s + (t.effortDays ?? 0), 0)).toBe(need(b.schedule).remainingDays);

    // variant (1): Avery's availability drops to 50 % from Mon 2027-02-15: the finish moves to 2027-03-04 while ratePerDay still reads 0.56
    const dropped: PlanCalcSnapshot = { ...snapshot, people: snapshot.people.map((p) => (p.id === 'per_avery' ? { ...p, capacity: [{ from: null, percent: 80 }, { from: '2027-02-15', percent: 50 }] } : p)) };
    const v1 = need(sizeBreakdown(dropped, today, 'prj_alpha'));
    expect(v1.schedule).toMatchObject({ finish: '2027-03-04' });
    expect(need(v1.schedule).ratePerDay).toBeCloseTo(0.56, 9);
    expect(v1.rateChangesOn).toBe('2027-02-16'); // Mon 2027-02-15 is a holiday: the first working day at the new rate
    expect(v1.assignments.reduce((s, a) => s + a.ratePerDay, 0)).toBeCloseTo(0.56, 9);
    // a later null row after a number: from its day the person counts 100 % and availabilitySet is false there (BR-ORACLE-12 case 3)
    const unset: PlanCalcSnapshot = { ...snapshot, people: snapshot.people.map((p) => (p.id === 'per_avery' ? { ...p, capacity: [{ from: null, percent: 80 }, { from: '2027-02-08', percent: null }] } : p)) };
    const v3 = need(sizeBreakdown(unset, today, 'prj_alpha'));
    expect(v3.assignments[0]).toMatchObject({ availability: 100, availabilitySet: false });
    expect(v3.assignments[0]?.ratePerDay).toBeCloseTo(0.5, 9);
    // a project without start, size or allocation is not an error: the breakdown carries `missing`
    const noStart = goldenPlan('y21-delta', 'delta-no-start');
    const unscheduled = need(sizeBreakdown(noStart.snapshot, noStart.today, 'prj_delta'));
    expect(unscheduled.missing).toEqual(['start', 'allocation']);
    expect(unscheduled.schedule).toMatchObject({ state: 'unscheduled', start: '2027-01-15' });
    expect(unscheduled.rateChangesOn).toBeNull();
    expect(unscheduled.enteredSizeDays).toBe(5);
    expect(unscheduled.tasks).toEqual([]);

    // an event: tasks [], size none, referenceDay = min(max(start, today), finish)
    const eventSnapshot = (): PlanCalcSnapshot => {
      const a = goldenPlan('y21-a', 'a').snapshot;
      return { ...a, projects: a.projects.map((p) => ({ ...p, type: 'event', startDate: '2027-02-15', finishDate: '2027-03-12', sizeDays: null })) };
    };
    const early = need(sizeBreakdown(eventSnapshot(), '2027-01-15', 'prj_alpha'));
    expect(early).toMatchObject({ type: 'event', referenceDay: '2027-02-15', tasks: [], rateChangesOn: null });
    expect(early.schedule).toMatchObject({ finishSource: 'entered', sizeSource: 'none', ratePerDay: null, anchor: null });
    expect(need(sizeBreakdown(eventSnapshot(), '2027-02-20', 'prj_alpha')).referenceDay).toBe('2027-02-20');
    expect(need(sizeBreakdown(eventSnapshot(), '2027-04-01', 'prj_alpha')).referenceDay).toBe('2027-03-12');
    expect(early.assignments[0]).toMatchObject({ activeOnAnchor: true });
    expect(early.assignments[1]).toMatchObject({ activeOnAnchor: true });

    // variant (2): the same project deferred with closure.date 2027-02-05: schedule null, missing [], the closure as stored, referenceDay null, every rate 0
    const deferred: PlanCalcSnapshot = { ...snapshot, projects: snapshot.projects.map((p) => ({ ...p, lifecycle: 'deferred', rank: null, closure: { date: '2027-02-05', kind: 'deferred' } })) };
    const d = need(sizeBreakdown(deferred, today, 'prj_alpha'));
    expect(d).toMatchObject({ schedule: null, missing: [], closure: { date: '2027-02-05', kind: 'deferred' }, referenceDay: null, rateChangesOn: null, lifecycle: 'deferred' });
    expect(d.assignments.every((a) => a.ratePerDay === 0 && !a.activeOnAnchor)).toBe(true);
    expect(d.assignments.map((a) => a.availability)).toEqual([80, 80]); // read on today
    expect(d.tasks).toHaveLength(4);
    // a complete project without closure.date: schedule null, closure null (ruling Q13)
    expect(need(sizeBreakdown({ ...snapshot, projects: snapshot.projects.map((p) => ({ ...p, lifecycle: 'complete', closure: null })) }, today, 'prj_alpha'))).toMatchObject({ schedule: null, closure: null });
    // a complete project with closure.date has its actual schedule; an unknown or soft-deleted project is null
    expect(need(sizeBreakdown({ ...snapshot, projects: snapshot.projects.map((p) => ({ ...p, lifecycle: 'complete', closure: { date: '2027-02-05', kind: 'complete' } })) }, today, 'prj_alpha')).schedule).toMatchObject({ finishSource: 'actual', finish: '2027-02-05' });
    expect(sizeBreakdown(snapshot, today, 'prj_missing')).toBeNull();
    expect(sizeBreakdown({ ...snapshot, projects: snapshot.projects.map((p) => ({ ...p, deletedAt: '2027-01-01T00:00:00.000Z' })) }, today, 'prj_alpha')).toBeNull();

    // the property of BR-SIZE-2 over the golden fixtures: the sum of the people rows equals the schedule's rate
    for (const [id, name] of [['y21-a', 'a'], ['y21-b', 'b'], ['y21-c', 'c'], ['y21-d', 'd'], ['y21-tasks', 'tasks']] as const) {
      const g = goldenPlan(id, name);
      const breakdown = need(sizeBreakdown(g.snapshot, g.today, 'prj_alpha'));
      expect(breakdown.assignments.reduce((s, a) => s + a.ratePerDay, 0), `${id}/${name}`).toBeCloseTo(need(breakdown.schedule?.ratePerDay), 9);
    }
  });
});

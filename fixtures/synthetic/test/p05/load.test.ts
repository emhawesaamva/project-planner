// P5b load goldens (BR-LOAD-1..14). Expected values are typed literals from Part 4 section 7 and QA-208, never read from engine output (GR-11).
import { describe, expect, it } from 'vitest';
import { computeLoad, computeSchedules, loadBand } from '../../../../packages/engine/src/index.ts';
import type { LoadResult, LoadRow } from '../../../../packages/engine/src/index.ts';
import { isOverAllocated } from '../../../../packages/engine/src/load.ts';
import { goldenPlan } from '../../../../packages/engine/test/p05/golden.ts';
import { loadedFixture } from '../loaded.ts';
import { planCalc } from './calc-snapshot.ts';

const rowOf = (load: LoadResult, id: string): LoadRow => {
  const row = load.rows.find((r) => r.personId === id);
  if (!row) throw new Error(`no row ${id}`);
  return row;
};
// OWN-D38 (BR-LOAD-W3): a work project's load is the work the finish walk counts. From the anchor the people work at their allocations on every working
// day outside a wait until the remaining work is used up (the effort finish); the last of those days carries only the part that finishes the work; no later
// day carries anything, whatever holds the End date. The figures below are derived by hand from Part 4 and QA-208 (GR-11), not read from the engine:
//   Alpha (y21-a, y21-b, load-7, plan): 10 days at 0.56 a day (50% and 20% at 80% availability) = 17.857 days: 17 full days and 6/7 of the 18th, Feb 1-25 (Feb 15 is a holiday, OWN-D99)
//   Gamma (load-7): 30 days at 0.32 from Jan 15 = 93.75 days: the work ends May 28, outside the Jan-Mar range, so its cells are the plain allocation
//   Beta (plan): 26 days at 0.58 (Casey 40% at 70%, Devon 30% at 100%) from Dec 4 = 44.83 days: Dec 19 + Jan 19 + Feb 1-9, the last day 24/29 used
//   Gamma (plan): 10 days at 0.53 (Blake 40% at 80%, Casey 30% at 70%) from Dec 4 = 18.87 days: the work ends Dec 31, that day 46/53 used
//   Delta (plan): 5 days at 0.70 (Blake 70% at 80%, Casey 20% at 70%) from Dec 4 = 7.14 days: the work ends Dec 15, that day 1/7 used
//   Epsilon (plan): 7 days at 0.25 (Devon 25% at 100%) from Dec 4 = 28 days exactly: Dec 19 + Jan 4-14
// OWN-D49 (end-to-end F-06): days before the anchor carry nothing (they kept the plain allocation before): in load-7 (today 2027-01-15) Gamma's January
// is Jan 15-29, 10 of 19 working days (OWN-D99: Jan 1 and Jan 18 are holidays): 40 x 10 / 19 = 21.052632 % and 0.32 x 10 = 3.2 days (40 and 6.08 before); in the plan fixture (today
// 2026-12-04) Dec 1-3 carry nothing. Eta is an event and is untouched.
// OWN-D52: a quarter cell is the peak month of the quarter (the average before).
const GAMMA_JAN = (40 * 10) / 19;
const ALPHA_DAYS = 18 - 1 / 7; // the days Alpha's people carry in February
const BETA_FEB_DAYS = 7 - 5 / 29;
// OWN-D49: December counts from the anchor Dec 4 only (Dec 1-3 carried the plain allocation before: 3 + 19 - 7/53 and 3 + 8 - 6/7)
const GAMMA_DEC_DAYS = 19 - 7 / 53;
const DELTA_DEC_DAYS = 8 - 6 / 7;
const DEC_FROM_ANCHOR = 19; // Dec 4-31 has 19 of December's 22 working days (OWN-D99: Dec 25 is a holiday)
const close = (actual: readonly number[], expected: readonly number[]): void => {
  expect(actual).toHaveLength(expected.length);
  expected.forEach((value, i) => expect(actual[i], `index ${i}`).toBeCloseTo(value, 9));
};

describe('P5b load', () => {
  it('P05-AC-11 [unit] BR-LOAD goldens: y21-a cells, the section 7 fixture, all 14 sub-rules, bands at every threshold, over 110.05 (OWN-D74), and the QA-208 plan anchors', async () => {
    // ---- y21-a (BR-FINISH-12 example (a)): Avery February 17 6/7 x 50 / 19 = 47.0, Blake 17 6/7 x 20 / 19 = 18.8 (OWN-D38: the 18th day is 6/7 used; OWN-D99: February has 19 working days)
    {
      const { today, snapshot } = goldenPlan('y21-a', 'a');
      const load = computeLoad(snapshot, today);
      expect(load.months.map((m) => m.label).slice(0, 3)).toEqual(['Jan 27', 'Feb 27', 'Mar 27']);
      expect(rowOf(load, 'per_avery').allocated[1]).toBeCloseTo((50 * ALPHA_DAYS) / 19, 9);
      expect(rowOf(load, 'per_avery').cell[1]).toBe('47.0%');
      expect(rowOf(load, 'per_blake').allocated[1]).toBeCloseTo((20 * ALPHA_DAYS) / 19, 9);
      expect(rowOf(load, 'per_blake').cell[1]).toBe('18.8%');
      expect(load.team[1]).toBeCloseTo(10, 9); // the project's load is its remaining work, exactly
      // y21-b: the milestone holds the End date at 03-15 and carries no load (OWN-D38): the work still ends Feb 25, so February is as in (a) and
      // March is nothing (before: February 50.0 and March 11 x 50 / 23 = 23.9)
      const b = goldenPlan('y21-b', 'b');
      const loadB = computeLoad(b.snapshot, b.today);
      expect(rowOf(loadB, 'per_avery').allocated[1]).toBeCloseTo((50 * ALPHA_DAYS) / 19, 9);
      expect(rowOf(loadB, 'per_avery').allocated[2]).toBe(0);
      expect(rowOf(loadB, 'per_avery').assigned[2]).toBe(true); // still on the project in March, with nothing to carry
      expect((loadB.team[1] as number) + (loadB.team[2] as number)).toBeCloseTo(10, 9);
      // BR-LOAD-14: schedules from opts.schedules win over the snapshot's own
      const viaOpts = computeLoad(snapshot, today, { schedules: computeSchedules(b.snapshot, b.today) });
      expect(rowOf(viaOpts, 'per_avery').allocated[1]).toBeCloseTo((50 * ALPHA_DAYS) / 19, 9);
      expect(rowOf(viaOpts, 'per_avery').allocated[2]).toBe(0);
      expect(rowOf(viaOpts, 'per_avery').assigned[2]).toBe(true); // the load period follows the schedules given: (b)'s End date is 03-15
    }

    // ---- the section 7 load fixture, today 2027-01-15, range Jan-Mar 2027 (working days 19 / 19 / 23)
    const { today, snapshot } = goldenPlan('load-7', 'load');
    const range = { fromMonth: '2027-01', toMonth: '2027-03' };
    const load = computeLoad(snapshot, today, range);
    expect(load.variant).toBe('mid'); // BR-LOAD-2: accepted, echoed, no effect
    expect(computeLoad(snapshot, today, { ...range, variant: 'high' }).rows.map((r) => r.allocated)).toEqual(load.rows.map((r) => r.allocated));
    expect(load.rows.map((r) => r.personId)).toEqual(['per_avery', 'per_blake']); // Casey holds no allocation: not a load person (BR-LOAD-1)
    const avery = rowOf(load, 'per_avery');
    const blake = rowOf(load, 'per_blake');
    // OWN-D38: February is Gamma 40 + Alpha 50 x 17 6/7 / 19 = 46.992481 + the event Beta 60 x 9 / 19 = 28.421053 = 115.413534; Gamma's work runs past March
    const averyCells = [GAMMA_JAN, 40 + (50 * ALPHA_DAYS) / 19 + (60 * 9) / 19, 66.086956522];
    close(avery.allocated, averyCells);
    expect(avery.cell).toEqual(['21.1%', '115.4%', '66.1%']);
    expect(avery.band).toEqual(['light', 'heavy', 'light']);
    expect(avery.over).toEqual([false, true, false]); // BR-LOAD-10
    close(avery.workDays, [3.2, 6.08 + 0.4 * ALPHA_DAYS + 4.32, 12.16]); // OWN-D49: January 0.32 x 10 // Alpha: 0.4 a day for 17 6/7 days = 7.142857 (7.2 before)
    close(avery.availableDays, [15.2, 15.2, 18.4]);
    expect(avery.availability).toEqual([80, 80, 80]);
    close(blake.allocated, [0, (20 * ALPHA_DAYS) / 19, 0]);
    expect(blake.cell).toEqual(['—', '18.8%', '—']); // not assigned in January and March
    close(blake.workDays, [0, 0.16 * ALPHA_DAYS, 0]);
    close(load.team, [3.2, 20.4, 12.16]); // OWN-D49: January 3.2. BR-LOAD-8: February is Gamma 6.08 + Alpha's 10 days + the event 4.32
    close(load.teamAvailableDays, [30.4, 30.4, 36.8]);
    expect(load.overAllocated).toEqual(['per_avery']);
    expect(load.unownedProjectIds).toEqual([]); // Beta is an event and Avery holds an allocation (BR-LOAD-5)
    expect(load).not.toHaveProperty('missingCapacity'); // OWN-D51: no missing-capacity list
    // BR-LOAD-13: the range is exactly Q2 FY2027 with S = 10
    expect(load.quarters.map((q) => q.label)).toEqual(['Q2 FY2027']);
    // OWN-D52: the quarter is its peak month, February 115.413534 (the average before), heavy and over
    expect(avery.qAllocated[0]).toBeCloseTo(40 + (50 * ALPHA_DAYS) / 19 + (60 * 9) / 19, 9);
    expect(avery.qCell).toEqual(['115.4%']);
    expect(avery.qBand).toEqual(['heavy']);
    expect(avery.qOver).toEqual([true]);
    expect(load.teamQ[0]).toBeCloseTo(35.76, 9); // a sum, not a peak: 3.2 + 20.4 + 12.16
    // BR-LOAD-11 (OWN-D24: project start-date order): Avery February is three contributions that sum to the cell
    const feb = load.contributions.filter((c) => c.key === 'per_avery' && c.monthIndex === 2027 * 12 + 1);
    expect(feb.map((c) => [c.assignmentId, c.allocationPercent, c.activeDays, c.weekdays, c.projectId])).toEqual([
      ['asg_g1', 40, 19, 19, 'prj_gamma'], ['asg_a1', 50, 18, 19, 'prj_alpha'], ['asg_b1', 60, 9, 19, 'prj_beta'],
    ]);
    close(feb.map((c) => c.allocated), [40, (50 * ALPHA_DAYS) / 19, (60 * 9) / 19]); // the partly used 18th day is an active day; the percentage counts 17 6/7
    close(feb.map((c) => c.workDays), [6.08, 0.4 * ALPHA_DAYS, 4.32]);
    expect(feb.reduce((s, c) => s + c.allocated, 0)).toBeCloseTo(avery.allocated[1] as number, 9);
    expect(feb.reduce((s, c) => s + c.workDays, 0)).toBeCloseTo(avery.workDays[1] as number, 9);
    expect(feb.every((c) => !c.restricted)).toBe(true);
    // the default window (Jan-Dec 2027) shows the same February cell
    expect(rowOf(computeLoad(snapshot, today), 'per_avery').allocated[1]).toBeCloseTo(averyCells[1] as number, 9);

    // BR-LOAD-1 order: peopleOrder first (ids that are not load people are skipped), then first appearance
    const ordered = computeLoad({ ...snapshot, settings: { ...snapshot.settings, peopleOrder: ['per_casey', 'per_blake'] } }, today, range);
    expect(ordered.rows.map((r) => r.personId)).toEqual(['per_blake', 'per_avery']);
    // personKinds is a display filter: rows only, the team ignores it
    const byKind = computeLoad({ ...snapshot, people: snapshot.people.map((p) => (p.id === 'per_blake' ? { ...p, kind: 'placeholder' } : p)) }, today, { ...range, personKinds: ['team'] });
    expect(byKind.rows.map((r) => r.personId)).toEqual(['per_avery']);
    close(byKind.team, [3.2, 20.4, 12.16]);
    // BR-LOAD-4 and BR-LOAD-5: an allocation-less assignment is "assigned" in every month its project touches and claims nothing (Gamma runs to 2027-05-28,
    // so April and May); a work project with no allocation, and one whose only allocation is 0, differ in unownedProjectIds
    const extra = computeLoad({
      ...snapshot,
      projects: [...snapshot.projects, { ...(snapshot.projects[0] as (typeof snapshot.projects)[number]), id: 'prj_none', key: 'none-owned', title: 'None', rank: 4, startDate: '2027-01-04', sizeDays: 5 }, { ...(snapshot.projects[0] as (typeof snapshot.projects)[number]), id: 'prj_zero', key: 'zero-owned', title: 'Zero', rank: 5, startDate: '2027-01-04', sizeDays: 5 }],
      assignments: [...snapshot.assignments,
        { id: 'asg_w', projectId: 'prj_gamma', personId: 'per_blake', allocationPercent: null, sortOrder: 2 },
        { id: 'asg_z', projectId: 'prj_zero', personId: 'per_blake', allocationPercent: 0, sortOrder: 1 }],
    }, today, { fromMonth: '2027-04', toMonth: '2027-07' });
    const blakeExtra = rowOf(extra, 'per_blake');
    expect(blakeExtra.assigned).toEqual([true, true, true, true]); // April and May: Gamma's span; every month: prj_zero has no schedule, so its assignment has no end (UC-14, OWN-D63)
    expect(blakeExtra.cell).toEqual(['', '', '', '']);
    expect(extra.unownedProjectIds).toEqual(['prj_none']); // prj_zero holds an allocation of 0: unscheduled, not unowned
    expect(extra.contributions.filter((c) => c.assignmentId === 'asg_z').every((c) => c.allocated === 0)).toBe(true);

    // BR-GEN-11: hidden allocation is counted, merged in one contribution listed last; a user filter drops items and recomputes
    const hidden = computeLoad(snapshot, today, { ...range, view: { hiddenProjectIds: ['prj_gamma'] } });
    const hiddenFeb = hidden.contributions.filter((c) => c.key === 'per_avery' && c.monthIndex === 2027 * 12 + 1);
    expect(hiddenFeb.map((c) => c.projectId)).toEqual(['prj_alpha', 'prj_beta', null]);
    expect(hiddenFeb[2]).toMatchObject({ restricted: true, assignmentId: null, allocationPercent: null, activeDays: null });
    expect(hiddenFeb[2]?.allocated).toBeCloseTo(40, 9);
    close(rowOf(hidden, 'per_avery').allocated, averyCells); // the totals are unchanged
    const filtered = computeLoad(snapshot, today, { ...range, view: { projectIds: ['prj_alpha'] } });
    close(rowOf(filtered, 'per_avery').allocated, [0, (50 * ALPHA_DAYS) / 19, 0]);
    expect(filtered.rows.map((r) => r.personId)).toEqual(['per_avery', 'per_blake']); // the person rows stay
    expect(filtered.overAllocated).toEqual([]);
    close(rowOf(filtered, 'per_avery').availableDays, [15.2, 15.2, 18.4]);
    // a hidden project dropped by the user filter drops its allocation too
    const both = computeLoad(snapshot, today, { ...range, view: { projectIds: ['prj_alpha'], hiddenProjectIds: ['prj_gamma'] } });
    close(rowOf(both, 'per_avery').allocated, [0, (50 * ALPHA_DAYS) / 19, 0]);
    expect(computeLoad(snapshot, today, { ...range, view: { hiddenProjectIds: ['prj_gamma'] } }).unownedProjectIds).toEqual([]);

    // ---- BR-LOAD-9 and -10: bands at every threshold, +-0.0001, and the over flag (OWN-D72 default 0.75 / 0.9 / 1.1 / 1.3 / 1.5). Over-allocated (OWN-D74) starts above 110.05, where `full` ends.
    const bands = [0.75, 0.9, 1.1, 1.3, 1.5];
    const sweep: [number, string, boolean][] = [
      [0, 'none', false], [0.0001, 'light', false], [74.9999, 'light', false], [74.99, 'light', false], [75, 'under', false], [75.0001, 'under', false],
      [89.9999, 'under', false], [90, 'full', false], [90.0001, 'full', false], [100, 'full', false],
      [100.0499, 'full', false], [100.05, 'full', false], [100.0501, 'full', false], [105, 'full', false], [110, 'full', false],
      [110.0499, 'full', false], [110.05, 'full', false], [110.0501, 'heavy', true], [110.06, 'heavy', true], [130, 'heavy', true],
      [130.0499, 'heavy', true], [130.0501, 'over', true], [130.06, 'over', true],
      [149.9999, 'over', true], [149.99, 'over', true], [150, 'critical', true], [150.0001, 'critical', true],
    ];
    for (const [allocated, band, over] of sweep) {
      expect(loadBand(allocated / 100, bands), `${allocated} band`).toBe(band);
      expect(isOverAllocated(allocated), `${allocated} over`).toBe(over);
      expect(over, `${allocated}: over exactly when the band is heavy or worse`).toBe(['heavy', 'over', 'critical'].includes(band));
    }
    // a different band set moves the thresholds
    expect(loadBand(0.8, [0.9, 1, 1.1, 1.3, 1.6])).toBe('light');

    // ---- QA-208 anchors on the stored plan fixture (today 2026-12-04, window Dec 2026 - Nov 2027)
    const { data } = await loadedFixture();
    const plan = planCalc(data);
    const planLoad = computeLoad(plan, '2026-12-04');
    const key = (name: string): string => (plan.people.find((p) => p.name === name) as (typeof plan.people)[number]).id;
    expect(planLoad.months.map((m) => m.label)).toEqual(['Dec 26', 'Jan 27', 'Feb 27', 'Mar 27', 'Apr 27', 'May 27', 'Jun 27', 'Jul 27', 'Aug 27', 'Sep 27', 'Oct 27', 'Nov 27']);
    const a = rowOf(planLoad, key('Avery'));
    expect(a.allocated[2]).toBeCloseTo((50 * ALPHA_DAYS) / 19, 9); // OWN-D38: 47.0
    expect(a.band[2]).toBe('light');
    expect(a.cell[0]).toBe(''); // assigned, no allocation
    expect(a.cell[3]).toBe('—'); // from March on
    const b = rowOf(planLoad, key('Blake'));
    // OWN-D38: Blake's entered allocations add to 110% (Delta 70 + Gamma 40), but Delta's 5 days are done on Dec 15 and Gamma's 10 on Dec 31; a milestone
    // holds both End dates at Jan 29 and carries no load. December from the anchor (OWN-D49): 70 x 7 1/7 / 22 + 40 x 18 46/53 / 22 = 22.727273 + 34.305317
    // = 57.0 (more with Dec 1-3; 110 in both months, heavy and over-allocated, before OWN-D38); January: nothing. Nobody in the plan fixture passes 110.05.
    expect(b.allocated[0]).toBeCloseTo((70 * DELTA_DEC_DAYS) / 22 + (40 * GAMMA_DEC_DAYS) / 22, 9);
    expect(b.allocated[1]).toBe(0);
    expect(b.assigned[1]).toBe(true);
    expect(b.allocated[2]).toBeCloseTo((20 * ALPHA_DAYS) / 19, 9);
    expect(b.cell[0]).toBe('57.0%');
    expect(b.cell[2]).toBe('18.8%');
    expect(b.band[0]).toBe('light');
    expect(b.over.slice(0, 3)).toEqual([false, false, false]);
    // Casey December from the anchor (OWN-D49): Beta 40 x 19 / 22 (its work runs on) + Delta 20 x 7 1/7 / 22 + Gamma 30 x 18 46/53 / 22
    // = 34.545455 + 6.493506 + 25.728988 = 66.8, light (90 before OWN-D38); February: Beta's last seven days, 40 x 6 24/29 / 19 = 14.4
    expect(rowOf(planLoad, key('Casey')).allocated[0]).toBeCloseTo((40 * DEC_FROM_ANCHOR) / 22 + (20 * DELTA_DEC_DAYS) / 22 + (30 * GAMMA_DEC_DAYS) / 22, 9);
    expect(rowOf(planLoad, key('Casey')).cell[0]).toBe('66.8%');
    expect(rowOf(planLoad, key('Casey')).band[0]).toBe('light');
    expect(rowOf(planLoad, key('Casey')).allocated[1]).toBeCloseTo(40, 9);
    expect(rowOf(planLoad, key('Casey')).allocated[2]).toBeCloseTo((40 * BETA_FEB_DAYS) / 19, 9);
    const devon = rowOf(planLoad, key('Devon'));
    // Devon December from the anchor (OWN-D49): (Beta 30 + Epsilon 25) x 19 / 22 = 47.5 (55 with Dec 1-3). January: Beta 30 + Epsilon 25 x 9 / 19 = 41.8 (its 7 days are done on Jan 14).
    // February: Beta 30 x 6 24/29 / 19 = 10.8. March to May: nothing (before: Epsilon 25, 25 and 6.0 up to its milestone on May 8)
    expect(devon.allocated[0]).toBeCloseTo((55 * DEC_FROM_ANCHOR) / 22, 9);
    expect(devon.allocated[1]).toBeCloseTo(30 + (25 * 9) / 19, 9);
    expect(devon.allocated[2]).toBeCloseTo((30 * BETA_FEB_DAYS) / 19, 9);
    expect(devon.allocated.slice(3, 7)).toEqual([0, 0, 0, 0]);
    expect(devon.assigned.slice(3, 6)).toEqual([true, true, true]); // still on Epsilon up to its End date
    const hire = rowOf(planLoad, key('New Hire'));
    // New Hire is on the event Eta (2026-10-05 to 2027-09-30) at 20%
    // UC-17 (OWN-D64): Eta is paused, and a paused project loads no one (20% in December to September before)
    for (let m = 0; m <= 9; m += 1) expect(hire.allocated[m], `New Hire month ${m}`).toBe(0);
    expect(hire.allocated[10]).toBe(0);
    // the team's December work from the anchor (OWN-D49): Beta 19 x 0.58 + Gamma 18 46/53 x 0.53 + Delta 7 1/7 x 0.70 + Epsilon 19 x 0.25 = 11.02 + 10 + 5 + 4.75
    // = 30.77
    expect(planLoad.team[0]).toBeCloseTo(30.77, 9); // UC-17: without the paused Eta
    // a project's load is exactly its remaining work: Gamma 10 and Delta 5
    expect(GAMMA_DEC_DAYS * 0.53).toBeCloseTo(10, 9);
    expect(DELTA_DEC_DAYS * 0.7).toBeCloseTo(5, 9);
    // April: the event Eta only, New Hire 22 x 0.20
    expect(planLoad.team[4]).toBe(0); // UC-17: the paused Eta loads no one (4.4 before)
    expect(a.availableDays[2]).toBeCloseTo(15.2, 9);
    expect(planLoad.overAllocated).toEqual([]); // OWN-D38: nobody passes the over-allocation limit once the load stops where the work ends (Blake did, at 110, before)
    expect(planLoad.rows.map((r) => r.name)).toEqual(['Avery', 'Blake', 'Casey', 'Devon', 'New Hire']); // peopleOrder, then first appearance
    expect(planLoad).not.toHaveProperty('missingCapacity'); // OWN-D51: no missing-capacity list
    // Devon's unset capacity counts 100 %: December workDays from the anchor 19 x (0.30 + 0.25) = 10.45
    expect(devon.workDays[0]).toBeCloseTo(10.45, 9);
  });

  it('P05-AC-35 [unit] BR-LOAD-13 quarters, teamQ, unownedProjectIds and qAllocated/qBand/qCell on the plan fixture (the explainQuarterLoad clause is carried to R3-EXPLAIN)', async () => {
    const { data } = await loadedFixture();
    const plan = planCalc(data);
    const idOf = (key: string): string => plan.keyToId[key] as string;
    const personOf = (name: string): string => (plan.people.find((p) => p.name === name) as (typeof plan.people)[number]).id;
    const load = computeLoad(plan, '2026-12-04');
    // the window Dec 2026 - Nov 2027 starts in Q1 FY2027; the last quarter holds October and November only
    expect(load.quarters.map((q) => q.label)).toEqual(['Q1 FY2027', 'Q2 FY2027', 'Q3 FY2027', 'Q4 FY2027', 'Q1 FY2028']);
    const avery = rowOf(load, personOf('Avery'));
    const blake = rowOf(load, personOf('Blake'));
    // OWN-D38: the month cells are the ones derived at the top of this file. OWN-D52: a quarter cell is its peak month (the average before)
    expect(avery.qAllocated[1]).toBeCloseTo((50 * ALPHA_DAYS) / 19, 9); // max(0, 47.0, 0)
    expect(avery.qCell[1]).toBe('47.0%');
    expect(avery.qBand[1]).toBe('light');
    expect(avery.qOver[1]).toBe(false);
    const blakeDec = (70 * DELTA_DEC_DAYS) / 22 + (40 * GAMMA_DEC_DAYS) / 22; // 57.0 (OWN-D49)
    expect(blake.qAllocated[1]).toBeCloseTo((20 * ALPHA_DAYS) / 19, 9); // max(0, 18.8, 0)
    expect(blake.qCell[1]).toBe('18.8%');
    expect(blake.qAllocated[0]).toBeCloseTo(blakeDec, 9); // the partial first quarter holds December only
    expect(blake.qBand[0]).toBe('light');
    // a quarter's team work is the sum of its months' days (Part 4 decision)
    load.quarters.forEach((_, q) => {
      const months = load.months.filter((m) => m.index >= (load.quarters[q] as { startMonth: number }).startMonth && m.index <= (load.quarters[q] as { endMonth: number }).endMonth);
      expect(load.teamQ[q]).toBeCloseTo(months.reduce((s, m) => s + (load.team[m.index - (load.months[0] as { index: number }).index] as number), 0), 9);
    });
    expect(load.teamQ[0]).toBeCloseTo(30.77, 9); // UC-17: the paused Eta loads no one; // December only, a sum
    // a quarter cell is '—' only when the person is not assigned in any of its months
    const hire = rowOf(load, personOf('New Hire'));
    expect(hire.qCell[0]).toBe(''); // UC-17: assigned, and the paused Eta loads no one
    expect(hire.qCell[2]).toBe('');
    // unownedProjectIds (OWN-D24: start-date order, no start date last): owner sigma, zeta, kappa; planner-a (sigma hidden) and the viewer (delta and sigma hidden): zeta, kappa
    expect(load.unownedProjectIds).toEqual([idOf('restricted-sigma'), idOf('zeta-portal-refresh'), idOf('kappa-vendor-review')]);
    const plannerA = computeLoad(plan, '2026-12-04', { view: { hiddenProjectIds: [idOf('restricted-sigma')] } });
    expect(plannerA.unownedProjectIds).toEqual([idOf('zeta-portal-refresh'), idOf('kappa-vendor-review')]);
    const viewer = computeLoad(plan, '2026-12-04', { view: { hiddenProjectIds: [idOf('restricted-delta'), idOf('restricted-sigma')] } });
    expect(viewer.unownedProjectIds).toEqual([idOf('zeta-portal-refresh'), idOf('kappa-vendor-review')]);
    // the viewer's load equals the owner's numbers (hidden work is merged, never dropped) with one unnamed contribution for Delta
    expect(rowOf(viewer, personOf('Blake')).allocated[0]).toBeCloseTo(blakeDec, 9);
    const hiddenCells = viewer.contributions.filter((c) => c.restricted && c.key === personOf('Blake') && c.monthIndex === 2026 * 12 + 11);
    expect(hiddenCells).toHaveLength(1);
    expect(hiddenCells[0]?.allocated).toBeCloseTo((70 * DELTA_DEC_DAYS) / 22, 9);
  });
});

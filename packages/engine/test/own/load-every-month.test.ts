import { describe, expect, it } from 'vitest';
import { computeLoad, computeSchedules, planHealth, scheduleNotes } from '../../src/index.ts';
import { loadWindow, monthsText } from '../../src/load.ts';
import type { PlanCalcSnapshot } from '../../src/calc-types.ts';

// Owner 2026-12-30: the schedule notes and the plan health look at every month that has load, not only at the default window (12 months from December 2026 here:
// to November 2027). Synthetic data only. An event carries its allocations on each of its days, so two at 100 % and 50 % read 150 %.
const SETTINGS = {
  fiscalYearStartMonth: 1, windowMonths: 12, loadBands: [0.75, 0.9, 1.1, 1.3, 1.5], dependencySoonDays: 30, staleDaysDefault: 30, peopleOrder: [], horizonNotes: [],
  sizeBands: [{ size: 'XS', maxDays: 5 }, { size: 'S', maxDays: 15 }, { size: 'M', maxDays: 30 }, { size: 'L', maxDays: 60 }, { size: 'XL', maxDays: null }],
};
const TODAY = '2026-12-04';
type Row = Record<string, unknown>;
const project = (id: string, over: Row): Row => ({
  id, key: id.slice(4), title: id.slice(4), type: 'event', lifecycle: 'active', rank: 1, groupId: null, startDate: null, finishDate: null, sizeDays: null, remainingDays: null, epic: null, remainingAsOf: null, goalIds: [], visibility: 'normal',
  restrictedTo: [], brief: 'B', closure: null, nextMilestoneNumber: 9, ...over,
});
const on = (projectId: string, allocationPercent: number, personId = 'per_a'): Row => ({ id: `asg_${projectId}_${personId}`, projectId, personId, allocationPercent, sortOrder: 1 });
const plan = (projects: Row[], assignments: Row[], over: Row = {}): PlanCalcSnapshot => ({
  settings: SETTINGS, events: [], milestones: [], tasks: [], dependencies: [], waits: [], goals: [], groups: [], people: [{ id: 'per_a', name: 'Avery', kind: 'team', capacity: [] }], projects, assignments, ...over,
}) as unknown as PlanCalcSnapshot;
const last = (snapshot: PlanCalcSnapshot): string => loadWindow(snapshot, TODAY).to.slice(0, 7);
const note = (snapshot: PlanCalcSnapshot) => scheduleNotes(snapshot, TODAY).find((one) => one.code === 'person.over_allocated');
const finding = (snapshot: PlanCalcSnapshot, opts = {}) => planHealth(snapshot, TODAY, opts).checks.find((check) => check.id === 'load')?.findings[0];
const pair = (startDate: string, finishDate: string): PlanCalcSnapshot => plan([project('prj_one', { startDate, finishDate }), project('prj_two', { startDate, finishDate })], [on('prj_one', 100), on('prj_two', 50)]);

describe('the checks read every month that has load', () => {
  it('an overload after the default window, and one more than 36 months away, are in the notes and in the health', () => {
    for (const [start, end, label] of [['2028-02-01', '2028-02-29', 'Feb 28'], ['2030-06-01', '2030-06-30', 'Jun 30']] as const) {
      const snapshot = pair(start, end);
      expect(note(snapshot)?.text).toBe(`Avery is allocated over 110% in ${label} (peak 150%)`);
      expect(finding(snapshot)?.message).toBe(`Avery is allocated over 110% in ${label} (peak 150%)`);
      expect(planHealth(snapshot, TODAY).window).toEqual({ from: '2026-12-01', to: end });
    }
  });

  it('the health of a range that is asked for is of that range', () => {
    expect(finding(pair('2028-02-01', '2028-02-29'), { fromMonth: '2026-12', toMonth: '2027-11' })).toBeUndefined();
    expect(planHealth(pair('2028-02-01', '2028-02-29'), TODAY, { fromMonth: '2026-12', toMonth: '2027-11' }).window).toEqual({ from: '2026-12-01', to: '2027-11-30' });
  });

  it('the last month: never before the end of the default window; the end of an event; the last day of the work and not an End date that a milestone holds; what loads no one does not count', () => {
    expect(last(plan([], []))).toBe('2027-11');
    expect(last(pair('2027-02-01', '2027-02-26'))).toBe('2027-11');
    expect(last(pair('2028-02-01', '2028-02-29'))).toBe('2028-02');
    const work = plan([project('prj_w', { type: 'work', startDate: '2027-12-01', sizeDays: 30 })], [on('prj_w', 100)], { milestones: [{ id: 'mil_1', projectId: 'prj_w', kind: 'milestone', number: 1, name: 'M', date: '2029-05-01', deadlineType: null, status: 'upcoming' }] });
    expect(computeSchedules(work, TODAY)['prj_w']).toMatchObject({ finish: '2029-05-01' });
    expect(last(work)).toBe(computeSchedules(work, TODAY)['prj_w']?.effortFinish?.slice(0, 7));
    const far = { startDate: '2029-01-01', finishDate: '2029-01-31' };
    expect(last(plan([project('prj_e', { ...far, lifecycle: 'paused' })], [on('prj_e', 100)]))).toBe('2027-11');
    expect(last(plan([project('prj_e', { ...far, lifecycle: 'cancelled' })], [on('prj_e', 100)]))).toBe('2027-11');
    expect(last(plan([project('prj_e', far)], [on('prj_e', 0)]))).toBe('2027-11');
    expect(last(plan([project('prj_e', far)], [on('prj_e', 100)], { people: [{ id: 'per_a', name: 'Avery', kind: 'stakeholder', capacity: [] }] }))).toBe('2027-11');
  });

  it('work with no End date is followed for five years from its start, and its months are named as a run', () => {
    const snapshot = plan([project('prj_w', { type: 'work', startDate: '2027-01-01', sizeDays: 5000 })], [on('prj_w', 120)]);
    expect(computeSchedules(snapshot, TODAY)['prj_w']?.state).toBe('beyond-horizon');
    expect(last(snapshot)).toBe('2032-01');
    expect(note(snapshot)?.text).toBe('Avery is allocated over 110% in Jan 27 to Jan 32 (peak 120%)');
  });

  it('no month after the last one has load: generated plans, read for ten years', () => {
    let next = 7;
    const random = (n: number): number => { next = (next * 48271) % 2147483647; return next % n; };
    const day = (): string => `${2026 + random(5)}-${String(1 + random(12)).padStart(2, '0')}-${String(1 + random(28)).padStart(2, '0')}`;
    for (let i = 0; i < 300; i += 1) {
      const projects = Array.from({ length: 1 + random(4) }, (_, n) => {
        const [a, b] = [day(), day()].sort() as [string, string];
        return random(3) === 0 ? project(`prj_${n}`, { startDate: a, finishDate: b }) : project(`prj_${n}`, { type: 'work', startDate: a, sizeDays: 1 + random(400) });
      });
      const snapshot = plan(projects, projects.map((p) => on(p.id as string, 40 + random(90))));
      const schedules = computeSchedules(snapshot, TODAY);
      if (Object.values(schedules).some((schedule) => schedule.state === 'beyond-horizon')) continue;
      const window = loadWindow(snapshot, TODAY, schedules);
      for (const fromMonth of ['2026-12', '2029-12', '2032-12']) {
        const load = computeLoad(snapshot, TODAY, { fromMonth, toMonth: `${Number(fromMonth.slice(0, 4)) + 2}-12`, schedules });
        load.months.forEach((month, at) => { if (month.start > window.to) expect(load.rows[0]?.allocated[at], `plan ${i}, ${month.label}`).toBe(0); });
      }
    }
  });

  it('up to twelve months are named one by one, more as runs', () => {
    const month = (index: number) => ({ index, label: `m${index}` });
    expect(monthsText([1, 2, 3].map(month))).toBe('m1, m2, m3');
    expect(monthsText([...Array.from({ length: 12 }, (_, i) => i + 1), 20].map(month))).toBe('m1 to m12, m20');
  });
});

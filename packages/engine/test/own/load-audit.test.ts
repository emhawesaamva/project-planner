// Owner 2026-12-29, the load audit: every way a person's load can change, checked one at a time and mixed, against a second calculation that shares no code
// with the engine (`load-oracle.ts`, where the rules are written out). Synthetic data only.
import { describe, expect, it } from 'vitest';
import { computeLoad, computeSchedules } from '../../src/index.ts';
import type { PlanCalcSnapshot } from '../../src/calc-types.ts';
import { ORACLE_LAST_DAY, iso, num, oracleLoad, working } from './load-oracle.ts';
import type { OAssignment, OPerson, OPlan, OProject, OTask, OWait } from './load-oracle.ts';

const SETTINGS = {
  fiscalYearStartMonth: 1, windowMonths: 12, loadBands: [0.75, 0.9, 1.1, 1.3, 1.5], dependencySoonDays: 30, staleDaysDefault: 30, peopleOrder: [] as string[],
  sizeBands: [{ size: 'XS', maxDays: 5 }, { size: 'S', maxDays: 15 }, { size: 'M', maxDays: 30 }, { size: 'L', maxDays: 60 }, { size: 'XL', maxDays: null }],
};
const TODAY = '2027-03-10'; // a Wednesday
const RANGE = { fromMonth: '2027-01', toMonth: '2027-12' };

const person = (id: string, over: Partial<OPerson> = {}): OPerson => ({ id, name: id, kind: 'team', capacity: [], ...over });
const work = (id: string, over: Partial<OProject> = {}): OProject => ({ id, key: id, type: 'work', lifecycle: 'active', startDate: '2027-03-01', finishDate: null, sizeDays: 20, remainingDays: null, ...over });
const event = (id: string, startDate: string | null, finishDate: string | null, over: Partial<OProject> = {}): OProject => ({ id, key: id, type: 'event', lifecycle: 'active', startDate, finishDate, sizeDays: null, remainingDays: null, ...over });
const on = (projectId: string, personId: string | null, allocationPercent: number | null, sortOrder = 1): OAssignment => ({ id: `asg_${projectId}_${personId}_${sortOrder}`, projectId, personId, allocationPercent, sortOrder });
const plan = (over: Partial<OPlan> = {}): OPlan => ({ people: [person('a')], projects: [work('p')], tasks: [], assignments: [on('p', 'a', 100)], waits: [], ...over });

const snapshotOf = (p: OPlan, milestones: { projectId: string; date: string }[] = []): PlanCalcSnapshot => ({
  settings: SETTINGS as never,
  people: p.people as never,
  events: [],
  projects: p.projects.map((project) => ({ ...project, title: project.id, rank: null, groupId: null })) as never,
  milestones: milestones.map((m, i) => ({ id: `mil_${i}`, projectId: m.projectId, kind: 'milestone', number: i + 1, name: 'M', date: m.date, deadlineType: null, status: 'upcoming' })) as never,
  tasks: p.tasks as never,
  assignments: p.assignments as never,
  dependencies: [],
  waits: p.waits.map((wait) => ({ ...wait, name: 'W' })),
});

/** Every difference between the engine and the oracle for one plan, as lines; empty when they agree. */
function differences(p: OPlan, today = TODAY, range = RANGE, milestones: { projectId: string; date: string }[] = []): string[] {
  const snapshot = snapshotOf(p, milestones);
  const engine = computeLoad(snapshot, today, range);
  const oracle = oracleLoad(p, today, range.fromMonth, range.toMonth);
  const out: string[] = [];
  const ids = (list: readonly string[]): string => [...list].sort().join(',');
  if (ids(engine.rows.map((row) => row.personId)) !== ids(oracle.rows.map((row) => row.personId))) out.push(`rows: engine ${ids(engine.rows.map((row) => row.personId))}, oracle ${ids(oracle.rows.map((row) => row.personId))}`);
  for (const expected of oracle.rows) {
    const row = engine.rows.find((one) => one.personId === expected.personId);
    if (!row) continue;
    expected.cells.forEach((cell, i) => {
      const ym = engine.months[i]?.start.slice(0, 7);
      const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6;
      if (!near(row.allocated[i] as number, cell.allocated)) out.push(`${expected.personId} ${ym} allocated: engine ${(row.allocated[i] as number).toFixed(4)}, oracle ${cell.allocated.toFixed(4)}`);
      if (!near(row.workDays[i] as number, cell.workDays)) out.push(`${expected.personId} ${ym} workDays: engine ${(row.workDays[i] as number).toFixed(4)}, oracle ${cell.workDays.toFixed(4)}`);
      if (!near(row.availableDays[i] as number, cell.availableDays)) out.push(`${expected.personId} ${ym} availableDays: engine ${(row.availableDays[i] as number).toFixed(4)}, oracle ${cell.availableDays.toFixed(4)}`);
      if (row.over[i] !== cell.over) out.push(`${expected.personId} ${ym} over: engine ${row.over[i]}, oracle ${cell.over}`);
    });
    // what the screens add up: a cell is the sum of its lines in the drawer, and the team's work is the sum of the rows
    engine.months.forEach((month, i) => {
      const lines = engine.contributions.filter((c) => c.key === row.key && c.monthIndex === month.index);
      const sum = (pick: (c: (typeof lines)[number]) => number): number => lines.reduce((total, c) => total + pick(c), 0);
      if (Math.abs(sum((c) => c.allocated) - (row.allocated[i] as number)) > 1e-9) out.push(`${row.personId} ${month.start.slice(0, 7)}: the lines add up to ${sum((c) => c.allocated)}, the cell is ${row.allocated[i]}`);
      if (Math.abs(sum((c) => c.workDays) - (row.workDays[i] as number)) > 1e-9) out.push(`${row.personId} ${month.start.slice(0, 7)}: the lines' work adds up to ${sum((c) => c.workDays)}, the row's is ${row.workDays[i]}`);
    });
  }
  engine.months.forEach((_, i) => {
    const rows = engine.rows.reduce((total, row) => total + (row.workDays[i] as number), 0);
    if (Math.abs(rows - (engine.team[i] as number)) > 1e-9) out.push(`team ${i}: ${engine.team[i]} is not the sum of the rows ${rows}`);
  });
  // the walk and the End date agree: a project is endless in the oracle exactly when the engine has no End date for it
  const schedules = computeSchedules(snapshot, today);
  for (const project of p.projects) {
    const state = schedules[project.id]?.state;
    if (project.type === 'work' && project.lifecycle !== 'paused' && (project.deletedAt ?? null) === null && (state === 'beyond-horizon') !== oracle.endless.includes(project.id)) out.push(`${project.id}: engine ${state}, oracle ${oracle.endless.includes(project.id) ? 'endless' : 'not endless'}`);
  }
  return out;
}

/** The engine's row for one person, month by month, rounded as the drawer shows it. */
const figures = (p: OPlan, id = 'a', today = TODAY): string[] => {
  const load = computeLoad(snapshotOf(p), today, RANGE);
  const row = load.rows.find((one) => one.personId === id);
  return row ? row.allocated.map((value) => value.toFixed(1)) : [];
};

// ---- one by one ------------------------------------------------------------------------------------------------------------

/** Every single thing that can change a person's load, each as a change to the base plan: Avery at 100 % on a 20-day project that started 2027-03-01. */
const SINGLES: Record<string, () => OPlan> = {
  'the base plan': () => plan(),
  // the allocation
  'allocation 50 %': () => plan({ assignments: [on('p', 'a', 50)] }),
  'allocation 150 %': () => plan({ assignments: [on('p', 'a', 150)] }),
  'allocation 0 %': () => plan({ assignments: [on('p', 'a', 0)] }),
  'allocation 12.5 %': () => plan({ assignments: [on('p', 'a', 12.5)] }),
  'no allocation entered': () => plan({ assignments: [on('p', 'a', null)] }),
  'taken off the project': () => plan({ assignments: [] }),
  'put on a second project': () => plan({ projects: [work('p'), work('q', { startDate: '2027-04-05', sizeDays: 8 })], assignments: [on('p', 'a', 100), on('q', 'a', 60)] }),
  // the person's capacity
  'capacity 80 % throughout': () => plan({ people: [person('a', { capacity: [{ from: null, percent: 80 }] })] }),
  'capacity 50 % from a day in the month': () => plan({ people: [person('a', { capacity: [{ from: '2027-03-17', percent: 50 }] })] }),
  'capacity 0 for two weeks (leave)': () => plan({ people: [person('a', { capacity: [{ from: '2027-03-15', percent: 0 }, { from: '2027-03-29', percent: 100 }] })] }),
  'capacity 0 from a day on (the person leaves)': () => plan({ people: [person('a', { capacity: [{ from: '2027-03-22', percent: 0 }] })] }),
  'capacity 0 until a day (the person joins later)': () => plan({ people: [person('a', { capacity: [{ from: null, percent: 0 }, { from: '2027-03-22', percent: 100 }] })] }),
  'a capacity row that is "not set" after a number': () => plan({ people: [person('a', { capacity: [{ from: null, percent: 40 }, { from: '2027-03-22', percent: null }] })] }),
  'capacity rows out of order': () => plan({ people: [person('a', { capacity: [{ from: '2027-04-01', percent: 30 }, { from: '2027-03-15', percent: 60 }, { from: null, percent: 90 }] })] }),
  // who the person is
  'a consultant': () => plan({ people: [person('a', { kind: 'consultant' })] }),
  'a planned hire': () => plan({ people: [person('a', { kind: 'placeholder' })] }),
  'a project manager': () => plan({ people: [person('a', { kind: 'project-manager' })], assignments: [on('p', 'a', 150)] }),
  'a stakeholder': () => plan({ people: [person('a', { kind: 'stakeholder' })] }),
  'made inactive': () => plan({ people: [person('a', { active: false })] }),
  // the others on the project (they share the work, so the days it lasts change)
  'a second person joins the project': () => plan({ people: [person('a'), person('b')], assignments: [on('p', 'a', 100), on('p', 'b', 50, 2)] }),
  'the second person has less capacity': () => plan({ people: [person('a'), person('b', { capacity: [{ from: null, percent: 40 }] })], assignments: [on('p', 'a', 100), on('p', 'b', 100, 2)] }),
  'the second person is away when the work ends': () => plan({ people: [person('a'), person('b', { capacity: [{ from: '2027-03-22', percent: 0 }] })], assignments: [on('p', 'a', 100), on('p', 'b', 100, 2)] }),
  'the second person is a stakeholder': () => plan({ people: [person('a'), person('b', { kind: 'stakeholder' })], assignments: [on('p', 'a', 100), on('p', 'b', 100, 2)] }),
  'the second person is inactive': () => plan({ people: [person('a'), person('b', { active: false })], assignments: [on('p', 'a', 100), on('p', 'b', 100, 2)] }),
  'the second person has no allocation': () => plan({ people: [person('a'), person('b')], assignments: [on('p', 'a', 100), on('p', 'b', null, 2)] }),
  // the project's start
  'the start is in the future': () => plan({ projects: [work('p', { startDate: '2027-05-03' })] }),
  'the start is today': () => plan({ projects: [work('p', { startDate: TODAY })] }),
  'the start is a Saturday': () => plan({ projects: [work('p', { startDate: '2027-04-03' })] }),
  'the start is a holiday': () => plan({ projects: [work('p', { startDate: '2027-05-31' })] }),
  'the start is long ago': () => plan({ projects: [work('p', { startDate: '2026-06-01' })] }),
  'no start date': () => plan({ projects: [work('p', { startDate: null })] }),
  // the project's size and what is left of it
  'a larger scope': () => plan({ projects: [work('p', { sizeDays: 65 })] }),
  'a scope with a fraction of a day': () => plan({ projects: [work('p', { sizeDays: 7.25 })] }),
  'remaining days entered': () => plan({ projects: [work('p', { sizeDays: 20, remainingDays: 6.5 })] }),
  'remaining days above the scope': () => plan({ projects: [work('p', { sizeDays: 20, remainingDays: 30 })] }),
  'nothing remains': () => plan({ projects: [work('p', { sizeDays: 20, remainingDays: 0 })] }),
  'no scope': () => plan({ projects: [work('p', { sizeDays: null })] }),
  'the scope comes from tasks': () => plan({ projects: [work('p', { sizeDays: null })], tasks: [{ id: 't1', projectId: 'p', effortDays: 4, status: 'not-started' }, { id: 't2', projectId: 'p', effortDays: 9.5, status: 'in-progress' }] }),
  'a task is marked done': () => plan({ projects: [work('p', { sizeDays: null })], tasks: [{ id: 't1', projectId: 'p', effortDays: 4, status: 'done' }, { id: 't2', projectId: 'p', effortDays: 9.5, status: 'in-progress' }] }),
  'every task is done': () => plan({ projects: [work('p', { sizeDays: null })], tasks: [{ id: 't1', projectId: 'p', effortDays: 4, status: 'done' }] }),
  'tasks override an entered scope': () => plan({ projects: [work('p', { sizeDays: 50 })], tasks: [{ id: 't1', projectId: 'p', effortDays: 3, status: 'not-started' }] }),
  'a task with no days beside one with days': () => plan({ projects: [work('p', { sizeDays: null })], tasks: [{ id: 't1', projectId: 'p', effortDays: null, status: 'not-started' }, { id: 't2', projectId: 'p', effortDays: 6, status: 'not-started' }] }),
  'so much work that it has no End date': () => plan({ projects: [work('p', { sizeDays: 5000 })] }),
  // the project's status
  'proposed': () => plan({ projects: [work('p', { lifecycle: 'proposed' })] }),
  'paused': () => plan({ projects: [work('p', { lifecycle: 'paused' })] }),
  'closed as complete': () => plan({ projects: [work('p', { lifecycle: 'complete' })] }),
  'deferred': () => plan({ projects: [work('p', { lifecycle: 'deferred' })] }),
  'cancelled': () => plan({ projects: [work('p', { lifecycle: 'cancelled' })] }),
  'deleted': () => plan({ projects: [work('p', { deletedAt: '2027-03-01' })] }),
  // waits
  'a wait in the middle of the work': () => plan({ waits: [{ id: 'w', projectId: 'p', startDate: '2027-03-15', days: 5 }] }),
  'a wait that covers today': () => plan({ waits: [{ id: 'w', projectId: 'p', startDate: '2027-03-08', days: 4 }] }),
  'a wait after the work ends': () => plan({ waits: [{ id: 'w', projectId: 'p', startDate: '2027-06-01', days: 10 }] }),
  'two waits that overlap': () => plan({ waits: [{ id: 'w', projectId: 'p', startDate: '2027-03-15', days: 5 }, { id: 'x', projectId: 'p', startDate: '2027-03-18', days: 6 }] }),
  'a wait that starts on a Sunday and crosses a holiday': () => plan({ projects: [work('p', { startDate: '2027-05-17', sizeDays: 15 })], waits: [{ id: 'w', projectId: 'p', startDate: '2027-05-23', days: 8 }] }),
  // an event
  'an event of one week': () => plan({ projects: [event('p', '2027-04-05', '2027-04-09')] }),
  'an event that began before today': () => plan({ projects: [event('p', '2027-03-01', '2027-03-19')] }),
  'an event across two months and a holiday': () => plan({ projects: [event('p', '2027-05-24', '2027-06-04')] }),
  'an event with a finish only': () => plan({ projects: [event('p', null, '2027-04-08')] }),
  'an event with a start only': () => plan({ projects: [event('p', '2027-04-08', null)] }),
  'an event that is paused': () => plan({ projects: [event('p', '2027-04-05', '2027-04-09', { lifecycle: 'paused' })] }),
  'an event while the person is away': () => plan({ people: [person('a', { capacity: [{ from: '2027-04-07', percent: 0 }] })], projects: [event('p', '2027-04-05', '2027-04-09')] }),
};

describe('load audit: every single cause, against the second calculation', () => {
  for (const [name, make] of Object.entries(SINGLES)) {
    it(`one by one: ${name}`, () => { expect(differences(make())).toEqual([]); });
  }

  it('today: the same plan on every day of two months (weekends, a holiday, month ends), and the load from today on is the work that remains', () => {
    for (let n = num('2027-02-10'); n <= num('2027-04-12'); n += 1) {
      const p = plan({ people: [person('a'), person('b', { capacity: [{ from: '2027-03-20', percent: 50 }] })], projects: [work('p', { startDate: '2027-02-22', sizeDays: 31.5 })], assignments: [on('p', 'a', 80), on('p', 'b', 60, 2)], waits: [{ id: 'w', projectId: 'p', startDate: '2027-03-12', days: 3 }] });
      expect(differences(p, iso(n)), iso(n)).toEqual([]);
      const total = computeLoad(snapshotOf(p), iso(n), RANGE).team.reduce((sum, days) => sum + days, 0);
      expect(total, iso(n)).toBeCloseTo(31.5, 9);
    }
  });

  it('a milestone date changes no load: it can hold the End date, and the people carry the work only', () => {
    for (const name of ['the base plan', 'a second person joins the project', 'a wait in the middle of the work', 'remaining days entered']) {
      const p = (SINGLES[name] as () => OPlan)();
      const without = computeLoad(snapshotOf(p), TODAY, RANGE);
      for (const date of ['2027-03-12', '2027-06-30', '2027-11-15']) {
        const withOne = computeLoad(snapshotOf(p, [{ projectId: 'p', date }]), TODAY, RANGE);
        expect(withOne.rows.map((row) => [row.allocated, row.workDays]), `${name}, milestone ${date}`).toEqual(without.rows.map((row) => [row.allocated, row.workDays]));
        expect(differences(p, TODAY, RANGE, [{ projectId: 'p', date }]), `${name}, milestone ${date}`).toEqual([]);
      }
    }
  });

  it('the months asked for change no figure: a month reads the same in every window that holds it', () => {
    const p = plan({ people: [person('a'), person('b')], projects: [work('p', { sizeDays: 90 }), event('e', '2027-06-07', '2027-06-18')], assignments: [on('p', 'a', 70), on('p', 'b', 40, 2), on('e', 'a', 50)] });
    const whole = computeLoad(snapshotOf(p), TODAY, RANGE);
    for (const range of [{ fromMonth: '2027-03', toMonth: '2027-03' }, { fromMonth: '2027-05', toMonth: '2027-08' }, { fromMonth: '2027-01', toMonth: '2027-06' }]) {
      const part = computeLoad(snapshotOf(p), TODAY, range);
      for (const row of part.rows) part.months.forEach((month, i) => {
        const at = whole.months.findIndex((one) => one.index === month.index);
        expect([row.allocated[i], row.workDays[i], row.availableDays[i]], `${row.personId} ${month.start}`).toEqual([whole.rows.find((one) => one.personId === row.personId)?.allocated[at], whole.rows.find((one) => one.personId === row.personId)?.workDays[at], whole.rows.find((one) => one.personId === row.personId)?.availableDays[at]]);
      });
      expect(differences(p, TODAY, range)).toEqual([]);
    }
  });

  it('the figures by hand: 100 % on 20 days of work from Wed 3/10/27: 16 of March\'s 23 working days and 4 of April\'s 22', () => {
    // March 2027 has 23 working days and no holiday; from the 10th there are 16 (10-12, 15-19, 22-26, 29-31). The other 4 days are April 1, 2, 5 and 6.
    expect(figures(plan()).slice(2, 5)).toEqual([((16 / 23) * 100).toFixed(1), ((4 / 22) * 100).toFixed(1), '0.0']);
    // at 50 % the 20 days take 40 working days: 16 in March at 50 %, all 22 of April, and 2 in May
    expect(figures(plan({ assignments: [on('p', 'a', 50)] })).slice(2, 6)).toEqual([((8 / 23) * 100).toFixed(1), '50.0', ((1 / 20) * 100).toFixed(1), '0.0']); // May 2027 has 20 working days (Memorial Day)
    // 7.25 days at 100 %: 7 whole days and a quarter of the eighth, Fri 3/19
    expect(figures(plan({ projects: [work('p', { sizeDays: 7.25 })] }))[2]).toBe(((7.25 / 23) * 100).toFixed(1));
  });

  // Owner 2026-12-30: a month is divided by the days the person is there. April 2027 has 22 working days and no holiday; the project has work for all of it.
  const april = (capacity: OPerson['capacity'], allocationPercent: number): { allocated: number; over: boolean; availableDays: number; workDays: number } => {
    const p = plan({ people: [person('a', { capacity })], projects: [work('p', { sizeDays: 300 })], assignments: [on('p', 'a', allocationPercent)] });
    expect(differences(p)).toEqual([]);
    const row = computeLoad(snapshotOf(p), TODAY, RANGE).rows[0] as ReturnType<typeof computeLoad>['rows'][number];
    return { allocated: Number((row.allocated[3] as number).toFixed(6)), over: row.over[3] as boolean, availableDays: row.availableDays[3] as number, workDays: Number((row.workDays[3] as number).toFixed(6)) };
  };
  it('the figures by hand: two weeks of leave hide no overload: 150 % on each of the 12 days left reads 150 %, over (was 81.8 %)', () => {
    expect(april([{ from: '2027-04-12', percent: 0 }, { from: '2027-04-24', percent: 100 }], 150)).toEqual({ allocated: 150, over: true, availableDays: 12, workDays: 18 });
    expect(april([{ from: '2027-04-12', percent: 0 }, { from: '2027-04-24', percent: 100 }], 100)).toEqual({ allocated: 100, over: false, availableDays: 12, workDays: 12 });
  });
  it('the figures by hand: who joins or leaves in the middle of a month is measured on the days they are there', () => {
    expect(april([{ from: null, percent: 0 }, { from: '2027-04-19', percent: 100 }], 120)).toEqual({ allocated: 120, over: true, availableDays: 10, workDays: 12 }); // Mon 4/19 to Fri 4/30
    expect(april([{ from: '2027-04-16', percent: 0 }], 120)).toEqual({ allocated: 120, over: true, availableDays: 11, workDays: 13.2 }); // Thu 4/1 to Thu 4/15
  });
  it('the figures by hand: nothing is weighted by the capacity: 100 % reads 100 % at half capacity, all month or from the middle of it', () => {
    expect(april([{ from: null, percent: 50 }], 100)).toEqual({ allocated: 100, over: false, availableDays: 11, workDays: 11 });
    expect(april([{ from: '2027-04-19', percent: 50 }], 100)).toEqual({ allocated: 100, over: false, availableDays: 17, workDays: 17 });
    expect(april([{ from: null, percent: 1 }], 150).allocated).toBe(150); // hardly there is there
  });
  it('the figures by hand: a month with no available day reads 0 and is not over', () => {
    expect(april([{ from: '2027-04-01', percent: 0 }, { from: '2027-05-01', percent: 100 }], 150)).toEqual({ allocated: 0, over: false, availableDays: 0, workDays: 0 });
  });
  it('the figures by hand: work on some of the days the person is there, and the lines say what they are divided by', () => {
    // an event of Mon 4/5 to Fri 4/9 at 60 %, and leave from 4/12 to 4/23: 5 of the 12 days
    const p = plan({ people: [person('a', { capacity: [{ from: '2027-04-12', percent: 0 }, { from: '2027-04-24', percent: 100 }] })], projects: [event('p', '2027-04-05', '2027-04-16')], assignments: [on('p', 'a', 60)] });
    expect(differences(p)).toEqual([]);
    const load = computeLoad(snapshotOf(p), TODAY, RANGE);
    expect(load.contributions).toEqual([expect.objectContaining({ activeDays: 5, weekdays: 22, availableWeekdays: 12, allocated: (60 * 5) / 12 })]);
    // March, the month of today: the days before Wed 3/10 still count among the days there (work counts from today): leave 3/15 to 3/26 leaves 13 days, 6 of them worked
    const march = plan({ people: [person('a', { capacity: [{ from: '2027-03-15', percent: 0 }, { from: '2027-03-27', percent: 100 }] })], projects: [work('p', { sizeDays: 300 })], assignments: [on('p', 'a', 150)] });
    expect(figures(march)[2]).toBe(((150 * 6) / 13).toFixed(1));
  });
});

// ---- in combination ----------------------------------------------------------------------------------------------------------

/** A small seeded generator (mulberry32), so a failing plan can be made again from its number. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A plan that mixes every cause at once: 2 to 5 people of every kind and capacity, 1 to 6 projects of every type, status, start, size, wait and assignment. */
function mixed(seed: number): { plan: OPlan; today: string; milestones: { projectId: string; date: string }[] } {
  const next = random(seed);
  const pick = <T,>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T;
  const chance = (p: number): boolean => next() < p;
  const day = (from: string, span: number): string => iso(num(from) + Math.floor(next() * span));
  const today = day('2027-02-01', 150);
  const people: OPerson[] = [];
  const count = 2 + Math.floor(next() * 4);
  for (let i = 0; i < count; i += 1) {
    const capacity: OPerson['capacity'] = [];
    if (chance(0.4)) capacity.push({ from: null, percent: pick([100, 80, 50, 37.5, 0, null]) });
    for (let rows = Math.floor(next() * 3); rows > 0; rows -= 1) {
      const from = day('2027-01-10', 300);
      if (!capacity.some((row) => row.from === from)) capacity.push({ from, percent: pick([100, 90, 60, 50, 20, 0, 0, null]) });
    }
    people.push(person(`per_${i}`, { kind: pick(['team', 'team', 'team', 'consultant', 'placeholder', 'project-manager', 'stakeholder']), ...(chance(0.1) ? { active: false } : {}), capacity }));
  }
  const projects: OProject[] = [];
  const tasks: OTask[] = [];
  const assignments: OAssignment[] = [];
  const waits: OWait[] = [];
  const milestones: { projectId: string; date: string }[] = [];
  const total = 1 + Math.floor(next() * 6);
  for (let i = 0; i < total; i += 1) {
    const id = `prj_${i}`;
    const lifecycle = pick(['active', 'active', 'active', 'active', 'proposed', 'paused', 'complete', 'deferred', 'cancelled']);
    if (chance(0.2)) {
      const start = chance(0.1) ? null : day('2027-01-04', 300);
      const finish = start === null ? day('2027-01-04', 300) : chance(0.1) ? null : iso(num(start) + Math.floor(next() * 40));
      projects.push(event(id, start, finish, { lifecycle, ...(chance(0.05) ? { deletedAt: '2027-01-01' } : {}) }));
    } else {
      const fromTasks = chance(0.3);
      const sizeDays = fromTasks || chance(0.08) ? null : pick([0.5, 3, 7.25, 12, 20, 33.5, 60, 140]);
      projects.push(work(id, {
        lifecycle, startDate: chance(0.07) ? null : day('2026-11-01', 400), sizeDays,
        remainingDays: sizeDays !== null && chance(0.35) ? pick([0, 0.25, 2, sizeDays / 2, sizeDays, sizeDays + 5]) : null,
        ...(chance(0.05) ? { deletedAt: '2027-01-01' } : {}),
      }));
      if (fromTasks) for (let t = 1 + Math.floor(next() * 4); t > 0; t -= 1) tasks.push({ id: `tsk_${i}_${t}`, projectId: id, effortDays: pick([null, 0.5, 2, 4.5, 10, 25]), status: pick(['not-started', 'in-progress', 'done']), sortOrder: t });
      for (let w = chance(0.4) ? 1 + Math.floor(next() * 2) : 0; w > 0; w -= 1) waits.push({ id: `wat_${i}_${w}`, projectId: id, startDate: day('2027-01-15', 300), days: 1 + Math.floor(next() * 25) });
      if (chance(0.3)) milestones.push({ projectId: id, date: day('2027-02-01', 330) });
    }
    const members = people.filter(() => chance(0.55));
    members.forEach((member, order) => assignments.push(on(id, member.id, pick([null, 0, 10, 25, 50, 50, 75, 100, 100, 120]), order + 1)));
  }
  return { plan: { people, projects, tasks, assignments, waits }, today, milestones };
}

describe('load audit: the causes mixed, against the second calculation', () => {
  it('2,000 generated plans: every person, every month, the same allocation, work, capacity and over-allocation; the lines of a cell add up to it', () => {
    const failures: string[] = [];
    let cells = 0;
    let loaded = 0;
    for (let seed = 1; seed <= 2000 && failures.length < 12; seed += 1) {
      const made = mixed(seed);
      const found = differences(made.plan, made.today, RANGE, made.milestones);
      if (found.length > 0) failures.push(`plan ${seed} (today ${made.today}): ${found.slice(0, 3).join(' | ')}`);
      const load = computeLoad(snapshotOf(made.plan, made.milestones), made.today, RANGE);
      for (const row of load.rows) for (const value of row.allocated) { cells += 1; if (value > 0) loaded += 1; }
    }
    expect(failures).toEqual([]);
    expect(cells).toBeGreaterThan(40_000); // the generator still makes plans with rows
    expect(loaded).toBeGreaterThan(5_000); // and rows with load
  });

  it('every pair of single causes on one person: the second project of the pair runs beside the first', () => {
    // each single plan again, with the person also on a second project and an event, at a lower capacity, and with a colleague who shares the work
    const failures: string[] = [];
    for (const [name, make] of Object.entries(SINGLES)) {
      const base = make();
      const more: OPlan = {
        people: [...base.people.map((one) => (one.id === 'a' && one.capacity.length === 0 ? { ...one, capacity: [{ from: '2027-04-12', percent: 70 }] } : one)), person('z', { capacity: [{ from: '2027-03-25', percent: 0 }, { from: '2027-04-05', percent: 100 }] })],
        projects: [...base.projects, work('q2', { startDate: '2027-03-22', sizeDays: 18.75 }), event('e2', '2027-03-29', '2027-04-02')],
        tasks: base.tasks,
        assignments: [...base.assignments, on('q2', 'a', 40), on('q2', 'z', 100, 2), on('e2', 'a', 30), ...(base.projects.some((one) => one.id === 'p') ? [on('p', 'z', 25, 9)] : [])],
        waits: [...base.waits, { id: 'w2', projectId: 'q2', startDate: '2027-04-01', days: 2 }],
      };
      for (const today of [TODAY, '2027-03-27', '2027-04-06']) {
        const found = differences(more, today);
        if (found.length > 0) failures.push(`${name} (today ${today}): ${found.slice(0, 3).join(' | ')}`);
      }
    }
    expect(failures).toEqual([]);
  });
});

describe('load audit: the oracle itself', () => {
  it('its calendar is the engine\'s for every day of 2026 to 2028', () => {
    const { isWorkingDayNumber } = { isWorkingDayNumber: (n: number): boolean => computeLoadDay(n) };
    for (let n = num('2026-01-01'); n <= ORACLE_LAST_DAY; n += 1) expect(working(n), iso(n)).toBe(isWorkingDayNumber(n));
  });
});

/** Whether the engine counts a day as a working day, read from its own load: one person at 100 % on an event of that one day. */
function computeLoadDay(n: number): boolean {
  const date = iso(n);
  const p = plan({ projects: [event('p', date, date)] });
  const ym = date.slice(0, 7);
  return (computeLoad(snapshotOf(p), '2026-01-01', { fromMonth: ym, toMonth: ym }).rows[0]?.workDays[0] ?? 0) > 0;
}

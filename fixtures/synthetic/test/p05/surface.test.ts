import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';
import * as engine from '../../../../packages/engine/src/index.ts';
import { loadedFixture } from '../loaded.ts';
import { planCalc } from './calc-snapshot.ts';

const TODAY = '2026-12-04';

/** BR-API-1 (Part 4 section 27), typed from the table, with `finishBy` for `fitToDeadline` (R3-ASSIST, OWN-D145), minus the withdrawn `variance` (OWN-D121) and explain functions (OWN-D138). */
const SURFACE = [
  // dates (BR-GEN-2)
  'dayNumber', 'fromDayNumber', 'addDays', 'isoWeekday', 'isWeekday', 'mondayOf', 'monthIndex', 'monthStart', 'monthEnd', 'firstDayOfMonthAfter', 'monthLabel', 'nextWorkingDay', 'addWorkingDays',
  // rounding (BR-GEN-3)
  'frac', 'pct1', 'fracText', 'pctText', 'roundHalfUp', 'percentText', 'percent1Text', 'rateText', 'ceilFuzz', 'ceil1', 'fmtNum',
  'weekdays', 'weekdaysInMonth', 'calcSpan', 'effectivePeriod', // OWN-D128: assignmentSpan is gone with the dates of an assignment
  'deriveSize', 'sizeBandFor', 'computeSchedules', 'finishChanges',
  'capacityAt', 'capacityOrFull', 'computeWindow', 'computeLoad', 'loadBand', 'ganttGeometry', 'ganttMilestoneRows', 'fiscalQuarters', 'quarterView',
  'planOrder', 'applyFollows', 'extractEvents', 'eventsOnDay', 'eventsInMonth', 'evInRange', 'dependencyTracker', 'scheduleNotes', 'validate',
  'sizeBreakdown', 'finishBy', 'planHealth', 'toDisplayHours', 'toDays',
].sort();

const deepFreeze = <T>(value: T): T => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
};

describe('P5c the engine surface (BR-API-1, BR-API-2)', () => {
  it('P05-AC-20 [unit] the engine exports exactly the BR-API-1 table (finishBy for fitToDeadline) minus variance and the explain functions; calls are deterministic, never mutate, never throw on ill-formed dates; the lint forbids I/O and the clock', async () => {
    // the surface: exactly the table's functions, nothing else but types (BR-GEN-9)
    expect(Object.keys(engine).sort()).toEqual(SURFACE);
    for (const absent of ['variance', 'fitToDeadline', 'explainFinish', 'explainLoadCell', 'explainQuarterLoad', 'legacyStatus']) expect(Object.keys(engine)).not.toContain(absent);

    const { data } = await loadedFixture();
    const plan = planCalc(data);
    const frozen = deepFreeze(structuredClone(plan));
    const window = engine.computeWindow(TODAY, frozen.settings);

    // determinism, no mutation (the input is deep-frozen: a write would throw), results do not alias the input
    const calls: Record<string, () => unknown> = {
      computeSchedules: () => engine.computeSchedules(frozen, TODAY),
      computeLoad: () => engine.computeLoad(frozen, TODAY),
      dependencyTracker: () => engine.dependencyTracker(frozen, TODAY),
      scheduleNotes: () => engine.scheduleNotes(frozen, TODAY),
      planHealth: () => engine.planHealth(frozen, TODAY),
      planOrder: () => engine.planOrder(frozen, TODAY),
      extractEvents: () => engine.extractEvents(frozen, TODAY, window),
      quarterView: () => engine.quarterView(frozen, TODAY, window),
      validate: () => engine.validate({ ...frozen, goals: [], groups: [], settings: undefined } as never, TODAY),
      sizeBreakdown: () => engine.sizeBreakdown(frozen, TODAY, plan.keyToId['alpha-upgrade'] as string),
      finishBy: () => engine.finishBy(frozen, TODAY, plan.keyToId['alpha-upgrade'] as string, '2027-01-29'),
    };
    for (const [name, call] of Object.entries(calls)) {
      const first = call();
      expect(call(), name).toEqual(first);
      expect(JSON.parse(JSON.stringify(first)), `${name} is plain JSON`).toEqual(first);
    }
    const schedules = engine.computeSchedules(frozen, TODAY);
    expect(Object.values(schedules).some((schedule) => Object.values(frozen.projects).includes(schedule as never))).toBe(false);

    // ill-formed dates: no throw, no hang (BR-API-2), neutral values
    const bad = ['garbage', '', '2026-13-45', '2026-02-30', '2026-1-1', '2100-01-01'];
    for (const date of bad) {
      expect(() => engine.weekdays(date, '2027-01-01'), date).not.toThrow();
      expect(engine.weekdays(date, '2027-01-01')).toBe(0);
      expect(engine.weekdays('2027-01-01', date)).toBe(0);
      expect(engine.weekdaysInMonth(2026 * 12 + 11, date, null)).toBe(0);
      expect(() => engine.nextWorkingDay(date)).not.toThrow();
      expect(() => engine.addWorkingDays(date, 3)).not.toThrow();
      expect(() => engine.mondayOf(date)).not.toThrow();
      expect(() => engine.calcSpan({ startDate: date, finishDate: date, type: 'work' } as never)).not.toThrow();
    }
    expect(engine.weekdays(null, null)).toBe(0);
    const corrupted = structuredClone(plan);
    for (const project of corrupted.projects) { project.startDate = 'garbage'; project.finishDate = '2026-13-45'; }
    for (const milestone of corrupted.milestones) milestone.date = milestone === corrupted.milestones[0] ? '' : '2026-02-30';
    for (const dependency of corrupted.dependencies) { dependency.needBy = 'x'; }
    for (const event of corrupted.events) { event.start = 'bad'; event.finish = '2027-00-00'; }
    const illFormed: Record<string, () => unknown> = {
      computeSchedules: () => engine.computeSchedules(corrupted, TODAY),
      computeLoad: () => engine.computeLoad(corrupted, TODAY),
      dependencyTracker: () => engine.dependencyTracker(corrupted, TODAY),
      scheduleNotes: () => engine.scheduleNotes(corrupted, TODAY),
      planHealth: () => engine.planHealth(corrupted, TODAY),
      planOrder: () => engine.planOrder(corrupted, TODAY),
      extractEvents: () => engine.extractEvents(corrupted, TODAY, window),
      quarterView: () => engine.quarterView(corrupted, TODAY, window),
      sizeBreakdown: () => engine.sizeBreakdown(corrupted, TODAY, plan.keyToId['alpha-upgrade'] as string),
      finishBy: () => engine.finishBy(corrupted, TODAY, plan.keyToId['alpha-upgrade'] as string, '2027-01-29'),
      finishByDate: () => engine.finishBy(plan, TODAY, plan.keyToId['alpha-upgrade'] as string, 'garbage'),
      finishByToday: () => engine.finishBy(plan, '', plan.keyToId['alpha-upgrade'] as string, '2027-01-29'),
      today: () => engine.computeSchedules(plan, 'garbage'),
      todayLoad: () => engine.computeLoad(plan, ''),
    };
    for (const [name, call] of Object.entries(illFormed)) expect(call, name).not.toThrow();

    // no I/O and no clock: the lint of the engine package refuses them (BR-GEN-1)
    const eslint = new ESLint({ cwd: new URL('../../../../', import.meta.url).pathname });
    const forbidden = ["import { readFileSync } from 'node:fs'; export const a = readFileSync;", 'export const b = Date.now();', 'export const c = new Date();', 'export const d = Math.random();', 'export const e = process.env;', 'export const f = fetch;'];
    for (const source of forbidden) {
      const [result] = await eslint.lintText(source, { filePath: 'packages/engine/src/probe.ts' });
      expect(result?.messages.filter((message) => message.severity === 2).length, source).toBeGreaterThan(0);
    }
    const [clean] = await eslint.lintText("export const ok = (n: number): number => n + 1;\n", { filePath: 'packages/engine/src/probe.ts' });
    expect(clean?.messages).toEqual([]);
  }, 120_000);
});

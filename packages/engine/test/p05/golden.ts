// Test support: loads a committed golden snapshot (fixtures/synthetic/golden, BR-ORACLE-12) with its `today`.
import { readFileSync } from 'node:fs';
import type { CalcSnapshot, PlanCalcSnapshot } from '../../src/calc-types.ts';

export interface GoldenCase { name: string; today: string; snapshot: CalcSnapshot }

const root = new URL('../../../../fixtures/synthetic/golden/', import.meta.url).pathname;

export function goldenCases(id: string): Record<string, GoldenCase> {
  const file = JSON.parse(readFileSync(`${root}${id}.json`, 'utf8')) as { cases: GoldenCase[] };
  return Object.fromEntries(file.cases.map((entry) => [entry.name, entry]));
}

/** The canon C4 settings defaults that only P5b functions read (test input, never engine output); a golden that sets them wins. */
export const PLAN_SETTING_DEFAULTS = { loadBands: [0.75, 0.9, 1.1, 1.3, 1.5], dependencySoonDays: 30, staleDaysDefault: 30, peopleOrder: [] as string[] };

/** A golden snapshot as the P5b functions read it: defaults added for the members the older y21 files do not carry. */
export function asPlan(snapshot: CalcSnapshot): PlanCalcSnapshot {
  const copy = structuredClone(snapshot) as unknown as PlanCalcSnapshot & { settings: Record<string, unknown> };
  return { ...copy, settings: { ...PLAN_SETTING_DEFAULTS, ...copy.settings } } as PlanCalcSnapshot;
}

export function goldenPlan(id: string, name: string): { today: string; snapshot: PlanCalcSnapshot } {
  const entry = goldenCases(id)[name];
  if (!entry) throw new Error(`missing golden ${id}/${name}`);
  return { today: entry.today, snapshot: asPlan(entry.snapshot) };
}

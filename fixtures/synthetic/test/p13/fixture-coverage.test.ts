// R3-NAV (P13-AC-28, QA-207): with P13 in scope every feature of the coverage matrix is due. Each one is retired by a named decision, or passes its
// predicate on the stored fixture, or is one of the two that do not: FX-24 (open proposals) waits for R4-PROPOSALS in Release 4, and the saved views
// of FX-35 are never built (OWN-D138); the attachments half of FX-35 has been loaded since P3 and is checked here.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PREDICATES } from '../../coverage-predicates.ts';
import { loadedFixture } from '../loaded.ts';

const root = new URL('../../../../', import.meta.url).pathname;
const coverage = JSON.parse(readFileSync(`${root}fixtures/synthetic/plan/coverage.json`, 'utf8')) as {
  features: ({ id: string; phase: number; feature: string; predicate: string } | { id: string; retired: true; note: string })[];
};
const scope = JSON.parse(readFileSync(`${root}fixtures/synthetic/plan/coverage-scope.json`, 'utf8')) as { phases: string[]; deferredFixtures?: Record<string, string> };

/** The features no fixture holds, and why. */
const RETIRED: Record<string, RegExp> = { 'FX-17': /OWN-D50/, 'FX-20': /OWN-D16/, 'FX-22': /OWN-D37/, 'FX-23': /Z7/, 'FX-26': /OWN-D120/, 'FX-34': /OWN-D37/ };
const NOT_YET: Record<string, RegExp> = { 'FX-24': /R4-PROPOSALS/, 'FX-35': /saved views are withdrawn \(OWN-D138\)/ };

describe('fixture coverage with P13 in scope', () => {
  it('P13-AC-28 [unit] the fixture coverage test passes every FX feature (FX-01 to FX-36): six are retired by a named decision, FX-24 waits for R4-PROPOSALS, the saved views of FX-35 are never built (its attachments are loaded), and each of the other 28 passes its predicate on the stored data', async () => {
    expect(scope.phases).toContain('P13'); // so no feature is skipped for its phase
    expect(coverage.features.map((feature) => feature.id)).toEqual(Array.from({ length: 36 }, (_, i) => `FX-${String(i + 1).padStart(2, '0')}`));
    const retired = coverage.features.filter((feature) => 'retired' in feature) as { id: string; note: string }[];
    expect(retired.map((feature) => feature.id)).toEqual(Object.keys(RETIRED));
    for (const feature of retired) expect(feature.note, feature.id).toMatch(RETIRED[feature.id] as RegExp);
    // what waits or is withdrawn is named with its reason, and is exactly these two
    expect(Object.keys(scope.deferredFixtures ?? {}).sort()).toEqual(Object.keys(NOT_YET));
    for (const [id, reason] of Object.entries(NOT_YET)) expect(scope.deferredFixtures?.[id], id).toMatch(reason);

    const { data } = await loadedFixture();
    const live = coverage.features.filter((feature): feature is { id: string; phase: number; feature: string; predicate: string } => 'predicate' in feature);
    const passed: string[] = [];
    for (const feature of live) {
      expect(feature.phase, feature.id).toBeLessThanOrEqual(13);
      if (feature.id in NOT_YET) {
        expect(PREDICATES[feature.predicate], `${feature.id} has no predicate until it is built`).toBeUndefined();
        continue;
      }
      const predicate = PREDICATES[feature.predicate];
      expect(predicate, `${feature.id} has no predicate`).toBeDefined();
      expect(predicate?.(data), feature.id).toBe(true);
      passed.push(feature.id);
    }
    expect(passed).toHaveLength(28);
    expect(passed.length + retired.length + Object.keys(NOT_YET).length).toBe(36);
    // the half of FX-35 that exists: attachments on a project of the fixture; and nothing of the halves that do not
    expect((data.attachments ?? []).length).toBeGreaterThan(0);
    expect(data.savedViews).toBeUndefined();
    expect(data.proposals).toBeUndefined();
    // no predicate without a feature
    for (const name of Object.keys(PREDICATES)) expect(live.some((feature) => feature.predicate === name), name).toBe(true);
  });
});

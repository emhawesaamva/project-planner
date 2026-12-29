import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ulidFor } from '@pp/schema';
import { loadFixture } from '../../loader.ts';
import { PREDICATES } from '../../coverage-predicates.ts';
import { loadedFixture } from '../loaded.ts';

const root = new URL('../../../../', import.meta.url).pathname;
const coverage = JSON.parse(readFileSync(`${root}fixtures/synthetic/plan/coverage.json`, 'utf8')) as {
  features: ({ id: string; phase: number; feature: string; predicate: string } | { id: string; retired: true })[];
};
const scope = JSON.parse(readFileSync(`${root}fixtures/synthetic/plan/coverage-scope.json`, 'utf8')) as { phases: string[]; deferredFixtures?: Record<string, string> };
// Numbered phases only: `REL` (the simplified release criteria) is not a phase of the plan and would make this NaN,
// which silently turned every `feature.phase <= currentPhase` check off.
const currentPhase = Math.max(...scope.phases.filter((p) => /^P\d+$/.test(p)).map((p) => Number(p.slice(1))));

describe('fixture loader skeleton and coverage matrix', () => {
  it('P00-AC-15 [unit] loadFixture refuses non-test databases; ulidFor ids match golden strings; the coverage test lists FX-01..FX-36 with their phases and passes', async () => {
    // loadFixture refuses a non-test database before doing anything (OPS-104)
    const refused = [
      { uri: 'mongodb://127.0.0.1:27017/', dbName: 'pp', nodeEnv: 'development' },
      { uri: 'mongodb://127.0.0.1:27017/', dbName: 'pp_dev', nodeEnv: 'production' },
      { uri: 'mongodb://db.prod.example.net:27017/', dbName: 'pp_dev', nodeEnv: 'development' },
    ];
    for (const target of refused) await expect(loadFixture(null, { target: 'p0', ...target })).rejects.toThrow(/refused/);
    await expect(loadFixture(null, { target: 'p0', uri: 'mongodb://127.0.0.1:27017/', dbName: 'pp_test_x_0', nodeEnv: 'test' })).resolves.toEqual({});
    // from P2 the predicates read the stored fixture data (the loader's slice, read back from a throw-away database)
    const { data } = await loadedFixture();

    // golden ids (computed independently with hashlib)
    expect(ulidFor('prj', 'alpha-upgrade', 0)).toBe('prj_01M8QEDC00MEF6A51ZJPFWBW60');
    expect(ulidFor('per', 'avery', 0)).toBe('per_01M8QEDC00D0CDTW0PXT316W3W');

    expect(Number.isInteger(currentPhase) && currentPhase >= 4).toBe(true);
    // FX-01..FX-36, each with its phase (FX-23 is retired, ruling Z7; FX-20 is retired, OWN-D16; FX-22 and FX-34 are retired, OWN-D37; FX-17 is retired, OWN-D50; FX-26 is retired, OWN-D120)
    expect(coverage.features.map((f) => f.id)).toEqual(Array.from({ length: 36 }, (_, i) => `FX-${String(i + 1).padStart(2, '0')}`));
    for (const feature of coverage.features) {
      if ('retired' in feature) {
        expect(['FX-17', 'FX-20', 'FX-22', 'FX-23', 'FX-26', 'FX-34']).toContain(feature.id); // the only retired ids (ruling Z7; OWN-D16; OWN-D37: person clash and milestone owner without assignment)
        continue;
      }
      expect(Number.isInteger(feature.phase) && feature.phase >= 2 && feature.phase <= 13, feature.id).toBe(true);
      expect(feature.predicate).toBe(feature.id.toLowerCase().replace('-', ''));
      // a feature whose phase is <= the current phase must have a predicate, and it must pass on the stored data
      // a feature of a phase that is built in slices may belong to a later slice (FX-24 is R4-PROPOSALS): named in docs/ac-scope.json
      if (feature.phase <= currentPhase && scope.deferredFixtures?.[feature.id] === undefined) {
        const predicate = PREDICATES[feature.predicate];
        expect(predicate, `${feature.id} is due at P${feature.phase} but has no predicate`).toBeDefined();
        expect(predicate?.(data), feature.id).toBe(true);
      }
    }
    // no predicate without a feature
    for (const name of Object.keys(PREDICATES)) expect(coverage.features.some((f) => 'predicate' in f && f.predicate === name)).toBe(true);
  });
});

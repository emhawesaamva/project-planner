// QA-103, QA-140: one Vitest project per package; no retries anywhere (`retry: 0`).
import { configDefaults, defineConfig } from 'vitest/config';

// QA-130 / GR-11: tests that assert a time budget run in their own project, serially, after every functional project has
// finished (`pnpm test` runs two Vitest invocations), so no parallel worker competes for the CPU while they measure.
// No budget is changed; they only stop sharing the machine with the functional suite.
const TIMED = [
  'apps/api/test/p05/perf.test.ts', // P05-AC-28
  'apps/api/test/p13/search-perf.test.ts', // OWN-D147-AC-09 (R3-NAV)
  'apps/api/test/p14/perf-budgets.test.ts', // OWN-D150-AC-26 (R3-POLISH: P14-AC-04, P09-AC-31)
  'apps/web/src/components/markdown.test.ts', // P02-AC-12
  'apps/api/test/p02/content-guard.test.ts', // SEC-423 scan-time bounds
  'fixtures/synthetic/test/p02/fixture-slice.test.ts', // P02-AC-21 load time
  'fixtures/synthetic/test/p03/fixture-slice.test.ts', // P03-AC-25 load time
  'fixtures/synthetic/test/p04/fixture-slice.test.ts', // P04-AC-23 load time
];
const common = { environment: 'node', retry: 0, testTimeout: 60_000, hookTimeout: 60_000 } as const;

export default defineConfig({
  test: {
    // Cap below the core count so MongoDB and the API harnesses do not starve each other on a busy Mac (the perf project is serial anyway).
    maxWorkers: 6,
    passWithNoTests: true, // the engine package has no tests until P2
    projects: [
      { test: { ...common, name: 'schema', include: ['packages/schema/test/**/*.test.ts'] } },
      { test: { ...common, name: 'engine', include: ['packages/engine/test/**/*.test.ts'] } },
      { test: { ...common, name: 'web', include: ['apps/web/src/**/*.test.ts'], exclude: [...configDefaults.exclude, ...TIMED] } },
      { test: { ...common, name: 'tools', include: ['tools/test/**/*.test.ts', 'fixtures/**/test/**/*.test.ts'], exclude: [...configDefaults.exclude, ...TIMED] } },
      // The api project talks to the Compose replica set; its global setup fixes the run id and drops leftovers.
      { test: { ...common, name: 'api', include: ['apps/api/test/**/*.test.ts'], exclude: [...configDefaults.exclude, ...TIMED], globalSetup: ['apps/api/test/support/global-setup.ts'], fileParallelism: true } },
      { test: { ...common, name: 'perf', include: TIMED, globalSetup: ['apps/api/test/support/global-setup.ts'], fileParallelism: false } },
    ],
  },
});

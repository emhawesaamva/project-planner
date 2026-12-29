// QA-110: Chromium only, `data-testid`, no retries, trace and screenshot on failure only, fixed viewport/locale/zone.
import { cpus } from 'node:os';
import { randomBytes } from 'node:crypto';
import { defineConfig, devices } from '@playwright/test';

// One run id for every worker and the teardown project (workers inherit this environment variable).
process.env.PP_TEST_RUN_ID ??= randomBytes(3).toString('hex');

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  workers: Math.max(1, Math.min(4, cpus().length - 1)),
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  globalTeardown: './e2e/support/global-teardown.ts',
  use: {
    testIdAttribute: 'data-testid',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    viewport: { width: 1440, height: 900 },
    reducedMotion: 'reduce',
    locale: 'en-US',
    timezoneId: 'America/New_York',
  },
  projects: [
    { name: 'chromium', testIgnore: /teardown\.spec\.ts/, use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    // S00-3: runs after every worker of `chromium` has been shut down (project dependency).
    { name: 'teardown-check', testMatch: /teardown\.spec\.ts/, dependencies: ['chromium'] },
  ],
});

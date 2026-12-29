// QA-110 worker fixture: `pp_test_<runId>_<worker>` plus one API process, torn down with the worker.
import { test as base, expect } from '@playwright/test';
import { startApi, testDbName } from './api-process.ts';
import type { RunningApi } from './api-process.ts';

export const FIXED_TIME = '2026-12-04T09:00:00Z';

export const test = base.extend<object, { api: RunningApi }>({
  api: [
    // eslint-disable-next-line no-empty-pattern -- Playwright worker fixtures take a destructured first parameter
    async ({}, use, workerInfo) => {
      const api = await startApi(testDbName(`w${workerInfo.workerIndex}`));
      await use(api);
      await api.stop();
    },
    { scope: 'worker', auto: false },
  ],
});

export { expect };

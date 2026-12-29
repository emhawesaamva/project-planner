import { test, expect } from '@playwright/test';
import { listTestDatabases, runId } from '../support/api-process.ts';

// Runs in the project that depends on the main one, so the worker databases of this run are already gone.
test('S00-3 teardown: after the finished run no pp_test_* database of this run exists', async () => {
  const left = await listTestDatabases(`pp_test_${runId()}_`);
  expect(left).toEqual([]);
});

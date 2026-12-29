// After the run no `pp_test_<runId>_*` database may remain (QA-141, S00-3). Anything left behind is dropped and fails the run.
import { dropDatabase, listTestDatabases, runId } from './api-process.ts';

export default async function globalTeardown(): Promise<void> {
  const prefix = `pp_test_${runId()}_`;
  const left = await listTestDatabases(prefix);
  for (const name of left) await dropDatabase(name);
  if (left.length > 0) throw new Error(`test databases were left behind: ${left.length}`);
}

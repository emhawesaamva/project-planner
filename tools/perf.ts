// `pnpm perf` (QA-130): loads the scale fixture into a throw-away database, measures every plan read model (p95 of 30 runs after a
// warm-up) from its `Server-Timing` header, prints the table and exits 1 on a miss. The database is dropped at the end.
// Timings reflect this machine and NODE_ENV=test; the owner records the numbers in PROGRESS.md (P05-AC-30).
import { MongoClient } from 'mongodb';
import { assertDestructiveAllowed } from '../apps/api/src/db/guard.ts';
import { runMigrations } from '../apps/api/src/db/migrations.ts';
import { loadScale } from '../fixtures/synthetic/scale/generate.ts';
import { refApp } from '../apps/api/test/support/ref.ts';
import { measure, release3Budgets, table } from '../apps/api/test/support/perf.ts';

const uri = process.env.PP_TEST_MONGODB_URI ?? 'mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true';
const dbName = `pp_test_perf_${process.pid}`;
process.env.NODE_ENV = 'test';
let client: MongoClient | undefined;
try {
  assertDestructiveAllowed({ command: 'perf', nodeEnv: 'test', uri, dbName });
  client = await new MongoClient(uri, { serverSelectionTimeoutMS: 5_000 }).connect();
  const db = client.db(dbName);
  await runMigrations(db, { log: () => undefined });
  const r = await refApp({ db, env: { PP_RATE_GLOBAL_PER_MIN: '6000' } }); // the budget run sends more than the default 300 requests a minute
  const counts = await loadScale(db);
  const rows = await measure(r, undefined, 30);
  console.log(`scale fixture ${JSON.stringify(counts)}\n${table(rows)}`);
  await r.close();
  // R3-POLISH (P14-AC-04): the reads Release 3 added, on the 120-project fixture of UI-925, in a second throw-away database
  const big = client.db(`${dbName}_120`);
  try {
    await runMigrations(big, { log: () => undefined });
    const second = await refApp({ db: big, env: { PP_RATE_GLOBAL_PER_MIN: '6000' } });
    const bigCounts = await loadScale(big, { projects: 120 });
    const more = await measure(second, await release3Budgets(second), 30);
    console.log(`scale fixture ${JSON.stringify(bigCounts)}\n${table(more)}`);
    rows.push(...more);
    await second.close();
  } finally {
    await big.dropDatabase().catch(() => undefined);
  }
  if (rows.some((row) => !row.ok)) {
    console.error('perf: a QA-130 budget is missed');
    process.exitCode = 1;
  } else console.log('perf: all QA-130 plan budgets met');
} catch (error) {
  console.error(`perf FAILED: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  await client?.db(dbName).dropDatabase().catch(() => undefined);
  await client?.close();
}

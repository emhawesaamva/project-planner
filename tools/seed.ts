// `pnpm seed [--reset] [--with-dev-accounts]` (OPS-105). The OPS-104 guard runs first; `--reset` drops the target database
// before loading; migrations are applied; the fixture slices built so far are loaded as `usr_system` (QA-203). It prints counts,
// never text. `--with-dev-accounts` is built with R4-ACCOUNTS.
import { MongoClient } from 'mongodb';
import { assertDestructiveAllowed, DestructiveCommandRefused } from '../apps/api/src/db/guard.ts';
import { runMigrations } from '../apps/api/src/db/migrations.ts';
import { loadFixture } from '../fixtures/synthetic/loader.ts';

const args = new Set(process.argv.slice(2));
const uri = process.env.PP_MONGODB_URI ?? 'mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true';
const dbName = process.env.PP_MONGODB_DB ?? 'pp_dev';
const nodeEnv = process.env.NODE_ENV ?? 'development';

let client: MongoClient | undefined;
try {
  if (args.has('--with-dev-accounts') && process.env.NODE_ENV === 'production') {
    throw new DestructiveCommandRefused('seed --with-dev-accounts', 'refused when NODE_ENV=production (SEC-010)');
  }
  assertDestructiveAllowed({ command: args.has('--reset') ? 'seed --reset' : 'seed', nodeEnv, uri, dbName });
  client = await new MongoClient(uri, { serverSelectionTimeoutMS: 5_000 }).connect();
  const db = client.db(dbName);
  if (args.has('--reset')) await db.dropDatabase();
  await runMigrations(db, { log: () => undefined });
  const started = performance.now();
  const counts = await loadFixture(db, { target: 'plan', uri, dbName, nodeEnv });
  console.log(`seed: loaded ${JSON.stringify(counts)} into ${dbName} in ${Math.round(performance.now() - started)} ms`);
} catch (error) {
  if (error instanceof DestructiveCommandRefused) {
    console.error(error.message);
    process.exitCode = 1;
  } else {
    console.error(`seed FAILED: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
} finally {
  await client?.close();
}

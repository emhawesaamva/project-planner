// `pnpm migrate` (OPS-251 (4)): applies pending schema migrations to the database named by PP_MONGODB_URI and
// PP_MONGODB_DB (default `pp_dev` here; the deployment slice runs it as a one-shot `migrate` service). Reads credentials
// from the environment only and never prints them.
import { MongoClient } from 'mongodb';
import { MigrationError, runMigrations } from '../apps/api/src/db/migrations.ts';

const uri = process.env.PP_MONGODB_URI ?? 'mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true';
const dbName = process.env.PP_MONGODB_DB ?? 'pp_dev';
const username = process.env.PP_MONGODB_USERNAME;
const password = process.env.PP_MONGODB_PASSWORD;

const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5_000, ...(username && password ? { auth: { username, password } } : {}) });
try {
  await client.connect();
  const result = await runMigrations(client.db(dbName), { log: (message) => process.stdout.write(`migrate: ${message}\n`), appVersion: process.env.npm_package_version ?? '0.0.0' });
  process.stdout.write(`migrate: ${result.applied.length === 0 ? 'nothing to apply' : `applied ${result.applied.join(', ')}`} (database ${dbName})\n`);
} catch (error) {
  process.stderr.write(`migrate FAILED: ${error instanceof MigrationError ? `${error.reason}: ${error.message}` : error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
} finally {
  await client.close();
}

// Vitest global setup for the api project: fix one run id for every worker and check the database is reachable.
// Teardown drops any database of this run that a worker left behind and fails if one remains (QA-141).
import { randomBytes } from 'node:crypto';
import { MongoClient } from 'mongodb';

const uri = process.env.PP_TEST_MONGODB_URI ?? 'mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true';

export async function setup(): Promise<void> {
  process.env.PP_TEST_RUN_ID ??= randomBytes(3).toString('hex');
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5_000 });
  try {
    await client.connect();
    await client.db('admin').command({ ping: 1 });
  } catch {
    throw new Error('MongoDB is not reachable: run `pnpm db:up` first (the api tests use the Compose replica set)');
  } finally {
    await client.close();
  }
}

export async function teardown(): Promise<void> {
  const runId = process.env.PP_TEST_RUN_ID;
  if (!runId) return;
  const client = await new MongoClient(uri, { serverSelectionTimeoutMS: 5_000 }).connect();
  try {
    const { databases } = await client.db('admin').admin().listDatabases();
    const left = databases.map((d) => d.name).filter((name) => name.startsWith(`pp_test_${runId}_`));
    for (const name of left) await client.db(name).dropDatabase();
    if (left.length > 0) throw new Error(`test databases were left behind: ${left.length}`);
  } finally {
    await client.close();
  }
}

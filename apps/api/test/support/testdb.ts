// Per-worker test databases (QA-103, OPS-104): `pp_test_<runId>_<workerIndex>`, created on use and dropped in teardown.
// Every create and drop passes the destructive-command guard first.
import { MongoClient } from 'mongodb';
import type { Db } from 'mongodb';
import { assertDestructiveAllowed } from '../../src/db/guard.ts';

export const TEST_MONGO_URI = process.env.PP_TEST_MONGODB_URI ?? 'mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true';
/** The run id is fixed once by the global setup; a worker without it would invent its own and the leak check could never see its databases. */
function runId(): string {
  const id = process.env.PP_TEST_RUN_ID;
  if (!id) throw new Error('PP_TEST_RUN_ID is not set: the api project global setup did not reach this worker');
  return id;
}
const WORKER = process.env.VITEST_POOL_ID ?? '0';

let client: MongoClient | undefined;
const created: string[] = [];
let counter = 0;

export async function testClient(): Promise<MongoClient> {
  client ??= await new MongoClient(TEST_MONGO_URI, { serverSelectionTimeoutMS: 5_000 }).connect();
  return client;
}

/** A fresh, empty, uniquely named database owned by this worker. */
export async function createTestDb(label = 'db'): Promise<Db> {
  counter += 1;
  const dbName = `pp_test_${runId()}_${WORKER}_${label}${counter}`.slice(0, 60);
  assertDestructiveAllowed({ command: 'test global setup', nodeEnv: 'test', uri: TEST_MONGO_URI, dbName });
  created.push(dbName);
  return (await testClient()).db(dbName);
}

export async function dropTestDbs(): Promise<void> {
  if (!client) return;
  for (const dbName of created.splice(0)) {
    assertDestructiveAllowed({ command: 'test teardown', nodeEnv: 'test', uri: TEST_MONGO_URI, dbName });
    await client.db(dbName).dropDatabase();
  }
  await client.close();
  client = undefined;
}

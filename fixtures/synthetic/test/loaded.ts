// Test support: loads the fixture into a throw-away database (named so that OPS-104 allows it), reads the stored documents
// back as `StoredData` and drops the database. Never imported by production code.
import { randomBytes } from 'node:crypto';
import { MongoClient } from 'mongodb';
import type { Db } from 'mongodb';
import { runMigrations } from '../../../apps/api/src/db/migrations.ts';
import { loadFixture } from '../loader.ts';
import type { StoredData } from '../coverage-predicates.ts';

const URI = process.env.PP_TEST_MONGODB_URI ?? 'mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true';
const COLLECTIONS = ['settings', 'users', 'people', 'goals', 'groups', 'events', 'projects', 'attachments', 'milestones', 'tasks', 'assignments', 'dependencies', 'changeSets', 'auditLog'] as const;

export interface Loaded {
  data: StoredData;
  counts: Record<string, number>;
  loadMs: number;
}

/** A migrated, throw-away database (named so that OPS-104 allows it), dropped when `work` ends. */
export async function withTestDb<T>(work: (db: Db, location: { uri: string; dbName: string }) => Promise<T>): Promise<T> {
  const client = await new MongoClient(URI, { serverSelectionTimeoutMS: 5_000 }).connect();
  const dbName = `pp_test_fixture_${randomBytes(4).toString('hex')}`;
  const db = client.db(dbName);
  try {
    await runMigrations(db);
    return await work(db, { uri: URI, dbName });
  } finally {
    await db.dropDatabase();
    await client.close();
  }
}

/** The stored documents of the collections the predicates and the staged-versus-merged comparison read. */
export async function readStored(db: Db): Promise<StoredData> {
  const data: Record<string, Record<string, unknown>[]> = {};
  for (const name of COLLECTIONS) data[name] = (await db.collection(name).find({}).sort({ _id: 1 }).toArray()) as unknown as Record<string, unknown>[];
  return data;
}

/** `mode` is the loader's: `staged` (default, with the re-plan, QA-203) or `merged` (the final state in one pass). */
export async function loadedFixture(mode?: 'staged' | 'merged'): Promise<Loaded> {
  return withTestDb(async (db, { uri, dbName }) => {
    const started = performance.now();
    const counts = await loadFixture(db, { target: 'plan', uri, dbName, nodeEnv: 'test', ...(mode ? { mode } : {}) });
    const loadMs = performance.now() - started;
    return { data: await readStored(db), counts, loadMs };
  });
}

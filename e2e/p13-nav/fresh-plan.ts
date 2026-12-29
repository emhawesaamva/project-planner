// R3-NAV: these specs build a plan of their own and change it, on the worker's site. The file runs in parallel, so Playwright runs a `beforeAll` once per
// group of tests, and a worker that takes a second group (or a repeat) meets the plan the first one left. `emptyPlan` takes the plan records away first, so
// every group starts from the same, empty plan. Settings, goals, groups and the migrations stay. Test databases only (`startApi` has checked the name).
import { MongoClient } from 'mongodb';
import { MONGO_URI } from '../support/api-process.ts';
import type { Site } from '../support/site.ts';

const PLAN = ['projects', 'milestones', 'tasks', 'waits', 'dependencies', 'assignments', 'attachments', 'people', 'changeSets', 'changeFeed', 'auditLog', 'idempotencyKeys'];

export async function emptyPlan(site: Site): Promise<void> {
  const client = await new MongoClient(MONGO_URI, { serverSelectionTimeoutMS: 5_000 }).connect();
  try {
    const db = client.db(site.api.dbName);
    const there = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((entry) => entry.name));
    for (const name of PLAN) if (there.has(name)) await db.collection(name).deleteMany({});
  } finally {
    await client.close();
  }
}

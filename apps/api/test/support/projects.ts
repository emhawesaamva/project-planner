// Helpers for the P3 tests: create projects through the real routes and read their ranking.
import { expect } from 'vitest';
import { ulidFor } from '@pp/schema';
import { loadFixture } from '../../../../fixtures/synthetic/loader.ts';
import { refApp } from './ref.ts';
import type { Clock } from '../../src/services/clock.ts';
import type { Ref } from './ref.ts';
import { TEST_MONGO_URI, createTestDb } from './testdb.ts';

let counter = 0;
export const keyOf = (stem: string): string => `${stem}-${(counter += 1).toString(36)}x`;

export interface Made {
  id: string;
  key: string;
  version: number;
  rank: number | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any;
}

export async function makeProject(r: Ref, body: Record<string, unknown> = {}): Promise<Made> {
  const key = (body.key as string | undefined) ?? keyOf('proj');
  const response = await r.call('POST', '/projects', { body: { key, title: `Title ${key}`, ...body } });
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  return { id: response.body.data.id, key, version: response.body.data.version, rank: response.body.data.rank, data: response.body.data };
}

/** The keys of the ranked projects, in rank order, with their ranks. */
export async function ranking(r: Ref): Promise<{ key: string; rank: number }[]> {
  const rows = await r.db.collection('projects').find({ rank: { $ne: null } }).sort({ rank: 1 }).project({ key: 1, rank: 1 }).toArray();
  return rows.map((row) => ({ key: String(row.key), rank: Number(row.rank) }));
}

export const ranks = async (r: Ref): Promise<string[]> => (await ranking(r)).map((row) => `${row.key}:${row.rank}`);

/** A test app whose database holds the plan fixture (slice 3), loaded through the real loader (QA-203). */
export async function fixtureApp(label = 'p3fx', clock?: Clock): Promise<Ref> {
  const db = await createTestDb(label);
  const r = await refApp({ db, ...(clock ? { clock } : {}) });
  await loadFixture(db, { target: 'plan', uri: TEST_MONGO_URI, dbName: db.databaseName, nodeEnv: 'test' });
  return r;
}

/** The ids of the fixture projects by key. */
export const fixtureId = (key: string): string => ulidFor('prj', key, 0);

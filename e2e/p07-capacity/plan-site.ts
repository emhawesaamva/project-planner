// OWN-D132: a worker database with the plan fixture that only one spec file reads and writes (the shared `site` is read by specs that count its people
// and check its load). `label` is two letters, unique per spec file. Synthetic data only; the secrets are made in memory (GR-04).
import { randomBytes } from 'node:crypto';
import { MongoClient } from 'mongodb';
import type { APIRequestContext } from '@playwright/test';
import { expect, read, test as base, write } from '../support/screens.ts';
import { alsoOwnOrigins } from '../support/site.ts';
import type { Site } from '../support/site.ts';
import { MONGO_URI, startApi, testDbName } from '../support/api-process.ts';
import { runMigrations } from '../../apps/api/src/db/migrations.ts';
import { loadFixture } from '../../fixtures/synthetic/loader.ts';

export function planTest(label: string) {
  return base.extend<object, { planSite: Site }>({
    planSite: [
      async ({ bearer }, use, workerInfo) => {
        const password = randomBytes(18).toString('base64url');
        const api = await startApi(testDbName(`f${label}${workerInfo.workerIndex}`), { appPassword: password, apiToken: bearer });
        const client = await new MongoClient(MONGO_URI, { serverSelectionTimeoutMS: 5_000 }).connect();
        try {
          await runMigrations(client.db(api.dbName), { log: () => undefined });
          await loadFixture(client.db(api.dbName), { target: 'plan', uri: MONGO_URI, dbName: api.dbName, nodeEnv: 'test' });
        } finally {
          await client.close();
        }
        alsoOwnOrigins.add(new URL(api.baseUrl).origin);
        await use({ api, password, async expireSessions() { /* not used by these specs */ } });
        await api.stop();
      },
      { scope: 'worker' },
    ],
  });
}

export interface Row { from: string | null; percent: number | null; note: string | null }
export interface Person { id: string; name: string; version: number; kind: string; active: boolean; company: string | null; capacity: Row[] }

export async function personNamed(request: APIRequestContext, site: Site, bearer: string, name: string): Promise<Person> {
  const found = (await read<Person[]>(request, site, bearer, '/people')).find((person) => person.name === name);
  expect(found, name).toBeDefined();
  return found as Person;
}
/** Puts a history in place through the API, whatever is there now. */
export async function setCapacity(request: APIRequestContext, site: Site, bearer: string, id: string, capacity: Partial<Row>[]): Promise<void> {
  const now = await read<Person>(request, site, bearer, `/people/${id}`);
  await write(request, site, bearer, 'patch', `/people/${id}`, { capacity }, now.version);
}

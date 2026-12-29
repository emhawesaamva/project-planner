// R1-PAGE: the shared parts of the project-page specs (`e2e/p04-…`, `p06-…`, `p08-…`: ac:check wants each criterion in its own phase folder). A worker
// database of its own with an API token, so data the mixed criteria need beyond the fixture is loaded through the API (Z4, REL-035) without touching
// the database the other specs read.
import { randomBytes } from 'node:crypto';
import { MongoClient } from 'mongodb';
import type { APIRequestContext, Page } from '@playwright/test';
import { test as base, expect, expectNoSeriousViolations, signedIn, FIXED_TIME } from '../support/site.ts';
import type { Site } from '../support/site.ts';
import { startApi, testDbName, MONGO_URI } from '../support/api-process.ts';
import { runMigrations } from '../../apps/api/src/db/migrations.ts';
import { loadFixture } from '../../fixtures/synthetic/loader.ts';

export const test = base.extend<object, { bearer: string; site: Site }>({
  bearer: [
    // eslint-disable-next-line no-empty-pattern -- Playwright worker fixtures take a destructured first parameter
    async ({}, use) => { await use(`pp_${randomBytes(32).toString('base64url')}`); },
    { scope: 'worker' },
  ],
  site: [
    async ({ bearer }, use, workerInfo) => {
      const password = randomBytes(18).toString('base64url');
      const api = await startApi(testDbName(`pg${workerInfo.workerIndex}`), { appPassword: password, apiToken: bearer });
      const client = await new MongoClient(MONGO_URI, { serverSelectionTimeoutMS: 5_000 }).connect();
      try {
        await runMigrations(client.db(api.dbName), { log: () => undefined });
        await loadFixture(client.db(api.dbName), { target: 'plan', uri: MONGO_URI, dbName: api.dbName, nodeEnv: 'test' });
      } finally {
        await client.close();
      }
      await use({ api, password, async expireSessions() { /* not used by this file */ } });
      await api.stop();
    },
    { scope: 'worker' },
  ],
});

export interface Sizing { assignments: { assignmentId: string; personId: string; name: string }[]; taskSum: number | null; schedule: { doneDays: number | null; remainingDays: number | null } | null }
export interface Tracker { groups: { state: string; rows: { dependencyId: string; need: string | null; needFrom: string; notes: string[]; owner: string }[] }[] }

export async function read<T>(request: APIRequestContext, site: Site, bearer: string, path: string): Promise<T> {
  const response = await request.get(`${site.api.baseUrl}/api/v1${path}`, { headers: { authorization: `Bearer ${bearer}` } });
  expect(response.status(), path).toBe(200);
  return ((await response.json()) as { data: T }).data;
}
export async function write(request: APIRequestContext, site: Site, bearer: string, path: string, body: Record<string, unknown>): Promise<{ id: string; key: string }> {
  const response = await request.post(`${site.api.baseUrl}/api/v1${path}`, { headers: { authorization: `Bearer ${bearer}` }, data: { ...body, reason: 'R1-PAGE e2e fixture data (synthetic)' } }); // a token write states its reason (API-162)
  expect(response.status(), `${path}: ${await response.text()}`).toBe(201);
  return ((await response.json()) as { data: { id: string; key: string } }).data;
}

export async function open(page: Page, site: Site, path: string): Promise<void> {
  await page.clock.setFixedTime(FIXED_TIME);
  await signedIn(page, site, path);
  await expect(page.getByTestId('project-ready')).toBeAttached();
}
export const text = async (page: Page, id: string): Promise<string> => (await page.getByTestId(id).innerText()).replace(/\s+/g, ' ').trim();
export const headers = (page: Page, table: string): Promise<string[]> => page.locator(`[data-testid="${table}"] thead th`).evaluateAll((nodes) => nodes.map((n) => (n.textContent ?? '').replace(/[▲▼]/g, '').trim()));
export const ids = (page: Page, selector: string): Promise<string[]> => page.locator(selector).evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-testid') ?? ''));
/** One string per body row, the cells joined with " | ". */
export const rowTexts = (page: Page, table: string): Promise<string[]> => page.locator(`[data-testid="${table}"] tbody tr`).evaluateAll((rows) => rows.map((row) => [...row.querySelectorAll('th, td')].map((cell) => (cell.textContent ?? '').replace(/\s+/g, ' ').trim()).join(' | ')));


/**
 * R2-PAGE (OWN-D57, OWN-D65): the page as a role that may not write sees it, which is the Release 1 read-only page. The role is changed in the answer
 * of `auth.session` (the harness has one web password, the owner's); call it before the page is loaded, and `asOwner` to go back.
 */
export async function asViewer(page: Page): Promise<void> {
  await page.route('**/api/v1/auth/session', async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { data: { user?: { role: string } } };
    if (body.data.user) body.data.user.role = 'viewer';
    await route.fulfill({ response, json: body });
  });
}
export const asOwner = (page: Page): Promise<void> => page.unroute('**/api/v1/auth/session');
/** Loads `path` in the session the page already has and waits for the project page. */
export async function go(page: Page, site: Site, path: string): Promise<void> {
  await page.goto(`${site.api.baseUrl}${path}`);
  await expect(page.getByTestId('project-ready')).toBeAttached();
}

export { expect, expectNoSeriousViolations, signedIn, FIXED_TIME };

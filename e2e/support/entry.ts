// R2-PAGE: the shared parts of the project page data-entry specs (`e2e/p03-page-header`, `p04-page-…`, `r2-page-…`). Each spec file gets a database of its own (migrations only,
// no plan data) through `entryTest(label)`: the plan is built through the API and the page does every write under test. Synthetic data only.
import type { Page, Request } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { MongoClient } from 'mongodb';
import { test as base, expect, read, write, visit, apiRequests, discardEdit, expectNoSeriousViolations } from './screens.ts';
import { alsoOwnOrigins } from './site.ts';
import type { Site } from './site.ts';
import { startApi, testDbName, MONGO_URI } from './api-process.ts';
import type { StartOptions } from './api-process.ts';
import { runMigrations } from '../../apps/api/src/db/migrations.ts';

/** A `test` whose `entrySite` is an empty site only this spec file reads. `label` is two or three letters, unique per spec file. */
export function entryTest(label: string, options: Pick<StartOptions, 'productionLimits'> = {}) {
  return base.extend<object, { entrySite: Site }>({
    entrySite: [
      async ({ bearer }, use, workerInfo) => {
        const password = randomBytes(18).toString('base64url');
        const api = await startApi(testDbName(`e${label}${workerInfo.workerIndex}`), { ...options, appPassword: password, apiToken: bearer });
        const client = await new MongoClient(MONGO_URI, { serverSelectionTimeoutMS: 5_000 }).connect();
        try {
          await runMigrations(client.db(api.dbName), { log: () => undefined });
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

export interface Sent { method: string; path: string; ifMatch: string | undefined; body: unknown; query: string }

/** Records every write the page sends to the API (not the preview, which writes nothing): method, path, `If-Match`, the JSON body. */
export function writesOf(page: Page): Sent[] {
  const sent: Sent[] = [];
  page.on('request', (request: Request) => {
    const url = new URL(request.url());
    if (!url.pathname.startsWith('/api/v1/') || request.method() === 'GET' || url.pathname === '/api/v1/changes/preview') return;
    const data = request.postData();
    sent.push({ method: request.method(), path: url.pathname.replace('/api/v1', ''), ifMatch: request.headers()['if-match'], body: data ? JSON.parse(data) as unknown : null, query: url.search });
  });
  return sent;
}

/** A refusal as the server words it, for a faked answer (the single owner always passes the real checks). */
export const problem = (status: number, code: string, errors: object[] = []) => ({
  status, contentType: 'application/problem+json',
  body: JSON.stringify({ type: 'about:blank', title: 'Refused', status, code, detail: 'Refused.', instance: '/api/v1/x', requestId: 'req_synthetic', errors }),
});

/** The page as a role that may not write sees it: the role is changed in the answer of `auth.session` (the server is not involved). */
export async function asRole(page: Page, role: string): Promise<void> {
  await page.route('**/api/v1/auth/session', async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { data: { user?: { role: string } } };
    if (body.data.user) body.data.user.role = role;
    await route.fulfill({ response, json: body });
  });
}

export { expect, read, write, visit, apiRequests, discardEdit, expectNoSeriousViolations };
export type { Site };

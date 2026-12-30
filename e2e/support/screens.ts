// R1-SCREENS: worker fixtures for the join specs (cross-screen checks, `e2e/p02-…`, `p03-…`, `p06-…`, `p12-…`, `p13-…`, `rel-…`). Every one gets a
// worker database of its own (the screen lanes' specs read the plan fixture and count its records, so data these specs add must never reach them):
//   `site`      the plan fixture plus an API token (data the mixed criteria need beyond the fixture is loaded through the API, Z4, REL-035);
//   `emptySite` migrations only, no plan data (UI-926 empty plan);
//   `scaleSite` the 120-project scale fixture (QA-204);
//   `ownSite`   migrations only, for specs that build their own plan through the API (OWN-D9): no other spec reads it.
//   `rowSite`   migrations only, for the OWN-D19 row-link spec that changes data (a background refresh);
//   `nameSite`  migrations only, for the OWN-D15 installation-name spec, which sets and clears `settings.installationName`.
//   `unrankedSite` migrations only, for the OWN-D22 spec (unranked projects are in the plan): no other spec reads it.
//   `waitSite`  migrations only, for the OWN-D25 spec (waits): it builds the small waits plan through the API; no other spec reads it.
//   `formSite`  migrations only, for the OWN-D26 spec (the Waits add, edit and delete form writes through the UI): no other spec reads it.
//   `jiraSite`  migrations only, for the OWN-D21 "Open in Jira" spec, which sets `settings.jiraBaseUrl`.
// The pages are served from the production build (`pnpm build` first). Nothing here is real data (GR-03); secrets are generated in memory (GR-04).
import { randomBytes } from 'node:crypto';
import { MongoClient } from 'mongodb';
import type { APIRequestContext, Page } from '@playwright/test';
import { test as base, expect, expectNoSeriousViolations, signedIn, FIXED_TIME, alsoOwnOrigins } from './site.ts';
import type { Site } from './site.ts';
import { startApi, testDbName, MONGO_URI } from './api-process.ts';
import { runMigrations } from '../../apps/api/src/db/migrations.ts';
import { loadFixture } from '../../fixtures/synthetic/loader.ts';
import { loadScale } from '../../fixtures/synthetic/scale/generate.ts';

type Seed = 'plan' | 'empty' | 'scale';

async function start(label: string, seed: Seed, bearer: string): Promise<Site> {
  const password = randomBytes(18).toString('base64url');
  const api = await startApi(testDbName(label), { appPassword: password, apiToken: bearer });
  const client = await new MongoClient(MONGO_URI, { serverSelectionTimeoutMS: 5_000 }).connect();
  try {
    await runMigrations(client.db(api.dbName), { log: () => undefined });
    if (seed === 'plan') await loadFixture(client.db(api.dbName), { target: 'plan', uri: MONGO_URI, dbName: api.dbName, nodeEnv: 'test' });
    if (seed === 'scale') await loadScale(client.db(api.dbName), { projects: 120 });
  } finally {
    await client.close();
  }
  alsoOwnOrigins.add(new URL(api.baseUrl).origin); // the guard of site.ts accepts the other databases' APIs of this worker as its own
  return { api, password, async expireSessions() { /* not used by these specs */ } };
}

export const test = base.extend<object, { bearer: string; site: Site; emptySite: Site; scaleSite: Site; ownSite: Site; briefSite: Site; refreshSite: Site; rowSite: Site; jiraSite: Site; waitSite: Site; formSite: Site; nameSite: Site; unrankedSite: Site }>({
  bearer: [
    // eslint-disable-next-line no-empty-pattern -- Playwright worker fixtures take a destructured first parameter
    async ({}, use) => { await use(`pp_${randomBytes(32).toString('base64url')}`); },
    { scope: 'worker' },
  ],
  site: [
    async ({ bearer }, use, workerInfo) => {
      const site = await start(`sc${workerInfo.workerIndex}`, 'plan', bearer);
      await use(site);
      await site.api.stop();
    },
    { scope: 'worker' },
  ],
  emptySite: [
    async ({ bearer }, use, workerInfo) => {
      const site = await start(`se${workerInfo.workerIndex}`, 'empty', bearer);
      await use(site);
      await site.api.stop();
    },
    { scope: 'worker' },
  ],
  ownSite: [
    async ({ bearer }, use, workerInfo) => {
      const site = await start(`so${workerInfo.workerIndex}`, 'empty', bearer);
      await use(site);
      await site.api.stop();
    },
    { scope: 'worker' },
  ],
  // One empty database per spec that builds its own plan: specs that share a worker would otherwise see each other's projects
  // (the OWN-D9 Roadmap spec counts the ungrouped projects, so a ranked project added by another spec breaks it).
  briefSite: [
    async ({ bearer }, use, workerInfo) => {
      const site = await start(`sb${workerInfo.workerIndex}`, 'empty', bearer);
      await use(site);
      await site.api.stop();
    },
    { scope: 'worker' },
  ],
  refreshSite: [
    async ({ bearer }, use, workerInfo) => {
      const site = await start(`sr${workerInfo.workerIndex}`, 'empty', bearer);
      await use(site);
      await site.api.stop();
    },
    { scope: 'worker' },
  ],
  rowSite: [
    async ({ bearer }, use, workerInfo) => {
      const site = await start(`sw${workerInfo.workerIndex}`, 'empty', bearer);
      await use(site);
      await site.api.stop();
    },
    { scope: 'worker' },
  ],
  waitSite: [
    async ({ bearer }, use, workerInfo) => {
      const site = await start(`sv${workerInfo.workerIndex}`, 'empty', bearer);
      await use(site);
      await site.api.stop();
    },
    { scope: 'worker' },
  ],
  formSite: [
    async ({ bearer }, use, workerInfo) => {
      const site = await start(`sx${workerInfo.workerIndex}`, 'empty', bearer);
      await use(site);
      await site.api.stop();
    },
    { scope: 'worker' },
  ],
  jiraSite: [
    async ({ bearer }, use, workerInfo) => {
      const site = await start(`sj${workerInfo.workerIndex}`, 'empty', bearer);
      await use(site);
      await site.api.stop();
    },
    { scope: 'worker' },
  ],
  nameSite: [
    async ({ bearer }, use, workerInfo) => {
      const site = await start(`sm${workerInfo.workerIndex}`, 'empty', bearer);
      await use(site);
      await site.api.stop();
    },
    { scope: 'worker' },
  ],
  unrankedSite: [
    async ({ bearer }, use, workerInfo) => {
      const site = await start(`su${workerInfo.workerIndex}`, 'empty', bearer);
      await use(site);
      await site.api.stop();
    },
    { scope: 'worker' },
  ],
  scaleSite: [
    async ({ bearer }, use, workerInfo) => {
      const site = await start(`ss${workerInfo.workerIndex}`, 'scale', bearer);
      await use(site);
      await site.api.stop();
    },
    { scope: 'worker' },
  ],
});

export async function read<T>(request: APIRequestContext, site: Site, bearer: string, path: string): Promise<T> {
  const response = await request.get(`${site.api.baseUrl}/api/v1${path}`, { headers: { authorization: `Bearer ${bearer}` } });
  expect(response.status(), path).toBe(200);
  return ((await response.json()) as { data: T }).data;
}

/** A token write states its reason (API-162); returns the created record. */
export async function write<T = { id: string; key: string; version: number }>(request: APIRequestContext, site: Site, bearer: string, method: 'post' | 'patch', path: string, body: Record<string, unknown>, version?: number): Promise<T> {
  const headers: Record<string, string> = { authorization: `Bearer ${bearer}`, ...(version === undefined ? {} : { 'if-match': `"${version}"` }) }; // an update names the version it read
  const response = await request[method](`${site.api.baseUrl}/api/v1${path}`, { headers, data: { ...body, reason: 'R1-SCREENS e2e fixture data (synthetic)' } });
  expect(response.status(), `${path}: ${await response.text()}`).toBeLessThan(300);
  return ((await response.json()) as { data: T }).data;
}

/** Signs in on the first call, then moves to `path` in the same session; waits for the shell and the page's own marker. */
export async function visit(page: Page, site: Site, path: string, ready: string): Promise<void> {
  await page.clock.setFixedTime(FIXED_TIME);
  if (page.url().startsWith(site.api.baseUrl)) await page.goto(`${site.api.baseUrl}${path}`);
  else await signedIn(page, site, path);
  await expect(page.getByTestId(ready)).toBeAttached();
}

/** Records every request to the API of this page (method and path). */
export function apiRequests(page: Page): string[] {
  const sent: string[] = [];
  page.on('request', (request) => { const url = new URL(request.url()); if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/mcp')) sent.push(`${request.method()} ${url.pathname}`); });
  return sent;
}

/** The XSS corpus of the Release 1 text checks: tags, handlers, unsafe links, an outside image and stylesheet (SEC-330). */
export const CORPUS = [
  '<script>window.__xss=1</script>', '<img src=x onerror="window.__xss=1">', '<svg onload="window.__xss=1"></svg>', '<iframe srcdoc="<script>parent.__xss=1</script>"></iframe>',
  '<a href="javascript:window.__xss=1">click</a>', '[x](javascript:window.__xss=1)', '![t](https://evil.example/p.png)', '<style>@import "//evil.example/x.css";</style>',
];

/** After a page of the corpus: nothing ran, no dialog, and no element or attribute of the corpus reached the DOM of `area`. */
export async function expectInert(page: Page, area: string, dialogs: () => number): Promise<void> {
  expect(await page.evaluate('window.__xss')).toBeUndefined();
  expect(dialogs()).toBe(0);
  const scope = page.getByTestId(area);
  for (const selector of ['script', 'iframe', 'svg[onload]', 'img', 'form', 'style', '[onclick]', '[onerror]', '[onload]', 'a[href^="javascript:" i]', 'a[href*="javascript:" i]']) {
    expect(await scope.locator(selector).count(), `${selector} in ${area}`).toBe(0);
  }
}

/** Arms the page: `window.__xss` starts undefined and every dialog is counted and dismissed. */
export async function armXss(page: Page): Promise<() => number> {
  await page.addInitScript('window.__xss = undefined');
  let dialogs = 0;
  page.on('dialog', (dialog) => { dialogs += 1; void dialog.dismiss(); });
  return () => dialogs;
}

/** Every Release 1 route of UI-100 and three project pages, each with the marker that says its page has read its data. */
export function r1Routes(): { path: string; ready: string }[] {
  return [
    { path: '/goals', ready: 'goals-ready' }, { path: '/roadmap', ready: 'roadmap-ready' }, { path: '/quarters', ready: 'quarters-ready' }, { path: '/workload', ready: 'load-ready' },
    { path: '/dependencies', ready: 'deps-ready' }, { path: '/projects', ready: 'projects-ready' }, { path: '/projects?view=table', ready: 'projects-ready' },
    { path: '/projects/alpha-upgrade', ready: 'project-ready' }, { path: '/projects/kappa-vendor-review', ready: 'project-ready' }, { path: '/projects/theta-legacy-retire', ready: 'project-ready' },
  ];
}

/** OWN-D71: answers "Discard your edit?" (asked when Cancel or Esc leaves a changed form or field) with Discard. */
export async function discardEdit(page: Page): Promise<void> {
  await expect(page.getByTestId('dialog-unsaved')).toBeVisible();
  await page.getByTestId('dialog-unsaved-leave').click();
  await expect(page.getByTestId('dialog-unsaved')).toBeHidden();
}

export { expect, expectNoSeriousViolations, signedIn, FIXED_TIME };

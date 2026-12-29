// OWN-D17 (2026-12-15): the small auto-refresh. About every 30 s while the tab is visible the web app asks `changes.feed` whether a change newer than
// the last one seen exists and, only then, re-fetches the page's data; returning to the tab checks at once; a hidden tab sends nothing. The data changes
// here through the API with a token (another channel than the page's session), on a worker database of its own (`refreshSite`), synthetic names only.
// The clock is installed (`page.clock`), so the 30 s wait is `runFor`, not real time.
import { test, expect, write, visit, apiRequests } from '../support/screens.ts';
import { FIXED_TIME, signInWith } from '../support/site.ts';
import { MONGO_URI } from '../support/api-process.ts';
import { MongoClient } from 'mongodb';
import type { Page } from '@playwright/test';

test.describe.configure({ mode: 'serial' });

const FEED = 'GET /api/v1/changes/feed';
const feedCount = (sent: string[]): number => sent.filter((line) => line === FEED).length;

/** Makes the page's visibility state `state` and tells the page, the way a tab switch does. */
async function setVisibility(page: Page, state: 'hidden' | 'visible'): Promise<void> {
  await page.evaluate(`(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => '${state}' });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => ${state === 'hidden'} });
    document.dispatchEvent(new Event('visibilitychange'));
  })()`);
}

test.describe('Auto-refresh (OWN-D17)', () => {
  test('OWN-D17 [e2e] a change made through the API shows on an open project page within the poll, with the drawer still open, no reload and no loading state; with the tab hidden no feed request is sent and returning to the tab picks the change up', async ({ page, request, refreshSite, bearer }) => {
    const project = await write(request, refreshSite, bearer, 'post', '/projects', { key: 'refresh-one', title: 'Refresh One', lifecycle: 'active', rank: 1, startDate: '2027-02-01', sizeDays: 10 });
    const task = await write<{ id: string; version: number }>(request, refreshSite, bearer, 'post', `/projects/${project.key}/tasks`, { name: 'First task title' });

    await page.clock.install({ time: FIXED_TIME });
    const sent = apiRequests(page);
    await visit(page, refreshSite, `/projects/${project.key}?drawer=size`, 'project-ready');
    await expect(page.getByTestId('drawer-size')).toBeVisible();
    await expect(page.getByTestId(`project-task-${task.id}-name`)).toHaveText('First task title');
    expect(feedCount(sent), 'one check on start takes the starting position').toBe(1);
    await page.evaluate('window.__mark = 1'); // a reload would clear this

    // a poll with no change re-fetches nothing
    const before = sent.length;
    await page.clock.runFor(30_000);
    await expect.poll(() => feedCount(sent)).toBe(2);
    expect(sent.slice(before)).toEqual([FEED]);

    // a change through the API: the next poll sees it and the page re-fetches
    const renamed = await write<{ version: number }>(request, refreshSite, bearer, 'patch', `/tasks/${task.id}`, { name: 'Renamed by the API' }, task.version);
    await page.evaluate(`(() => {
      window.__sawLoading = false;
      new MutationObserver(() => { if (document.querySelector('[data-testid^="state-loading-"], [data-testid^="state-error-"]')) window.__sawLoading = true; }).observe(document.body, { childList: true, subtree: true });
    })()`);
    await page.clock.runFor(30_000);
    await expect(page.getByTestId(`project-task-${task.id}-name`)).toHaveText('Renamed by the API');
    expect(feedCount(sent)).toBe(3);
    await expect(page.getByTestId('drawer-size')).toBeVisible(); // the open drawer stayed open
    expect(new URL(page.url()).searchParams.get('drawer')).toBe('size');
    expect(await page.evaluate('window.__mark')).toBe(1); // no reload
    expect(await page.evaluate('window.__sawLoading'), 'no loading or error state flashed over the page').toBe(false);
    // no second invalidation for the one change: the next poll finds nothing new and re-fetches nothing
    const afterChange = sent.length;
    await page.clock.runFor(30_000);
    await expect.poll(() => feedCount(sent)).toBe(4);
    expect(sent.slice(afterChange)).toEqual([FEED]);

    // hidden: no feed request however long the tab stays hidden
    await setVisibility(page, 'hidden');
    const hiddenAt = feedCount(sent);
    await write(request, refreshSite, bearer, 'patch', `/tasks/${task.id}`, { name: 'Renamed while hidden' }, renamed.version);
    await page.clock.runFor(120_000);
    expect(feedCount(sent), 'no feed request while hidden').toBe(hiddenAt);
    await expect(page.getByTestId(`project-task-${task.id}-name`)).toHaveText('Renamed by the API');

    // back on the tab: one check at once, and the change shows
    await setVisibility(page, 'visible');
    await expect(page.getByTestId(`project-task-${task.id}-name`)).toHaveText('Renamed while hidden');
    expect(feedCount(sent)).toBe(hiddenAt + 1);
    await expect(page.getByTestId('drawer-size')).toBeVisible();
  });

  test('OWN-D17 [e2e] the sign-in page sends no feed request however long it stays open', async ({ page, refreshSite }) => {
    await page.clock.install({ time: FIXED_TIME });
    const sent = apiRequests(page);
    await page.goto(`${refreshSite.api.baseUrl}/goals`);
    await expect(page.getByTestId('auth-gate')).toBeVisible();
    await page.clock.runFor(120_000);
    expect(sent.filter((line) => line.includes('/changes/'))).toEqual([]);
  });

  test('OWN-D17 [e2e] a 401 on the feed check opens the sign-in dialog once and stops the poll; after signing in again the poll resumes and finds a change made meanwhile', async ({ page, request, refreshSite, bearer }) => {
    const project = await write(request, refreshSite, bearer, 'post', '/projects', { key: 'refresh-two', title: 'Refresh Two', lifecycle: 'active', rank: 2, startDate: '2027-03-01', sizeDays: 5 });
    const task = await write<{ id: string; version: number }>(request, refreshSite, bearer, 'post', `/projects/${project.key}/tasks`, { name: 'Second task title' });
    await page.clock.install({ time: FIXED_TIME });
    const sent = apiRequests(page);
    await visit(page, refreshSite, `/projects/${project.key}`, 'project-ready');
    const start = feedCount(sent);

    const handle = await new MongoClient(MONGO_URI, { serverSelectionTimeoutMS: 5_000 }).connect(); // the harness's own database handle, never an HTTP endpoint (UI-906)
    try { await handle.db(refreshSite.api.dbName).collection('sessions').deleteMany({}); } finally { await handle.close(); }
    await write(request, refreshSite, bearer, 'patch', `/tasks/${task.id}`, { name: 'Renamed during sign-out' }, task.version);

    await page.clock.runFor(30_000);
    const dialog = page.getByTestId('dialog-signin');
    await expect(dialog).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/projects/refresh-two'); // in place, no navigation
    expect(feedCount(sent)).toBe(start + 1);
    await page.clock.runFor(180_000);
    expect(feedCount(sent), 'a 401 stops the poll: no retry loop').toBe(start + 1);

    await signInWith(page, refreshSite.password);
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId(`project-task-${task.id}-name`)).toHaveText('Renamed during sign-out'); // the sign-in re-reads the page
    await page.clock.runFor(30_000);
    await expect.poll(() => feedCount(sent)).toBeGreaterThan(start + 1); // the poll is running again
  });
});

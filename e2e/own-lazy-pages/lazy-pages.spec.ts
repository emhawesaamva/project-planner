// Owner 2026-12-30 (UI-004): most pages are a file of their own. A tab left open across a deploy asks for a file that is gone: one reload picks up the new build,
// a second failure says so, and an edit that is not saved is never reloaded away. While a file comes the page area says "Loading…" and the shell stands still.
import type { Page, Route } from '@playwright/test';
import { expectNoSeriousViolations, test, expect } from '../support/site.ts';
import { visit } from '../support/screens.ts';

const WORKLOAD = /\/assets\/Load-[^/]+\.js$/; // the Workload page (`routes/workload/Load.tsx`)
const gone = (route: Route) => route.fulfill({ status: 404, contentType: 'application/problem+json', body: '{}' });
const inRail = (page: Page, name: string) => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name, exact: true });
/** The documents the tab loads from now on. */
function documents(page: Page): string[] {
  const loaded: string[] = [];
  page.on('request', (request) => { if (request.isNavigationRequest() && request.frame() === page.mainFrame()) loaded.push(new URL(request.url()).pathname); });
  return loaded;
}

test.describe('pages in files of their own', () => {
  test('[e2e] a page whose file is gone is loaded again once, and opens', async ({ page, site }) => {
    await visit(page, site, '/', 'projects-ready');
    let asked = 0;
    await page.route(WORKLOAD, (route) => { asked += 1; return asked === 1 ? gone(route) : route.continue(); });
    const loaded = documents(page);
    await inRail(page, 'Workload').click();
    await expect(page.getByTestId('load-ready')).toBeAttached();
    expect(loaded).toEqual(['/workload']);
    expect(await page.evaluate('Object.keys(sessionStorage).filter((key) => key === "pp.reloadedFor").length')).toBe(0);
  });

  test('[e2e] a file that stays away: one reload, then a message with Reload; the other pages work, and Reload opens the page once the file is there', async ({ page, site }) => {
    await visit(page, site, '/', 'projects-ready');
    await page.route(WORKLOAD, gone);
    const loaded = documents(page);
    await inRail(page, 'Workload').click();
    await expect(page.getByTestId('state-error-page')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('This page could not be loaded');
    await expect(page.getByTestId('state-error-page')).toContainText('Reload to try now.');
    await expectNoSeriousViolations(page, 'the message of a page that could not be loaded');
    expect(loaded).toEqual(['/workload']);
    await inRail(page, 'Team').click();
    await expect(page.getByTestId('team-table')).toBeVisible();
    await inRail(page, 'Workload').click();
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
    await expect(page.getByTestId('state-error-page')).toBeVisible();
    expect(loaded).toEqual(['/workload']); // no second reload of its own
    await page.unroute(WORKLOAD);
    await page.getByTestId('state-page-reload').click();
    await expect(page.getByTestId('load-ready')).toBeAttached();
    expect(loaded).toEqual(['/workload', '/workload']);
  });

  test('[e2e] the message goes by itself: once the file can be had the page takes its place without a reload, with its heading focused, titled and announced', async ({ page, site }) => {
    await visit(page, site, '/', 'projects-ready');
    await page.route(WORKLOAD, gone);
    await inRail(page, 'Workload').click();
    await expect(page.getByTestId('state-error-page')).toBeVisible(); // after the one reload
    const loaded = documents(page);
    await page.getByTestId('state-page-reload').focus();
    await page.unroute(WORKLOAD);
    await expect(page.getByTestId('load-ready')).toBeAttached({ timeout: 20_000 }); // by the waits alone
    await expect(page.getByTestId('state-error-page')).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
    await expect(page.getByTestId('shell-live')).toHaveText('Workload');
    await expect(page).toHaveTitle(/^Workload - /);
    expect(loaded).toEqual([]);
  });

  test('[e2e] a page opened without a connection comes when the browser is online again; the keyboard stays in the search box', async ({ page, site }) => {
    await visit(page, site, '/', 'projects-ready');
    const loaded = documents(page);
    await page.context().setOffline(true);
    await inRail(page, 'Workload').click();
    await expect(page.getByTestId('state-error-page')).toBeVisible();
    await inRail(page, 'Team').click();
    await expect(page.getByTestId('state-error-page')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused(); // Team's own message has taken the focus, as every page that is opened does
    const box = page.getByRole('banner').getByRole('searchbox');
    await box.focus();
    await page.context().setOffline(false);
    await expect(page.getByTestId('team-table')).toBeVisible();
    await expect(page.getByTestId('shell-live')).toHaveText('Team');
    await expect(box).toBeFocused();
    await inRail(page, 'Workload').click(); // opened again: asked for again
    await expect(page.getByTestId('load-ready')).toBeAttached();
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
    expect(loaded).toEqual([]);
  });

  test('[e2e] with text typed in quick add while the file was asked for, the page is not reloaded: the message says to save first, and the text stands', async ({ page, site }) => {
    await visit(page, site, '/', 'projects-ready');
    let fail: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { fail = resolve; });
    await page.route(WORKLOAD, async (route) => { await held; await gone(route); });
    const loaded = documents(page);
    await inRail(page, 'Workload').click();
    await expect(page.getByTestId('state-loading-page')).toBeAttached();
    await page.getByTestId('shell-button-add').click();
    await page.getByTestId('shell-add-kind-project').click();
    await page.getByTestId('project-newform-title').fill('Lazy Example');
    fail();
    await expect(page.getByTestId('state-error-page')).toContainText('save it before you reload');
    await expect(page.getByTestId('project-newform-title')).toHaveValue('Lazy Example');
    expect(loaded).toEqual([]);
  });

  test('[e2e] while the file comes the page area says Loading and the shell stands still; then the heading has the focus and is announced', async ({ page, site }) => {
    await visit(page, site, '/', 'projects-ready');
    let come: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { come = resolve; });
    await page.route(WORKLOAD, async (route) => { await held; await route.continue(); });
    const places = () => Promise.all([page.getByTestId('shell-header').boundingBox(), page.getByRole('navigation', { name: 'Main' }).boundingBox()]);
    const before = await places();
    await inRail(page, 'Workload').click();
    await expect(page.getByTestId('state-loading-page')).toHaveText('Loading…');
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(0); // the page that was left is gone
    expect(await places()).toEqual(before);
    await expectNoSeriousViolations(page, 'a page whose file is on its way');
    come();
    await expect(page.getByTestId('load-ready')).toBeAttached();
    await expect(page.getByTestId('state-loading-page')).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
    await expect(page.getByTestId('shell-live')).toHaveText('Workload');
    await expect(page).toHaveTitle(/^Workload - /);
  });

  test('[e2e] every page of the rail opens by its link with its heading focused, and Back and Forward go through them without loading the app again', async ({ page, site }) => {
    await visit(page, site, '/', 'projects-ready');
    const loaded = documents(page);
    const walk: [string, string][] = [['Goals', '/goals'], ['Projects', '/projects'], ['Roadmap', '/roadmap'], ['What if', '/what-if'], ['Quarters', '/quarters'], ['Workload', '/workload'], ['Team', '/team'], ['Dependencies', '/dependencies'], ['Settings', '/settings/general']];
    const h1 = page.getByRole('heading', { level: 1 });
    const headings: string[] = [];
    for (const [name, path] of walk) {
      await inRail(page, name).click();
      await expect(page).toHaveURL(new RegExp(`${path}(\\?.*)?$`));
      await expect(h1).toBeFocused();
      headings.push(await h1.innerText());
    }
    expect(new Set(headings).size).toBe(walk.length);
    for (let i = walk.length - 2; i >= 0; i -= 1) {
      await page.goBack();
      await expect(h1).toHaveText(headings[i] as string);
    }
    for (let i = 1; i < walk.length; i += 1) {
      await page.goForward();
      await expect(h1).toHaveText(headings[i] as string);
    }
    expect(loaded).toEqual([]);
  });
});

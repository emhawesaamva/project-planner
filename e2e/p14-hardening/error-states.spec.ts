// R3-POLISH (P14-AC-22, S14-1, S14-3, S14-4, S14-5; OWN-D138, OWN-D150): the states a reader meets when something is wrong, on every route of the router:
// not found, a failed read, no connection and a session that has ended; an edit that survives the sign-in; and saves that collide again and again.
// A 403 page needs roles (Release 4, R4-ACCOUNTS): in simple access mode nothing is forbidden to the one user, so it is not tested here.
// Synthetic data only. The plan fixture is read; what is written is written on a database of this file.
import { MongoClient } from 'mongodb';
import type { Page } from '@playwright/test';
import { MONGO_URI } from '../support/api-process.ts';
import { entryTest, expect, expectNoSeriousViolations, read, visit, write } from '../support/entry.ts';
import { signInWith } from '../support/site.ts';
import type { Site } from '../support/site.ts';
import { ROUTES, idsOf, pathOf } from './routes.ts';

const test = entryTest('he');
const problem500 = { status: 500, contentType: 'application/problem+json', body: JSON.stringify({ type: 'about:blank', title: 'Something went wrong', status: 500, code: 'internal_error', detail: 'The server could not answer.', instance: '/api/v1/x', requestId: 'req_synthetic' }) };
const failReads = (page: Page) => page.route('**/api/v1/**', (route) => (route.request().method() === 'GET' && new URL(route.request().url()).pathname !== '/api/v1/auth/session' ? route.fulfill(problem500) : route.continue()));
/** Ends every session of the site in its database, never through an HTTP endpoint: a session revoked on the server. */
async function revokeSessions(site: Site): Promise<void> {
  const handle = await new MongoClient(MONGO_URI, { serverSelectionTimeoutMS: 5_000 }).connect();
  try { await handle.db(site.api.dbName).collection('sessions').deleteMany({}); } finally { await handle.close(); }
}
/** Moves inside the app, as a link does: no document is asked of the server, so it works with no connection. */
const moveTo = (page: Page, path: string) => page.evaluate(`(() => { history.pushState(null, '', ${JSON.stringify(path)}); dispatchEvent(new PopStateEvent('popstate')); })()`);
/** Nothing of the inside of the program is shown to the reader. */
async function expectNoStackTrace(page: Page, what: string): Promise<void> {
  const text = await page.getByTestId('shell-main').innerText();
  expect(text, what).not.toMatch(/\n\s+at \S+ \(|node_modules|\.tsx?:\d+|TypeError|ReferenceError|Unhandled|stack/i);
}

test.describe('what a reader meets when something is wrong', () => {
  test.setTimeout(180_000);

  test('P14-AC-22 [e2e] error pages on every route: a failed read shows the error state with Retry, which reads again; with no connection the banner says so and the state offers Retry; an address that is no route, and a record that does not exist, show the not-found state with the way to the start page; no state shows the inside of the program', async ({ page, site }) => {
    await visit(page, site, '/goals', 'goals-ready');
    const ids = await idsOf(page, site);

    // 500: the page's own error state, and Retry is the way back
    await failReads(page);
    for (const route of ROUTES) {
      await page.goto(`${site.api.baseUrl}${pathOf(route, ids)}`);
      const state = page.locator('[data-testid^="state-error-"]').first();
      await expect(state, `${route.name}: the error state`).toBeVisible();
      await expect(state).toContainText('Something went wrong');
      await expect(state.getByRole('button', { name: 'Retry' }), `${route.name}: Retry`).toBeVisible();
      await expectNoStackTrace(page, `${route.name}, error`);
    }
    await page.unroute('**/api/v1/**');
    await page.locator('[data-testid^="state-error-"]').first().getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByTestId(ROUTES.at(-1)?.ready ?? '')).toBeAttached();
    await expect(page.locator('[data-testid^="state-error-"]')).toHaveCount(0);

    // no connection: the banner says so on every route; a read that cannot be made waits (it is not an error of the server), and nothing breaks.
    // The way back is the connection itself: the banner goes and the page reads what it was waiting for.
    await visit(page, site, '/goals', 'goals-ready');
    await page.context().setOffline(true);
    await expect(page.getByTestId('shell-banner-offline')).toHaveText("You're offline or the server isn't reachable.");
    for (const route of ROUTES.filter((one) => one.path !== '/goals')) {
      await moveTo(page, pathOf(route, ids));
      await expect(page.getByTestId('shell-banner-offline'), `${route.name}: the banner with no connection`).toBeVisible();
      await expect(page.locator(`[data-testid="${route.ready}"], [data-testid^="state-loading-"], [data-testid^="state-error-"]`).first(), `${route.name}: the page waits, shows what it has, or says it cannot reach the server`).toBeAttached();
      await expect(page.getByTestId('shell-user-menu')).toBeVisible();
      await expectNoStackTrace(page, `${route.name}, no connection`);
    }
    await expectNoSeriousViolations(page, 'a route with no connection');
    await page.context().setOffline(false);
    await expect(page.getByTestId('shell-banner-offline')).toHaveCount(0);
    const last = page.locator('[data-testid^="state-error-"]').first();
    if (await last.count() > 0) await last.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByTestId(ROUTES.at(-1)?.ready ?? '')).toBeAttached();

    // not found: no such route, no such record, a Settings section of a later release
    for (const path of ['/no-such-route', '/projects/no-such-project', '/people/per_00000000000000000000000000', '/settings/users', '/inbox']) {
      await page.goto(`${site.api.baseUrl}${path}`);
      const state = page.locator('[data-testid^="state-restricted-"]').first();
      await expect(state, `${path}: not found`).toBeVisible();
      await expect(state).toContainText("This doesn't exist, or you don't have access to it.");
      await expectNoStackTrace(page, `${path}, not found`);
      await state.getByRole('link', { name: 'Go to the start page' }).click();
      await expect(page).toHaveURL(`${site.api.baseUrl}/`);
      await expect(page.getByTestId('projects-ready')).toBeAttached();
    }
  });

  test('P14/AC-22 [e2e] signed out on every route: an address opened with no session shows the sign-in page at that address, and after signing in the route itself; a session that ended on a page that is open asks for the password over the page', async ({ page, site }) => {
    await visit(page, site, '/goals', 'goals-ready');
    const ids = await idsOf(page, site);
    await revokeSessions(site);
    for (const route of ROUTES) {
      const path = pathOf(route, ids);
      await page.context().clearCookies();
      await page.goto(`${site.api.baseUrl}${path}`);
      await expect(page.getByTestId('auth-gate'), `${route.name}: the sign-in page`).toBeVisible();
      expect(page.url(), `${route.name}: the address stays`).toBe(`${site.api.baseUrl}${path}`);
    }
    await expectNoSeriousViolations(page, 'the sign-in page');
    await signInWith(page, site.password);
    await expect(page.getByTestId(ROUTES.at(-1)?.ready ?? '')).toBeAttached(); // the route that was asked for
    // the session ends while a page is open: the next read asks for the password in a dialog over the page
    await revokeSessions(site);
    await moveTo(page, '/roadmap');
    await expect(page.getByTestId('dialog-signin')).toBeVisible();
    await expectNoSeriousViolations(page, 'the sign-in dialog over a page');
    await signInWith(page, site.password);
    await expect(page.getByTestId('dialog-signin')).toBeHidden();
    await expect(page.getByTestId('roadmap-ready')).toBeAttached();
  });

  test('S14-3 [e2e] error states on /roadmap: no such address, a failed read and no connection each show the designed state with a way back and no stack trace (a forbidden page needs roles: Release 4)', async ({ page, site }) => {
    await visit(page, site, '/roadmap', 'roadmap-ready');
    await failReads(page);
    await page.goto(`${site.api.baseUrl}/roadmap`);
    const failed = page.getByTestId('state-error-roadmap');
    await expect(failed).toContainText('Something went wrong');
    await expectNoStackTrace(page, 'the Roadmap, error');
    await expectNoSeriousViolations(page, 'the Roadmap in its error state');
    await page.unroute('**/api/v1/**');
    await failed.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByTestId('roadmap-ready')).toBeAttached();

    await page.context().setOffline(true);
    await expect(page.getByTestId('shell-banner-offline')).toHaveText("You're offline or the server isn't reachable.");
    await moveTo(page, '/goals');
    await moveTo(page, '/roadmap?zoom=week'); // a read the page has not made yet: it waits for the connection
    await expect(page.getByTestId('shell-banner-offline')).toBeVisible();
    await expect(page.locator('[data-testid="roadmap-ready"], [data-testid="state-loading-roadmap"], [data-testid="state-error-roadmap"]').first()).toBeAttached();
    await expectNoStackTrace(page, 'the Roadmap, no connection');
    await expectNoSeriousViolations(page, 'the Roadmap with no connection');
    await page.context().setOffline(false); // the way back: the banner goes and the chart is read
    await expect(page.getByTestId('shell-banner-offline')).toHaveCount(0);
    if (await page.getByTestId('state-error-roadmap').count() > 0) await page.getByTestId('state-error-roadmap').getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByTestId('roadmap-ready')).toBeAttached();

    await page.goto(`${site.api.baseUrl}/roadmap/no-such-part`);
    await expect(page.locator('[data-testid^="state-restricted-"]')).toBeVisible();
    await expectNoStackTrace(page, 'no such address');
    await page.getByRole('link', { name: 'Go to the start page' }).click();
    await expect(page.getByTestId('projects-ready')).toBeAttached();
  });

  test('S14-4 [e2e] session: the session is revoked while a task name is half typed; the save asks for the password in a dialog over the form, and after signing in the typed text is still in the field and is saved (simple access mode has no idle limit: a revoked session stands for it)', async ({ page, request, entrySite, bearer }) => {
    await write(request, entrySite, bearer, 'post', '/projects', { key: 'he-session', title: 'Session Work', lifecycle: 'active', startDate: '2027-01-04', sizeDays: 5 });
    await visit(page, entrySite, '/projects/he-session', 'project-ready');
    await page.getByRole('button', { name: 'Add task' }).click();
    const name = page.getByTestId('project-taskform-name');
    await name.fill('Half typed na');
    await revokeSessions(entrySite);
    await name.pressSequentially('me');
    await page.getByTestId('project-taskform-days').fill('2');
    await page.getByTestId('project-taskform-save').click();
    const dialog = page.getByTestId('dialog-signin');
    await expect(dialog).toBeVisible();
    await expect(name).toHaveValue('Half typed name');
    expect(await read<unknown[]>(request, entrySite, bearer, '/projects/he-session/tasks')).toEqual([]);
    await signInWith(page, entrySite.password);
    await expect(dialog).toBeHidden();
    await expect(name).toHaveValue('Half typed name');
    await expect(page.getByTestId('project-taskform-days')).toHaveValue('2');
    await page.getByTestId('project-taskform-save').click();
    await expect(page.getByTestId('toast-task')).toContainText('Task "Half typed name" added.');
    expect((await read<{ name: string; effortDays: number }[]>(request, entrySite, bearer, '/projects/he-session/tasks')).map((one) => [one.name, one.effortDays])).toEqual([['Half typed name', 2]]);
  });

  test('S14-5 [e2e] conflict storm: two windows change one project\'s start date in turn for 20 rounds; every save that the other window overtook is said in place, beside the field, with what was typed still in it; Keep mine saves it; no write is lost and the version is the number of saves that went through, plus one', async ({ page, browser, request, entrySite, bearer }) => {
    await write(request, entrySite, bearer, 'post', '/projects', { key: 'he-storm', title: 'Storm Work', lifecycle: 'active', startDate: '2027-01-04', sizeDays: 5 });
    const other = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', locale: 'en-US', timezoneId: 'America/New_York' })).newPage();
    const windows = [page, other];
    const counts = { saved: 0, refused: 0, shown: 0 };
    for (const one of windows) {
      await visit(one, entrySite, '/projects/he-storm', 'project-ready');
      one.on('response', (response) => {
        if (response.request().method() !== 'PATCH' || !/\/api\/v1\/projects\//.test(response.url())) return;
        if (response.status() === 200) counts.saved += 1;
        else if (response.status() === 409 || response.status() === 412) counts.refused += 1;
      });
    }
    const stored = () => read<{ startDate: string; version: number }>(request, entrySite, bearer, '/projects/he-storm');
    // 40 working days from Mon 2027-02-01, one for each save
    const days: string[] = [];
    for (let month = 2; days.length < 40; month += 1) for (let day = 1; day <= 26 && days.length < 40; day += 1) days.push(`2027-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`);
    let turn = 0;
    for (let round = 0; round < 20; round += 1) {
      for (const one of windows) {
        const day = days[turn] as string;
        turn += 1;
        const before = { ...counts };
        if (await one.getByTestId('project-edit-startdate-input').count() === 0) await one.getByTestId('project-edit-startdate').click();
        const input = one.getByTestId('project-edit-startdate-input');
        await input.fill(day);
        await input.press('Enter');
        await expect.poll(() => counts.saved + counts.refused, { message: `round ${round + 1}: the server answered` }).toBe(before.saved + before.refused + 1);
        if (counts.refused > before.refused) {
          // overtaken: said in place, the typed day is still there, and Keep mine saves it for the project as it is now
          const mine = one.getByTestId('project-edit-startdate-keep');
          await expect(mine, `round ${round + 1}: the conflict is said in place`).toBeVisible();
          await expect(one.getByRole('dialog')).toHaveCount(0);
          await expect(one.getByTestId('project-edit-startdate-mine'), `round ${round + 1}: what was typed is kept`).toHaveText(`Yours: ${day}.`);
          counts.shown += 1;
          await mine.click();
          await expect.poll(() => counts.saved, { message: `round ${round + 1}: Keep mine saved` }).toBe(before.saved + 1);
        }
        expect((await stored()).startDate, `round ${round + 1}: the day typed is the day stored`).toBe(day);
      }
    }
    const end = await stored();
    expect(counts.saved).toBe(40); // no write is lost
    expect(counts.shown).toBe(counts.refused); // every loser was told
    expect(counts.refused).toBeGreaterThanOrEqual(20);
    expect(end.version).toBe(counts.saved + 1);
    expect(end.startDate).toBe(days[39]);
    await expectNoSeriousViolations(page, 'the project page after the storm');
    await other.context().close();
  });

  test('S14-1 [e2e] accessibility tour: with Tab and Enter alone every entry of the rail is opened in rail order, then every Settings section; each page has a control of its own within three Tabs of arriving, and axe reports no serious violation', async ({ page, site }) => {
    await visit(page, site, '/history', 'history-ready'); // not a rail entry: the first of them is then a move like the others
    const active = (): Promise<{ id: string; inMain: boolean; control: boolean }> => page.evaluate(`(() => {
      const el = document.activeElement;
      const inMain = !!(el && el.closest('#main') && el !== document.getElementById('main'));
      return { id: (el && el.getAttribute('data-testid')) || '', inMain, control: inMain && !!el.matches('a[href], button, input, select, textarea, summary, [tabindex="0"]') };
    })()`);
    /** Tab, or Shift+Tab, until the control has the keyboard. The rail stands before the page, so it is reached backwards from the heading. */
    const tabTo = async (testId: string, key: 'Tab' | 'Shift+Tab'): Promise<void> => {
      for (let presses = 0; presses < 120; presses += 1) {
        if ((await active()).id === testId) return;
        await page.keyboard.press(key);
      }
      throw new Error(`the keyboard did not reach ${testId}`);
    };
    const arrive = async (what: string): Promise<void> => {
      await expect.poll(async () => (await active()).inMain, { message: `${what}: the keyboard is put on the heading of the page` }).toBe(true); // UI-051
      let reached = (await active()).control;
      for (let presses = 0; presses < 3 && !reached; presses += 1) { await page.keyboard.press('Tab'); reached = (await active()).control; }
      expect(reached, `${what}: a control of the page within three Tabs`).toBe(true);
      await expectNoSeriousViolations(page, `${what}, on the tour`);
    };
    /** The marker that says the page of a rail entry has read its data (routes.ts): Settings opens its first section. */
    const readyOf = (href: string): string => {
      const route = ROUTES.find((one) => one.path === href || (typeof one.path === 'string' && one.path.startsWith(`${href}/`)));
      if (!route) throw new Error(`no route of the sweep for the rail entry ${href}`);
      return route.ready;
    };
    const rail = await page.locator('[data-testid="nav-rail"] a[data-testid^="nav-link-"]').evaluateAll((links) => links.map((link) => ({ id: link.getAttribute('data-testid') ?? '', href: link.getAttribute('href') ?? '' })));
    expect(rail.map((entry) => entry.href)).toEqual(['/', '/goals', '/projects', '/roadmap', '/what-if', '/quarters', '/people', '/team', '/dependencies', '/settings']);
    for (const entry of rail) {
      await tabTo(entry.id, 'Shift+Tab');
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(new RegExp(`${entry.href === '/' ? '/$' : entry.href}`));
      await expect(page.locator('h1')).toBeVisible();
      await expect(page.getByTestId(readyOf(entry.href)), `${entry.href}: the page has read its data`).toBeAttached(); // a page that is still reading has only its heading: the Tabs are counted on the page as read
      await arrive(entry.href);
    }
    for (const section of ['goals', 'projects', 'groups', 'events', 'trash', 'system', 'general']) {
      await tabTo(`settings-link-${section}`, (await active()).id.startsWith('settings-link-') || (await page.getByTestId(`settings-link-${section}`).evaluate((link) => { const one = link as unknown as { compareDocumentPosition: (other: unknown) => number; ownerDocument: { activeElement: unknown } }; return (one.compareDocumentPosition(one.ownerDocument.activeElement) & 2) !== 0; })) ? 'Tab' : 'Shift+Tab');
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(new RegExp(`/settings/${section}$`));
      await expect(page.getByTestId('settings-ready')).toBeAttached();
      await arrive(`/settings/${section}`);
    }
    // Esc closes what Enter opened: the shortcut map from the user menu is not needed for the tour, the quick add dialog is
    await tabTo('shell-button-add', 'Shift+Tab');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('dialog-quickadd')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('dialog-quickadd')).toHaveCount(0);
    expect((await active()).id).toBe('shell-button-add');
  });
});

// OWN-D115 (2026-12-26): the status is changed on the project page. The "Project status" dialog of OWN-D84 has a button for each status the rules allow;
// it opens the confirmation of the Projects screen (OWN-D112), and a closed project's closure is edited from it too. The plan is built through the API on a
// database of its own; the page does every write under test. Today of the site is Friday 2026-12-04. Synthetic names only.
import type { Page } from '@playwright/test';
import { asRole, discardEdit, entryTest, expect, expectNoSeriousViolations, problem, read, visit, write, writesOf } from '../support/entry.ts';

const test = entryTest('sw');
test.describe.configure({ mode: 'serial' });

interface Doc { id: string; version: number; lifecycle: string; closure: { date: string; outcome: string } | null }
const KEY = 'page-status';
const OTHER = 'page-conflict';
const pill = (page: Page) => page.getByTestId('project-header-lifecycle-pill');
const explain = (page: Page) => page.getByTestId('dialog-project-status');
const choice = (page: Page, status: string) => page.getByTestId(`project-status-choose-${status}`);
const change = (page: Page) => page.getByTestId('dialog-project-statuschange');
const form = (page: Page, part: string) => page.getByTestId(`project-statusform-${part}`);
const closure = (page: Page, part: string) => page.getByTestId(`project-closureform-${part}`);
const end = (page: Page) => page.getByTestId('project-header-end').locator('dd > span').first();
const choose = async (page: Page, status: string) => { await pill(page).click(); await choice(page, status).click(); await expect(change(page)).toBeVisible(); await expect(explain(page)).toBeHidden(); };

test.beforeAll(async ({ request, entrySite, bearer }) => {
  const add = <T = { id: string }>(path: string, data: Record<string, unknown>) => write<T>(request, entrySite, bearer, 'post', path, data);
  const person = await add('/people', { name: 'Avery Able', kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }] });
  for (const [key, title] of [[KEY, 'Page Status'], [OTHER, 'Page Conflict']] as const) {
    await add('/projects', { key, title, startDate: '2026-11-02', lifecycle: 'active' });
    await add(`/projects/${key}/tasks`, { name: 'Build the feed', effortDays: 20 });
    await add(`/projects/${key}/assignments`, { personId: person.id, allocationPercent: 50 });
  }
});

test.describe('The status is changed on the project page (OWN-D115)', () => {
  test('OWN-D115 [e2e] Pause by pointer: the confirmation says what it does before anything is sent; one PATCH with If-Match; the pill shows it without a reload; Cancel sends nothing', async ({ page, entrySite, request, bearer }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    await choose(page, 'paused');
    await expect(change(page).getByRole('heading', { name: 'Pause project' })).toBeVisible();
    await expect(form(page, 'change')).toHaveText('Page Status: Active → Paused');
    await expect(form(page, 'effect')).toContainText('End date: stays');
    await expect(form(page, 'effect')).toContainText('Total load changes for 1 person: Avery Able');
    await form(page, 'cancel').click();
    await expect(change(page)).toBeHidden();
    await expect(pill(page)).toBeFocused();
    expect(sent).toEqual([]);

    await page.evaluate('window.notReloaded = true');
    await choose(page, 'paused');
    await form(page, 'save').click();
    await expect(page.getByTestId('toast-project-status')).toContainText('Page Status is now Paused.');
    await expect(pill(page)).toHaveText('Paused');
    await expect(pill(page)).toBeFocused();
    expect(await page.evaluate('window.notReloaded')).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: 'PATCH', body: { lifecycle: 'paused' } });
    expect(sent[0]?.path).toMatch(/^\/projects\/[^/]+$/);
    expect(sent[0]?.ifMatch).toMatch(/^"\d+"$/);
    expect((await read<Doc>(request, entrySite, bearer, `/projects/${KEY}`)).lifecycle).toBe('paused');
  });

  test('OWN-D115 [e2e] by keyboard alone: from the pill to the choice, the confirmation and the save; Esc closes one dialog at a time and gives the pill the keyboard back', async ({ page, entrySite }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await pill(page).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('project-status-close')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(choice(page, 'active')).toBeFocused(); // the first status allowed from Paused
    await page.keyboard.press('Enter');
    await expect(change(page).getByRole('heading', { name: 'Resume project' })).toBeVisible();
    expect(await change(page).evaluate((node) => (node as unknown as { matches(selector: string): boolean }).matches(':focus-within'))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(change(page)).toBeHidden();
    await expect(explain(page)).toBeHidden();
    await expect(pill(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await expect(form(page, 'effect')).toContainText('End date');
    for (let step = 0; step < 5 && !(await form(page, 'save').evaluate((node) => (node as unknown as { matches(selector: string): boolean }).matches(':focus'))); step += 1) await page.keyboard.press('Tab');
    await expect(form(page, 'save')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(pill(page)).toHaveText('Active');
    await expect(pill(page)).toBeFocused();
  });

  test('OWN-D115 [e2e] Complete asks for the closure date and an outcome and shows the new End date after the save; the closure is edited, and a reopen removes it', async ({ page, entrySite, request, bearer }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    const before = await end(page).innerText();
    await choose(page, 'complete');
    await expect(form(page, 'effect')).toContainText(`End date: ${before} → 12/4/26.`);
    await expect(form(page, 'effect')).toContainText('Still open: 1 task not done ("Build the feed").');
    await form(page, 'date').fill('10/1/26');
    await form(page, 'save').click();
    await expect(form(page, 'error-date')).toContainText('The project starts on 11/2/26');
    expect(sent).toEqual([]);
    await form(page, 'date').fill('12/3/26');
    await form(page, 'outcome').fill('Shipped.');
    await form(page, 'save').click();
    await expect(pill(page)).toHaveText('Complete');
    await expect(end(page)).toHaveText('12/3/26');

    await pill(page).click();
    await expect(explain(page).getByRole('button')).toHaveText(['Close', 'Reopen as proposed…', 'Reopen project…', 'Reopen as paused…', 'Edit closure…']);
    await page.getByTestId('project-status-closure').click();
    await expect(explain(page)).toBeHidden();
    await expect(closure(page, 'outcome')).toHaveValue('Shipped.');
    await closure(page, 'date').fill('12/2/26');
    await closure(page, 'save').click();
    await expect(page.getByTestId('toast-project-closure')).toContainText('Closure of Page Status saved.');
    await expect(end(page)).toHaveText('12/2/26');
    await expect(pill(page)).toBeFocused();

    await choose(page, 'active');
    await expect(form(page, 'effect')).toContainText('The closure date it has now (12/2/26) and its outcome note would be removed.');
    await form(page, 'save').click();
    await expect(pill(page)).toHaveText('Active');
    await expect(end(page)).toHaveText(before);
    expect(sent.map((one) => one.body)).toEqual([{ lifecycle: 'complete', closure: { date: '2026-12-03', outcome: 'Shipped.' } }, { closure: { date: '2026-12-02' } }, { lifecycle: 'active' }]);
    expect(sent.every((one) => one.method === 'PATCH' && /^"\d+"$/.test(one.ifMatch ?? ''))).toBe(true);
    expect((await read<Doc>(request, entrySite, bearer, `/projects/${KEY}`)).closure).toBeNull();
  });

  test('OWN-D115 [e2e] a status saved over a newer version is refused: what was entered is kept, and a second save goes through on the latest version', async ({ page, entrySite, request, bearer }) => {
    await visit(page, entrySite, `/projects/${OTHER}`, 'project-ready');
    await choose(page, 'deferred');
    await form(page, 'outcome').fill('No budget this year.');
    const now = await read<Doc>(request, entrySite, bearer, `/projects/${OTHER}`);
    await write(request, entrySite, bearer, 'patch', `/projects/${OTHER}`, { summary: 'Changed elsewhere.', reason: 'Synthetic.' }, now.version);
    await form(page, 'save').click();
    await expect(form(page, 'error')).toContainText('What you entered is kept.');
    await expect(form(page, 'outcome')).toHaveValue('No budget this year.');
    expect((await read<Doc>(request, entrySite, bearer, `/projects/${OTHER}`)).lifecycle).toBe('active');
    await form(page, 'save').click();
    await expect(pill(page)).toHaveText('Deferred');
    expect((await read<Doc>(request, entrySite, bearer, `/projects/${OTHER}`)).closure?.outcome).toBe('No budget this year.');
  });

  test('OWN-D115 [e2e] a change the server refuses leaves the dialog open and the status as it was; a changed form asks before it closes', async ({ page, entrySite }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await page.route('**/api/v1/projects/*', async (route) => {
      if (route.request().method() === 'PATCH') await route.fulfill({ ...problem(409, 'lifecycle_transition_invalid') });
      else await route.fallback();
    });
    await choose(page, 'cancelled');
    await form(page, 'outcome').fill('Not needed.');
    await form(page, 'save').click();
    await expect(form(page, 'error')).toContainText('Nothing was saved.');
    await expect(form(page, 'outcome')).toHaveValue('Not needed.');
    await page.keyboard.press('Escape');
    await discardEdit(page);
    await expect(change(page)).toBeHidden();
    await expect(pill(page)).toBeFocused();
    await expect(pill(page)).toHaveText('Active');
  });

  test('OWN-D115 [e2e] a planner may change it; a contributor and a viewer get no control', async ({ page, entrySite }) => {
    await asRole(page, 'planner');
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await pill(page).click();
    await expect(choice(page, 'paused')).toBeVisible();
    for (const role of ['contributor', 'viewer']) {
      await page.unroute('**/api/v1/auth/session');
      await asRole(page, role);
      await page.goto(`${entrySite.api.baseUrl}/projects/${KEY}`);
      await expect(page.getByTestId('project-ready')).toBeAttached();
      await expect(pill(page), role).toHaveText('Active');
      await expect(page.getByTestId('project-header-lifecycle').getByRole('button'), role).toHaveCount(0);
      await pill(page).click();
      await expect(explain(page), role).toBeHidden();
    }
  });

  for (const width of [1440, 900, 390]) {
    test(`OWN-D115 [e2e] axe and no sideways scroll at ${width} px: the statuses, the confirmation with the closure date, the closure`, async ({ page, entrySite }, info) => {
      await page.setViewportSize({ width, height: 900 });
      const check = async (name: string, testId: string) => {
        for (const box of [page.locator('html'), page.getByTestId(testId)]) expect(await box.evaluate((node) => node.scrollWidth - node.clientWidth), name).toBeLessThanOrEqual(0);
        await info.attach(`${name}-${width}`, { body: await page.screenshot({ path: info.outputPath(`${name}-${width}.png`) }), contentType: 'image/png' });
        await expectNoSeriousViolations(page, `${name} at ${width} px`);
      };
      await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
      await pill(page).click();
      await expect(explain(page).getByText('Working out what this would do…')).toHaveCount(0);
      await choice(page, 'paused').scrollIntoViewIfNeeded();
      await check('statuses', 'dialog-project-status');
      await choice(page, 'complete').click();
      await expect(form(page, 'effect').getByRole('listitem').first()).toBeVisible();
      await check('confirmation', 'dialog-project-statuschange');
      await page.keyboard.press('Escape');
      await visit(page, entrySite, `/projects/${OTHER}`, 'project-ready'); // deferred above
      await pill(page).click();
      await page.getByTestId('project-status-closure').click();
      await expect(closure(page, 'outcome')).toBeVisible();
      await check('closure', 'dialog-project-closure');
    });
  }
});

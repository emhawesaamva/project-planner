// OWN-D141 (R3-COMFORT, UI-465, journey J3): the drawer of a Load cell and the allocation changed in it. The plan is built through the API on a database
// of its own; the page does every write under test. Today of the site is Friday 2026-12-04. Ada holds two long projects, 70% and 60%, so her months
// from January read 130%, over the 110% of OWN-D74. Synthetic names only.
import type { APIRequestContext, Page } from '@playwright/test';
import { asRole, discardEdit, entryTest, expect, expectNoSeriousViolations, problem, read, visit, write, writesOf } from '../support/entry.ts';
import type { Site } from '../support/entry.ts';

const test = entryTest('ld');
test.describe.configure({ mode: 'serial' });

interface Assigned { id: string; version: number; personId: string; allocationPercent: number | null }
interface Load { months: { ym: string }[]; rows: { personId: string; allocated: number[]; over: boolean[] }[] }
const YM = '2027-01';
let ada = '';
let ben = '';
let short = ''; // Ada's assignment on the shorter project
let long = '';

const cell = (page: Page, person: string, ym = YM) => page.getByTestId(`load-cell-${person}-${ym}`);
const drawer = (page: Page) => page.getByTestId('load-popover');
const field = (page: Page, id: string) => page.getByTestId(`load-allocation-${id}`);
const input = (page: Page, id: string) => page.getByTestId(`load-allocation-${id}-input`);
const preview = (page: Page, id: string) => page.getByTestId(`load-allocation-${id}-preview`);
async function keepEditing(page: Page): Promise<void> {
  await expect(page.getByTestId('dialog-unsaved')).toBeVisible();
  await page.getByTestId('dialog-unsaved-keep').click();
  await expect(page.getByTestId('dialog-unsaved')).toBeHidden();
}
async function stored(request: APIRequestContext, site: Site, bearer: string, key: string, id: string): Promise<Assigned> {
  const found = (await read<Assigned[]>(request, site, bearer, `/projects/${key}/assignments`)).find((one) => one.id === id);
  if (!found) throw new Error('no assignment');
  return found;
}
async function put(request: APIRequestContext, site: Site, bearer: string, key: string, id: string, allocationPercent: number): Promise<void> {
  const now = await stored(request, site, bearer, key, id);
  if (now.allocationPercent !== allocationPercent) await write(request, site, bearer, 'patch', `/assignments/${id}`, { allocationPercent }, now.version);
}

test.beforeAll(async ({ request, entrySite, bearer }) => {
  const person = async (name: string) => (await write(request, entrySite, bearer, 'post', '/people', { name, kind: 'team', capacity: [{ from: null, percent: 100 }] })).id;
  ada = await person('Ada Alder');
  ben = await person('Ben Birch');
  await write(request, entrySite, bearer, 'post', '/projects', { key: 'long-work', title: 'Long Work', startDate: '2026-12-07', sizeDays: 200, lifecycle: 'active' });
  await write(request, entrySite, bearer, 'post', '/projects', { key: 'short-work', title: 'Short Work', startDate: '2026-12-07', sizeDays: 100, lifecycle: 'active' });
  const assign = async (key: string, personId: string, allocationPercent: number) => (await write(request, entrySite, bearer, 'post', `/projects/${key}/assignments`, { personId, allocationPercent })).id;
  long = await assign('long-work', ada, 70);
  short = await assign('short-work', ada, 60);
  await assign('short-work', ben, 20);
});
test.beforeEach(async ({ request, entrySite, bearer }) => {
  await put(request, entrySite, bearer, 'short-work', short, 60);
  await put(request, entrySite, bearer, 'long-work', long, 70);
});

test.describe('Load cell drawer (OWN-D141)', () => {
  test('OWN-D141-AC-04 [e2e] journey J3: Ada\'s January is 130% and over; 25 for 60 in the drawer shows the server\'s End date and load first, Save is one change set, she is no longer over 110% and the health check passes, a capacity tried and dropped changes nothing, and Undo restores 130%', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, '/workload', 'load-ready');
    const sent = writesOf(page);
    await expect(cell(page, ada)).toHaveText('130%');
    await expect(cell(page, ada)).toHaveAccessibleName(/over-allocated$/);
    await expect(page.getByTestId(`load-over-${YM}`)).toHaveAttribute('data-count', '1');
    const check = async () => (await read<{ checks: { id: string; status: string; label: string }[] }>(request, entrySite, bearer, '/plan/health')).checks.find((one) => one.id === 'load');
    expect(await check()).toMatchObject({ label: 'Allocation within 110%', status: 'fail' });
    await cell(page, ada).click();
    await expect(page.getByRole('dialog', { name: 'Ada Alder · Jan 27' })).toBeVisible();
    await expect(page.getByTestId('load-popover-item-long-work')).toContainText('Long Work — 70% allocated · 19 of 19 working days');
    await expect(page.getByTestId('load-popover-share-short-work')).toHaveText('60% of their available working days in Jan 27');
    await expect(page.getByTestId('load-popover-whole')).toHaveText('An allocation counts for the whole project. A change here applies to every month of the project, not only to Jan 27.');

    const answer = page.waitForResponse((response) => response.url().endsWith('/changes/preview') && response.ok());
    await field(page, short).click();
    await expect(input(page, short)).toBeFocused();
    await expect(input(page, short)).toHaveValue('60%');
    await input(page, short).fill('25');
    const impact = ((await (await answer).json()) as { data: { impact: { finishChanges: { projectKey: string }[]; load: { changedCells: { personId: string; ym: string; after: number }[] } } } }).data.impact;
    expect(impact.finishChanges.map((change) => change.projectKey)).toEqual(['short-work']);
    await expect(preview(page, short)).toContainText('Ada Alder Jan 27 130% → 95%');
    await expect(preview(page, short)).toContainText('Ada Alder is no longer over-allocated.');
    await expect(preview(page, short)).toContainText('The load of 1 other person changes too.');
    await expect(preview(page, short)).toContainText(/short-work End date \S+ → \S+\.$/);
    await expect(cell(page, ada)).toHaveText('95%');
    await expect(cell(page, ada)).toHaveAttribute('data-preview', 'true');
    await expect(page.getByTestId('load-popover-after')).toHaveText('→ 95% after the change');
    expect(sent).toEqual([]);

    const before = await stored(request, entrySite, bearer, 'short-work', short);
    await page.keyboard.press('Enter');
    await expect(page.getByText('Allocation of Ada Alder on Short Work changed to 25%.')).toBeVisible();
    await expect(field(page, short)).toHaveText('25%');
    await expect(field(page, short)).toBeFocused();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: 'PATCH', path: `/assignments/${short}`, ifMatch: `"${before.version}"`, body: { allocationPercent: 25 } });
    await expect(cell(page, ada)).toHaveText('95%');
    await expect(page.locator('[data-preview="true"]')).toHaveCount(0);
    await expect(page.getByTestId(`load-over-${YM}`)).toHaveAttribute('data-count', '0');
    // what was previewed is what the plan says now
    const load = await read<Load>(request, entrySite, bearer, '/plan/load');
    for (const change of impact.load.changedCells) {
      expect(load.rows.find((row) => row.personId === change.personId)?.allocated[load.months.findIndex((month) => month.ym === change.ym)], change.ym).toBeCloseTo(change.after, 9);
    }
    expect((await check())?.status).toBe('pass');

    // a capacity of Ben is tried with the drawer open and dropped: nothing of it stays
    await page.getByTestId(`load-button-capacity-${ben}`).click();
    await page.getByTestId('person-capacityform-percent-0').fill('50');
    await expect(page.getByTestId('person-capacityform-preview')).toContainText('short-work End date');
    await expect(page.locator('[data-preview="true"]')).not.toHaveCount(0);
    await page.keyboard.press('Escape');
    await discardEdit(page);
    await expect(page.locator('[data-preview="true"]')).toHaveCount(0);
    expect(sent).toHaveLength(1);

    await page.getByTestId('toast-button-undo').click();
    await expect(cell(page, ada)).toHaveText('130%');
    await expect(drawer(page).getByTestId(`load-allocation-${short}`)).toHaveText('60%');
    await expect(page.getByTestId(`load-over-${YM}`)).toHaveAttribute('data-count', '1');
  });

  test('OWN-D141-AC-05 [e2e] by keyboard: Enter opens the drawer and the field, Esc drops an unchanged field and then closes the drawer; with a changed one Close, Esc on the heading, another cell and another month ask first', async ({ page, entrySite }) => {
    await visit(page, entrySite, '/workload', 'load-ready');
    const sent = writesOf(page);
    await cell(page, ada).focus();
    await page.keyboard.press('Enter');
    await expect(drawer(page).getByRole('heading')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(drawer(page).getByRole('link', { name: 'Long Work' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(field(page, long)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(input(page, long)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(field(page, long)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(drawer(page)).toHaveCount(0);
    await expect(cell(page, ada)).toBeFocused();

    await page.keyboard.press('Enter');
    await field(page, short).click();
    await input(page, short).fill('30');
    await page.getByTestId('load-popover-close').click();
    await keepEditing(page);
    await expect(input(page, short)).toBeFocused();
    await expect(input(page, short)).toHaveValue('30');
    await cell(page, ada, '2026-12').click(); // another cell: asked, and Keep editing stays in this one
    await keepEditing(page);
    await expect(drawer(page)).toHaveAttribute('data-month', YM);
    await page.getByTestId('load-button-later').click();
    await keepEditing(page);
    await expect(page).not.toHaveURL(/from=/);
    await drawer(page).getByRole('heading').focus();
    await page.keyboard.press('Escape');
    await discardEdit(page);
    await expect(drawer(page)).toHaveCount(0);
    await expect(cell(page, ada)).toBeFocused();
    await expect(cell(page, ada)).toHaveText('130%');
    expect(sent).toEqual([]);

    // with a changed field, Discard goes on to the cell that was pressed
    await cell(page, ada).click();
    await field(page, short).click();
    await input(page, short).fill('30');
    await cell(page, ben).click();
    await discardEdit(page);
    await expect(drawer(page)).toHaveAttribute('data-person', ben);
    await expect(input(page, short)).toHaveCount(0);
    await expect(page.locator('[data-preview="true"]')).toHaveCount(0);
  });

  test('OWN-D141-AC-06 [e2e] a wrong value is refused at the field and never sent; a refusal of the server is said there and the drawer stays; a change made meanwhile shows both values', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, '/workload', 'load-ready');
    const sent = writesOf(page);
    await cell(page, ada).click();
    await field(page, short).click();
    await input(page, short).fill('140');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId(`load-allocation-${short}-error`)).toBeVisible();
    await expect(input(page, short)).toHaveAttribute('aria-invalid', 'true');
    expect(sent).toEqual([]);

    // the answer is held back: Close, another cell, Esc on a cell, other months and Capacity… wait for it, so its refusal is not lost
    let release = () => undefined as void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route(`**/api/v1/assignments/${short}`, async (route) => { await held; await route.fulfill(problem(500, 'internal_error')); });
    await input(page, short).fill('50');
    await page.keyboard.press('Enter');
    await expect.poll(() => sent.length).toBe(1);
    await page.getByTestId('load-popover-close').click();
    await cell(page, ben).click();
    await page.keyboard.press('Escape');
    await page.getByTestId('load-button-later').click();
    await page.getByTestId(`load-button-capacity-${ben}`).click();
    await expect(page.getByTestId('dialog-capacity')).toBeHidden();
    await expect(page).not.toHaveURL(/from=/);
    await expect(drawer(page)).toHaveAttribute('data-person', ada);
    await expect(drawer(page)).toHaveAttribute('data-month', YM);
    release();
    await expect(page.getByTestId(`load-allocation-${short}-error`)).toBeVisible();
    await expect(input(page, short)).toHaveValue('50');
    await page.unroute(`**/api/v1/assignments/${short}`);

    await put(request, entrySite, bearer, 'short-work', short, 40);
    await input(page, short).press('Enter');
    await expect(drawer(page)).toContainText('Someone changed this');
    await expect(drawer(page)).toContainText('40%');
    await page.getByRole('button', { name: /^Keep mine/ }).click();
    await expect(field(page, short)).toHaveText('50%');
    expect((await stored(request, entrySite, bearer, 'short-work', short)).allocationPercent).toBe(50);
  });

  test('OWN-D150-AC-22 [e2e] a filter takes the person out of the table while the save is under way: the refusal that comes then is said in a toast that stays, and nothing is saved', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, '/workload', 'load-ready');
    const sent = writesOf(page);
    await cell(page, ada).click();
    await field(page, short).click();
    let release = () => undefined as void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route(`**/api/v1/assignments/${short}`, async (route) => { await held; await route.fulfill(problem(500, 'internal_error')); });
    await input(page, short).fill('50');
    await page.keyboard.press('Enter');
    await expect.poll(() => sent.length).toBe(1);
    // the filter is the page's own: Ben alone, so Ada's row and her drawer go
    await page.getByTestId('filter-button-person').click();
    await page.getByTestId(`filter-option-person-${ben}`).click();
    await expect(cell(page, ada)).toHaveCount(0);
    await expect(drawer(page)).toHaveCount(0);
    release();
    const toast = page.getByTestId('toast-load-refused');
    await expect(toast).toHaveText(/^The allocation of Ada Alder on Short Work was not saved: /);
    await expect(toast).toHaveAttribute('role', 'alert');
    await page.unroute(`**/api/v1/assignments/${short}`);
    expect((await stored(request, entrySite, bearer, 'short-work', short)).allocationPercent).toBe(60);
    await expectNoSeriousViolations(page, 'Load with the toast of a refused allocation');
  });

  test('OWN-D141-AC-07 [e2e] a project that ends before the month after the save leaves the drawer and the keyboard goes to its heading; with other months or a filter on screen the preview says what it covers', async ({ page, request, entrySite, bearer }) => {
    // at 25% Short Work runs far into 2027; at 100% it ends months earlier
    await put(request, entrySite, bearer, 'short-work', short, 25);
    await visit(page, entrySite, '/workload', 'load-ready');
    const late = '2027-08';
    await cell(page, ada, late).click();
    await expect(page.getByTestId('load-popover-item-short-work')).toBeVisible();
    await field(page, short).click();
    await input(page, short).fill('100');
    await expect(preview(page, short)).toContainText('End date');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('load-popover-item-short-work')).toHaveCount(0);
    await expect(drawer(page).getByRole('heading').first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(cell(page, ada, late)).toBeFocused();

    await visit(page, entrySite, '/workload?from=2026-10&to=2027-09', 'load-ready');
    await cell(page, ada).click();
    await field(page, long).click();
    await input(page, long).fill('60');
    await expect(preview(page, long)).toContainText(/The load preview covers Dec 26 to \w{3} \d\d only\./); // from this month to the last with load (owner 2026-12-30)
    await visit(page, entrySite, '/workload?q=long', 'load-ready');
    await cell(page, ada).click();
    await field(page, long).click();
    await input(page, long).fill('60');
    await expect(preview(page, long)).toContainText('The table is filtered by project, so it does not show the new figures.');
    await expect(page.locator('[data-preview="true"]')).toHaveCount(0);
  });

  test('OWN-D141-AC-08 [e2e] a contributor and a viewer read the drawer and see no control in it; the drawer with an open field passes axe and stays inside the window at 1440, 900 and 390 px', async ({ page, entrySite }) => {
    for (const width of [1440, 900, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await visit(page, entrySite, '/workload', 'load-ready');
      await cell(page, ada).click();
      await field(page, short).click();
      await input(page, short).fill('25');
      await expect(preview(page, short)).toContainText('95%');
      await expectNoSeriousViolations(page, `the drawer at ${width} px`);
      const box = await drawer(page).boundingBox();
      expect((box?.x ?? -1) >= 0 && (box?.x ?? 0) + (box?.width ?? 0) <= width, `the drawer at ${width} px`).toBe(true);
      expect(await drawer(page).evaluate((node) => node.scrollWidth <= node.clientWidth), `the content at ${width} px`).toBe(true);
      await page.keyboard.press('Escape');
      await discardEdit(page);
    }
    for (const role of ['contributor', 'viewer']) {
      await asRole(page, role);
      await visit(page, entrySite, '/workload', 'load-ready');
      await cell(page, ada).click();
      await expect(page.getByTestId('load-popover-item-short-work')).toContainText('60% allocated');
      await expect(drawer(page).getByRole('button')).toHaveText(['Close']);
      await expect(page.getByTestId('load-popover-whole')).toHaveCount(0);
    }
  });
});

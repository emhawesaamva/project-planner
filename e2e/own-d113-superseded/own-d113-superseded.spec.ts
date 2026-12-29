// OWN-D113 (app problem P9): the status of a dependency is set on the project page from the same menu a milestone and a task have: Superseded, reopening, and
// Resolved, which still asks for its date. The plan is built through the API on a database of its own; the page does the writes under test. Today of the site is
// Friday 2026-12-04. Synthetic names only.
import type { APIRequestContext, Page } from '@playwright/test';
import { entryTest, expect, read, write, visit, writesOf, asRole, expectNoSeriousViolations } from '../support/entry.ts';
import type { Site } from '../support/entry.ts';

const test = entryTest('su');
test.describe.configure({ mode: 'serial' });

const KEY = 'dep-status';
interface Row { id: string; version: number; title: string; status: string; resolvedOn: string | null; needBy: string | null }
interface Tracker { counts: { open: number; overdue: number }; groups: { rows: { dependencyId: string }[] }[] }
const section = (page: Page) => page.getByTestId('project-section-dependencies');
const pillOf = (page: Page, id: string) => page.getByTestId(`project-dependency-status-${id}`);
const menuOf = (page: Page, title: string) => page.getByRole('menu', { name: `Status of dependency ${title}` });
const resolveDialog = (page: Page) => page.getByRole('dialog', { name: 'Resolve dependency' });
const rowOf = async (request: APIRequestContext, site: Site, bearer: string, id: string) => (await read<Row[]>(request, site, bearer, `/projects/${KEY}/dependencies`)).find((row) => row.id === id);
const tracker = async (request: APIRequestContext, site: Site, bearer: string) => {
  const data = await read<Tracker>(request, site, bearer, '/plan/dependency-tracker');
  return { open: data.counts.open, overdue: data.counts.overdue, ids: data.groups.flatMap((group) => group.rows.map((row) => row.dependencyId)) };
};
const ids = { vendor: '', budget: '' };

test.describe('The status of a dependency (P9)', () => {
  test('OWN-D113 [e2e] by keyboard: Superseded is one write with If-Match, the row reads Superseded and leaves the tracker and its counts; reopened, it is back', async ({ page, request, entrySite, bearer }) => {
    await write(request, entrySite, bearer, 'post', '/projects', { key: KEY, title: 'Dependency Status', startDate: '2026-12-07', sizeDays: 5, lifecycle: 'active' });
    ids.vendor = (await write<Row>(request, entrySite, bearer, 'post', `/projects/${KEY}/dependencies`, { type: 'vendor', title: 'Vendor quote', needBy: '2026-12-01' })).id;
    ids.budget = (await write<Row>(request, entrySite, bearer, 'post', `/projects/${KEY}/dependencies`, { type: 'decision', title: 'Budget approved', needBy: '2026-12-18' })).id;
    expect(await tracker(request, entrySite, bearer)).toEqual({ open: 2, overdue: 1, ids: [ids.vendor, ids.budget] });

    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    const pill = pillOf(page, ids.vendor);
    await expect(pill).toHaveText('Open');
    await pill.focus();
    await page.keyboard.press('Enter');
    await expect(menuOf(page, 'Vendor quote')).toBeVisible();
    await expect(page.getByRole('menuitemradio')).toHaveText(['Open', 'Resolved', 'Conflict to resolve', 'Superseded']);
    await expect(page.getByRole('menuitemradio', { name: 'Open' })).toBeFocused();
    await expect(page.getByRole('menuitemradio', { name: 'Open' })).toHaveAttribute('aria-checked', 'true');
    // Esc closes it and sends nothing
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(pill).toBeFocused();
    expect(sent).toEqual([]);
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowUp'); // round to the last one
    await expect(page.getByRole('menuitemradio', { name: 'Superseded' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(pill).toHaveText('Superseded');
    await expect(pill).toBeFocused();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: 'PATCH', path: `/dependencies/${ids.vendor}`, body: { status: 'superseded' } });
    expect(sent[0]?.ifMatch).toMatch(/^"\d+"$/);
    await expect(page.getByRole('button', { name: 'Resolve dependency Vendor quote' })).toHaveCount(0);
    expect(await rowOf(request, entrySite, bearer, ids.vendor)).toMatchObject({ status: 'superseded', resolvedOn: null, needBy: '2026-12-01' }); // no field is cleared
    expect(await tracker(request, entrySite, bearer)).toEqual({ open: 1, overdue: 0, ids: [ids.budget] });
    await visit(page, entrySite, '/dependencies', 'deps-ready');
    await expect(page.getByTestId('deps-kpi-value-open')).toHaveText('1');
    await expect(page.getByTestId('deps-kpi-value-overdue')).toHaveText('0');
    await expect(page.getByTestId('deps-sections')).not.toContainText('Vendor quote');

    // reopened
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await pill.click();
    await page.getByRole('menuitemradio', { name: 'Open' }).click();
    await expect(pill).toHaveText('Open');
    expect(sent[1]).toMatchObject({ method: 'PATCH', body: { status: 'open' } });
    await expect(page.getByTestId('toast-dependency')).toHaveCount(0); // no date was lost: nothing to say
    expect(await tracker(request, entrySite, bearer)).toEqual({ open: 2, overdue: 1, ids: [ids.vendor, ids.budget] });
  });

  test('OWN-D113 [e2e] Resolved asks for its date and sends nothing until it is given; reopening a resolved dependency removes the date and says so', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    const pill = pillOf(page, ids.budget);
    await pill.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(resolveDialog(page)).toContainText('Budget approved');
    await expect(resolveDialog(page).getByLabel(/^Resolved on/)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(resolveDialog(page)).toBeHidden();
    await expect(pill).toBeFocused();
    await expect(pill).toHaveText('Open');
    expect(sent).toEqual([]);

    await pill.click();
    await page.getByRole('menuitemradio', { name: 'Resolved' }).click();
    await resolveDialog(page).getByLabel(/^Resolved on/).fill('11/20');
    await page.keyboard.press('Enter');
    await expect(resolveDialog(page)).toBeHidden();
    await expect(pill).toHaveText('Resolved');
    await expect(pill).toBeFocused();
    expect(sent.map((one) => [one.method, one.path, one.body])).toEqual([['POST', `/dependencies/${ids.budget}/resolve`, { resolvedOn: '2026-11-20' }]]);

    await pill.click();
    await page.getByRole('menuitemradio', { name: 'Open' }).click();
    await expect(pill).toHaveText('Open');
    await expect(page.getByTestId('toast-dependency').last()).toContainText('Dependency "Budget approved" is now Open. Its resolved date, 11/20/26, is removed.');
    expect(sent).toHaveLength(2);
    expect(sent[1]?.body).toEqual({ status: 'open' });
    expect(await rowOf(request, entrySite, bearer, ids.budget)).toMatchObject({ status: 'open', resolvedOn: null });
    await expect(page.getByRole('button', { name: 'Resolve dependency Budget approved' })).toBeVisible();
  });

  test('OWN-D113 [e2e] a dependency changed elsewhere is not overwritten: the section says so and shows the latest version, and the next choice is saved', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const stale = await rowOf(request, entrySite, bearer, ids.vendor);
    await write(request, entrySite, bearer, 'patch', `/dependencies/${ids.vendor}`, { title: 'Vendor quote (theirs)' }, stale?.version);
    const pill = pillOf(page, ids.vendor);
    await pill.click();
    await page.getByRole('menuitemradio', { name: 'Superseded' }).click();
    await expect(page.getByTestId('project-dependencies-status-error')).toContainText('The page shows the latest version now; try again.');
    await expect(section(page)).toContainText('Vendor quote (theirs)');
    expect(await rowOf(request, entrySite, bearer, ids.vendor)).toMatchObject({ status: 'open' });
    await pill.click();
    await page.getByRole('menuitemradio', { name: 'Superseded' }).click();
    await expect(pill).toHaveText('Superseded');
    await expect(page.getByTestId('project-dependencies-status-error')).toHaveCount(0);
  });

  test('OWN-D113 [e2e] axe finds no serious violation with the menu open at 1440, 900 and 390 px and the menu stays on the screen; a role that may not write reads the status with no control', async ({ page, entrySite }) => {
    for (const width of [1440, 900, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
      await pillOf(page, ids.vendor).click();
      const menu = page.getByRole('menu');
      await expect(menu).toBeVisible();
      await expectNoSeriousViolations(page, `the dependency status menu at ${width} px`);
      const box = await menu.boundingBox();
      expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
      await page.keyboard.press('Escape');
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await asRole(page, 'viewer');
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await expect(page.getByTestId(`project-dependency-${ids.vendor}-status`)).toHaveText('Superseded');
    await expect(section(page).getByRole('button')).toHaveCount(0);
  });
});

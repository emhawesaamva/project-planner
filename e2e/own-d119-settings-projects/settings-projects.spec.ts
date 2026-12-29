// OWN-D119 (2026-12-26): Settings, Projects: every project that is not deleted, closed ones too, and Delete for the owner through the dialog of the Projects
// screen (OWN-D112). The records are made through the API on a database of its own; the page does every delete and restore under test. Synthetic names only.
import type { Page } from '@playwright/test';
import { asRole, entryTest, expect, expectNoSeriousViolations, problem, read, visit, write, writesOf } from '../support/entry.ts';
import { CORPUS, armXss, expectInert } from '../support/screens.ts';

const test = entryTest('gp');
test.describe.configure({ mode: 'serial' });

interface Doc { id: string; key: string; title: string; version: number }
const PAGE = '/settings/projects';
const KEYS = ['sp-cancelled', 'sp-active', 'sp-complete', 'sp-deferred', 'sp-paused', 'sp-proposed']; // in the order of their titles
const row = (page: Page, key: string) => page.getByTestId(`settings-project-${key}`);
const del = (page: Page, key: string) => page.getByTestId(`settings-project-${key}-delete`);
const form = (page: Page, part: string) => page.getByTestId(`project-deleteform-${part}`);
const dialog = (page: Page) => page.getByTestId('dialog-project-delete');
const listed = (page: Page) => page.getByTestId('settings-projects-table').locator('tbody tr').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-testid')?.replace('settings-project-', '')));
const ids: Record<string, string> = {};

test.beforeAll(async ({ request, entrySite, bearer }) => {
  const add = <T = Doc>(path: string, body: Record<string, unknown>) => write<T>(request, entrySite, bearer, 'post', path, body);
  const group = await add('/groups', { name: 'Platform' });
  const closure = { date: '2026-11-20' };
  for (const body of [
    { key: 'sp-proposed', title: 'Zinc Proposed', lifecycle: 'proposed' },
    { key: 'sp-active', title: 'birch Active', lifecycle: 'active', startDate: '2026-12-07', sizeDays: 5, groupId: group.id },
    { key: 'sp-paused', title: 'Maple Paused', lifecycle: 'paused', startDate: '2026-12-07', sizeDays: 5 },
    { key: 'sp-complete', title: 'Cedar Complete', lifecycle: 'complete', startDate: '2026-11-02', sizeDays: 2, closure },
    { key: 'sp-deferred', title: 'Elm Deferred', lifecycle: 'deferred', closure },
    { key: 'sp-cancelled', title: 'Ash Cancelled', lifecycle: 'cancelled', closure },
    { key: 'sp-gone', title: 'Aspen Gone', lifecycle: 'active' },
  ]) ids[body.key] = (await add('/projects', body)).id;
  await add('/projects/sp-active/tasks', { name: 'Read the notes', effortDays: 1 });
  const gone = await read<Doc>(request, entrySite, bearer, '/projects/sp-gone');
  const reason = encodeURIComponent('OWN-D119 e2e (synthetic)');
  expect((await request.delete(`${entrySite.api.baseUrl}/api/v1/projects/${gone.id}?reason=${reason}`, { headers: { authorization: `Bearer ${bearer}`, 'if-match': `"${gone.version}"` } })).status()).toBe(200);
});

test.describe('Settings, Projects (OWN-D119)', () => {
  test('OWN-D119 [e2e] the list has every project that is not deleted, closed ones too, by title, with key, lifecycle and group; the tab stands after Goals (OWN-D131)', async ({ page, entrySite }) => {
    await visit(page, entrySite, '/settings/general', 'settings-ready');
    await expect(page.getByTestId('settings-nav').getByRole('link')).toHaveText(['General', 'Goals', 'Projects', 'Groups', 'Calendar windows', 'Trash', 'System']);
    await page.getByTestId('settings-link-projects').click();
    await expect(page.getByRole('heading', { level: 1, name: 'Settings: Projects' })).toBeFocused();
    await expect(page.getByTestId('settings-ready')).toBeAttached();
    expect(await listed(page)).toEqual(KEYS);
    await expect(page.getByTestId('settings-projects-table').getByRole('columnheader')).toHaveText(['Title', 'Key', 'Lifecycle', 'Group', 'Actions']);
    await expect(row(page, 'sp-active').getByRole('cell')).toHaveText(['birch Active', 'sp-active', 'Active', 'Platform', 'ArchiveDelete']); // OWN-D148: Archive stands before Delete
    await expect(row(page, 'sp-cancelled').getByRole('cell')).toHaveText(['Ash Cancelled', 'sp-cancelled', 'Cancelled', 'None', 'ArchiveDelete']);
    await expect(page.getByRole('button', { name: 'Delete Cedar Complete' })).toBeVisible();
    await page.getByTestId('settings-project-sp-complete-title').click();
    await expect(page).toHaveURL(/\/projects\/sp-complete$/);
  });

  test('OWN-D119 [e2e] by keyboard: Cancel deletes nothing; Delete is one write with If-Match, the row leaves, the notice names Trash, and Restore there brings the project back', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, PAGE, 'settings-ready');
    const sent = writesOf(page);
    await del(page, 'sp-active').focus();
    await page.keyboard.press('Enter');
    await expect(dialog(page)).toContainText('Delete the project birch Active (sp-active)?');
    await expect(form(page, 'holds')).toHaveText('Deleted with it: 1 task.');
    await expect(form(page, 'cancel')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog(page)).toBeHidden();
    await expect(del(page, 'sp-active')).toBeFocused();
    expect(sent).toEqual([]);

    const { version } = await read<Doc>(request, entrySite, bearer, '/projects/sp-active');
    await page.keyboard.press('Enter');
    await form(page, 'confirm').click();
    await expect(page.getByTestId('toast-project-delete')).toContainText('Project "birch Active" deleted. It can be restored in Settings, under Trash.');
    await expect(dialog(page)).toBeHidden();
    await expect(row(page, 'sp-active')).toHaveCount(0);
    await expect(page.getByTestId('settings-projects-intro')).toBeFocused(); // the row and its button are gone
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: 'DELETE', path: `/projects/${ids['sp-active']}`, ifMatch: `"${version}"` });

    await page.keyboard.press('Tab');
    await expect(page.getByTestId('settings-projects-intro').getByRole('link', { name: 'Trash' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { level: 1, name: 'Settings: Trash' })).toBeVisible();
    await page.getByTestId(`settings-trash-${ids['sp-active']}-restore`).click();
    await expect(page.getByTestId(`settings-trash-${ids['sp-active']}`)).toHaveCount(0);
    await page.getByTestId('settings-link-projects').click();
    await expect(row(page, 'sp-active')).toBeVisible();
    expect(await listed(page)).toEqual(KEYS);
  });

  test('OWN-D119 [e2e] a refused delete and a project changed meanwhile delete nothing and say so; the second Delete is for the project as it is now', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, PAGE, 'settings-ready');
    const target = `**/api/v1/projects/${ids['sp-deferred']}`;
    await page.route(target, (route) => (route.request().method() === 'DELETE' ? route.fulfill(problem(403, 'forbidden')) : route.fallback()));
    await del(page, 'sp-deferred').click();
    await form(page, 'confirm').click();
    await expect(form(page, 'error')).toContainText('You do not have permission');
    await expect(row(page, 'sp-deferred')).toBeVisible();
    await page.unroute(target);
    const before = await read<Doc>(request, entrySite, bearer, '/projects/sp-deferred');
    await write(request, entrySite, bearer, 'patch', '/projects/sp-deferred', { title: 'Elm Renamed' }, before.version);
    await form(page, 'confirm').click();
    await expect(form(page, 'error')).toContainText('Someone changed this project since you opened this. Nothing was deleted.');
    await expect(dialog(page)).toContainText('Delete the project Elm Renamed (sp-deferred)?');
    await expect(page.getByTestId('settings-project-sp-deferred-title')).toHaveText('Elm Renamed');
    await form(page, 'confirm').click(); // a closed project is deleted like any other
    await expect(row(page, 'sp-deferred')).toHaveCount(0);
  });

  test('OWN-D150-AC-23 [e2e] a project whose page was read earlier and that has changed since is read again when Delete opens: the first Delete goes through, with no conflict to answer', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, '/projects/sp-paused', 'project-ready'); // the page leaves its copy of the project behind
    await page.getByTestId('nav-link-settings').click();
    await page.getByTestId('settings-link-projects').click();
    await expect(row(page, 'sp-paused')).toBeVisible();
    const before = await read<Doc>(request, entrySite, bearer, '/projects/sp-paused');
    await write(request, entrySite, bearer, 'patch', '/projects/sp-paused', { summary: 'Changed by someone else meanwhile.' }, before.version);
    const sent = writesOf(page);
    await del(page, 'sp-paused').click();
    await form(page, 'confirm').click();
    await expect(page.getByTestId('toast-project-delete')).toContainText('Project "Maple Paused" deleted.');
    await expect(row(page, 'sp-paused')).toHaveCount(0);
    expect(sent.filter((one) => one.method === 'DELETE').map((one) => one.ifMatch)).toEqual([`"${before.version + 1}"`]); // one Delete, for the version read when the dialog opened
    // put back for the tests that follow
    const response = await request.post(`${entrySite.api.baseUrl}/api/v1/projects/${ids['sp-paused']}/restore`, { headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' }, data: { reason: 'OWN-D150 e2e (synthetic)' } });
    expect(response.status(), await response.text()).toBe(200);
  });

  test('OWN-D119 [e2e] only the owner has Delete: a planner, a contributor and a viewer read the list with no control', async ({ page, entrySite }) => {
    for (const role of ['planner', 'contributor', 'viewer']) {
      await page.unroute('**/api/v1/auth/session');
      await asRole(page, role);
      await visit(page, entrySite, PAGE, 'settings-ready');
      await expect(row(page, 'sp-complete'), role).toBeVisible();
      await expect(page.getByTestId('settings-section-page').locator('button, input, select, textarea'), role).toHaveCount(0);
      await expect(page.getByTestId('settings-projects-intro')).toContainText('Only the owner can archive, unarchive, delete or restore one.'); // OWN-D148
    }
  });

  for (const width of [1440, 900, 390]) {
    test(`OWN-D119 [e2e] axe and no sideways scroll of the page at ${width} px, with the list and with the dialog open; a long title and markup in a title stay text`, async ({ page, request, entrySite, bearer }, info) => {
      const key = `sp-long-${width}`;
      await write(request, entrySite, bearer, 'post', '/projects', { key, title: `${CORPUS[1]} ${'Long'.repeat(30)} ${width}`, lifecycle: 'proposed' });
      await page.setViewportSize({ width, height: 900 });
      const dialogs = await armXss(page);
      await visit(page, entrySite, PAGE, 'settings-ready');
      await expect(row(page, key)).toContainText(CORPUS[1] ?? '');
      const check = async (name: string) => {
        expect(await page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth'), name).toBeLessThanOrEqual(0);
        await page.screenshot({ path: info.outputPath(`${name}-${width}.png`) });
        await expectNoSeriousViolations(page, `${name} at ${width} px`);
      };
      await check('list');
      await expectInert(page, 'settings-section-page', dialogs);
      await del(page, key).click();
      await expect(form(page, 'effect')).toContainText('No other End date moves.');
      await check('dialog');
    });
  }

  test('OWN-D119 [e2e] with the last project deleted the page says there is none, and the keyboard stays on the page', async ({ page, entrySite }) => {
    await visit(page, entrySite, PAGE, 'settings-ready');
    for (const key of await listed(page)) {
      await del(page, key ?? '').click();
      await form(page, 'confirm').click();
      await expect(dialog(page)).toBeHidden();
    }
    await expect(page.getByTestId('state-empty-settings')).toContainText('No projects yet');
    await expect(page.getByTestId('settings-projects-intro')).toBeFocused();
  });
});

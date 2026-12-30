// Owner 2026-12-30 ("In the trash, give me a "Delete Permanently" button."): Settings, Trash. The records are made and deleted through the API on a database of
// their own; the page does the permanent delete. Today of the site is Friday 2026-12-04. Synthetic names only.
import type { APIRequestContext, Page } from '@playwright/test';
import { apiRequests, asRole, entryTest, expect, expectNoSeriousViolations, problem, read, visit, write, writesOf } from '../support/entry.ts';
import type { Site } from '../support/entry.ts';

const test = entryTest('tp');
test.describe.configure({ mode: 'serial' });

interface Rec { id: string; key: string; version: number }
const TRASH = '/settings/trash';
const row = (page: Page, one: Rec, part = '') => page.getByTestId(`settings-trash-${one.id}${part}`);
const dialog = (page: Page) => page.getByTestId('dialog-settings-purge');
const confirm = (page: Page) => page.getByTestId('settings-purge-confirm');
const activeId = (page: Page) => page.evaluate("document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName");
const post = <T = Rec>(request: APIRequestContext, site: Site, bearer: string, path: string, body: Record<string, unknown>) => write<T>(request, site, bearer, 'post', path, body);
async function toTrash(request: APIRequestContext, site: Site, bearer: string, path: string): Promise<void> {
  const { version } = await read<Rec>(request, site, bearer, path);
  const answer = await request.delete(`${site.api.baseUrl}/api/v1${path}?reason=${encodeURIComponent('Permanent delete e2e (synthetic)')}`, { headers: { authorization: `Bearer ${bearer}`, 'if-match': `"${version}"` } });
  expect(answer.status(), await answer.text()).toBe(200);
}

let gone: Rec;
let left: Rec;
let person: Rec;

test.beforeAll(async ({ playwright, entrySite, bearer }) => {
  const request = await playwright.request.newContext();
  const add = <T = Rec>(path: string, body: Record<string, unknown>) => post<T>(request, entrySite, bearer, path, body);
  const worker = await add('/people', { name: 'Robin Ready', kind: 'team', capacity: [{ from: '2026-12-01', percent: 100 }] });
  gone = await add('/projects', { key: 'tp-gone', title: 'Gone For Good', startDate: '2026-12-07', lifecycle: 'active' });
  const kept = await add('/projects', { key: 'tp-kept', title: 'Kept Project', startDate: '2026-12-07', sizeDays: 5, lifecycle: 'active' });
  left = await add('/projects', { key: 'tp-left', title: 'Left In Trash', lifecycle: 'active' });
  person = await add('/people', { name: 'Lee Left', kind: 'team' });
  await add('/projects/tp-gone/assignments', { personId: worker.id, allocationPercent: 100 });
  await add('/projects/tp-gone/milestones', { name: 'Go-live', date: '2026-12-22' });
  await add('/projects/tp-gone/tasks', { name: 'Build it', effortDays: 3 });
  await add('/projects/tp-kept/dependencies', { type: 'project', title: 'Needs the other', target: { projectId: gone.id }, needBy: '2026-12-18' });
  await add('/events', { name: 'Own freeze', kind: 'other', start: '2027-05-03', finish: '2027-05-07', scope: 'projects', projectIds: [gone.id] });
  expect(kept.key).toBe('tp-kept');
  for (const path of ['/projects/tp-gone', '/projects/tp-left', `/people/${person.id}`]) await toTrash(request, entrySite, bearer, path);
  await request.dispose();
});

test('[e2e] a planner and a viewer see Trash without Restore and without Delete permanently', async ({ page, entrySite }) => {
  await asRole(page, 'planner');
  await visit(page, entrySite, TRASH, 'settings-ready');
  await expect(row(page, gone)).toBeVisible();
  await expect(page.getByTestId('settings-section-page').locator('button')).toHaveCount(0);
  await expect(page.getByTestId('settings-section-page')).toContainText('Only the owner can restore them or delete them permanently.');
  await asRole(page, 'viewer');
  await visit(page, entrySite, TRASH, 'settings-ready');
  await expect(page.getByTestId('settings-section-page').locator('button')).toHaveCount(0);
});

test('[e2e] by keyboard: the dialog says what goes, starts on Cancel and deletes nothing by itself; a refusal is said in it', async ({ page, request, entrySite, bearer }) => {
  for (const [width, height] of [[1440, 900], [390, 800]] as const) {
    await page.setViewportSize({ width, height });
    await visit(page, entrySite, TRASH, 'settings-ready');
    const sent = writesOf(page);
    await row(page, gone, '-purge').focus();
    await page.keyboard.press('Enter');
    await expect(dialog(page)).toContainText('Delete the project Gone For Good (tp-gone) permanently?');
    await expect(page.getByTestId('settings-purge-holds')).toHaveText('Deleted with it: 1 task, 1 milestone and 1 person on it.');
    await expect(page.getByTestId('settings-purge-elsewhere').getByRole('listitem')).toHaveText(['1 dependency of another project waits on it and is deleted too, in: Kept Project.', '1 calendar window is for this project alone and is deleted too: Own freeze.']);
    await expect(dialog(page)).toContainText('This cannot be undone, and nothing of it can be restored. Its key and title can be used again.');
    await expect(dialog(page)).toContainText('The history stays');
    expect(await activeId(page)).toBe('settings-purge-cancel');
    await expect(confirm(page)).toHaveText('Delete project permanently');
    await expectNoSeriousViolations(page, `Delete permanently at ${width}px`);
    expect(await page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')).toBeLessThanOrEqual(0);
    await page.keyboard.press('Enter'); // Cancel
    await expect(dialog(page)).toBeHidden();
    expect(await activeId(page)).toBe(`settings-trash-${gone.id}-purge`);
    expect(sent).toEqual([]);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route('**/api/v1/trash/*', async (route) => { if (route.request().method() === 'DELETE') await route.fulfill(problem(409, 'version_conflict')); else await route.continue(); });
  await row(page, gone, '-purge').click();
  await confirm(page).click();
  await expect(page.getByTestId('settings-purge-error')).toHaveText('This project changed since you opened this. Nothing was deleted. Check what goes with it now, then delete it again.');
  await expect(confirm(page)).toBeEnabled();
  await page.getByTestId('settings-purge-cancel').click();
  await expect(row(page, gone)).toBeVisible();
  expect((await read<{ deletedAt: string | null }>(request, entrySite, bearer, '/projects/tp-gone?includeDeleted=true')).deletedAt).not.toBeNull();
});

test('[e2e] the owner deletes a project permanently: one write with If-Match, a notice without Undo, the row leaves, the keyboard is on the text above, and the history says so without an Undo', async ({ page, request, entrySite, bearer }) => {
  await visit(page, entrySite, TRASH, 'settings-ready');
  const sent = writesOf(page);
  const asked = apiRequests(page);
  const version = (await read<Rec>(request, entrySite, bearer, '/projects/tp-gone?includeDeleted=true')).version;
  await row(page, gone, '-purge').click();
  await confirm(page).click();
  await expect(page.getByTestId('toast-settings')).toContainText('Project "Gone For Good" deleted permanently.');
  await expect(page.getByTestId('toast-button-undo')).toHaveCount(0);
  await expect(dialog(page)).toBeHidden();
  await expect(row(page, gone)).toHaveCount(0);
  await expect(row(page, left)).toBeVisible();
  await expect(page.getByText('Deleted projects and people are kept here until')).toBeFocused();
  expect(sent).toEqual([{ method: 'DELETE', path: `/trash/${gone.id}`, ifMatch: `"${version}"`, body: null, query: '' }]);
  expect(asked.filter((url) => url.includes(`/trash/${gone.id}`)).length, 'the dry run once, the delete once').toBeLessThanOrEqual(2);
  await expectNoSeriousViolations(page, 'Trash after a permanent delete');
  await page.keyboard.press('ControlOrMeta+z'); // nothing of this page's session can be undone
  await expect(page.getByTestId('toast-undo-none')).toContainText('Nothing to undo');

  await visit(page, entrySite, '/history', 'history-ready');
  const line = page.getByTestId('history-table').locator('tbody tr').first();
  await expect(line).toContainText('Project "Gone For Good" deleted permanently, with 5 more records');
  await expect(line.getByRole('button')).toHaveCount(0);
  // an older change of it can be asked for, and is refused in words
  await page.getByRole('button', { name: /^Undo: Task "Build it" added/ }).click();
  await expect(page.getByTestId('history-table')).toContainText("Can't undo: the project was deleted permanently.");

  await visit(page, entrySite, '/projects/tp-kept', 'project-ready'); // the project that waited on it opens as before
  await expect(page.getByText('Needs the other')).toHaveCount(0);
  const again = await post(request, entrySite, bearer, '/projects', { key: 'tp-gone', title: 'Gone For Good', lifecycle: 'active' });
  expect(again.id).not.toBe(gone.id);
});

test('[e2e] a person is deleted permanently too, and one restored in another window meanwhile is not', async ({ page, request, entrySite, bearer }) => {
  await visit(page, entrySite, TRASH, 'settings-ready');
  await row(page, person, '-purge').click();
  await expect(page.getByTestId('settings-purge-holds')).toHaveText('They are on no project, so nothing else is deleted.');
  await confirm(page).click();
  await expect(page.getByTestId('toast-settings')).toContainText('Person "Lee Left" deleted permanently.');
  await expect(row(page, person)).toHaveCount(0);

  await row(page, left, '-purge').click();
  await expect(confirm(page)).toBeVisible();
  await post(request, entrySite, bearer, `/projects/${left.id}/restore`, { reason: 'Restored elsewhere.' });
  await confirm(page).click();
  await expect(page.getByTestId('settings-purge-error')).toHaveText('This project is no longer in Trash: already restored. Nothing was deleted.');
  await page.getByTestId('settings-purge-cancel').click();
  await expect(page.getByText('Nothing has been deleted')).toBeVisible();
  await expect(page.getByText('Deleted projects and people are kept here until')).toBeFocused();
  expect((await read<Rec>(request, entrySite, bearer, '/projects/tp-left')).id).toBe(left.id);
});

// R3-UNDO (OWN-D138): Undo after every kind of write, the keys, the Undo history and the `?` map. The criteria of P9 are in e2e/p09-undo. The plan is built
// through the API on a database of its own; the page does every write under test. Today of the site is Friday 2026-12-04. Synthetic names only.
import type { APIRequestContext, Page } from '@playwright/test';
import { apiRequests, asRole, entryTest, expect, expectNoSeriousViolations, read, visit, write, writesOf } from '../support/entry.ts';
import type { Site } from '../support/entry.ts';

const test = entryTest('uz');
test.describe.configure({ mode: 'serial' });

const PAGE = '/projects/undo-main';
const TABLE = '/projects?view=table';
interface Doc { id: string; version: number; key: string; title: string; health: string }
interface Row { id: string; version: number; name: string; date: string | null; status: string }
let milestone: Row;
let task: Row;

const post = <T = Row>(request: APIRequestContext, site: Site, bearer: string, path: string, body: Record<string, unknown>) => write<T>(request, site, bearer, 'post', path, body);
const titleOf = async (request: APIRequestContext, site: Site, bearer: string) => (await read<Doc>(request, site, bearer, PAGE)).title;
const undoRequests = (sent: { path: string }[]) => sent.filter((one) => /\/changes\/[^/]+\/(undo|redo)$/.test(one.path)).map((one) => one.path.split('/').at(-1));

/** The title edited in place, waiting until it is saved and the page was read again. */
async function rename(page: Page, title: string): Promise<void> {
  await page.getByTestId('project-edit-title-display').click();
  await page.getByTestId('project-edit-title-input').fill(title);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('project-header-title')).toContainText(title);
  await expect(page.getByTestId('project-edit-title-saving')).toHaveCount(0);
}
const heading = (page: Page) => page.getByTestId('project-header-title');

test.beforeAll(async ({ playwright, entrySite, bearer }) => {
  const request = await playwright.request.newContext();
  const person = await post<{ id: string }>(request, entrySite, bearer, '/people', { name: 'Uma Undo', kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }] });
  for (const [key, title] of [['undo-main', 'Undo Main'], ['undo-second', 'Undo Second']]) await post(request, entrySite, bearer, '/projects', { key, title, startDate: '2026-12-07', lifecycle: 'active' });
  await post(request, entrySite, bearer, `${PAGE}/assignments`, { personId: person.id, allocationPercent: 100 });
  milestone = await post(request, entrySite, bearer, `${PAGE}/milestones`, { name: 'Design agreed', date: '2026-12-16' });
  task = await post(request, entrySite, bearer, `${PAGE}/tasks`, { name: 'Plan it', milestoneId: milestone.id, effortDays: 3 });
  await request.dispose();
});

test.describe('Undo from the toast', () => {
  test('OWN-D138 [e2e] a bulk edit is one Undo; so is a delete from a dialog, whose record comes back with its id', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, TABLE, 'projects-ready');
    await page.getByTestId('projects-select-all').check();
    await page.getByTestId('projects-bulkbar-edit').click();
    await expect(page.getByTestId('projects-bulkform-reason')).toBeVisible(); // OWN-D112: the optional line stays; it is a field, not a prompt
    await page.getByTestId('projects-bulkform-health').selectOption('at-risk');
    await page.getByTestId('projects-bulkform-save').click();
    await expect(page.getByTestId('toast-projects-bulk')).toContainText('2 projects changed.');
    const healths = async () => (await read<Doc[]>(request, entrySite, bearer, '/projects')).map((row) => row.health);
    expect(await healths()).toEqual(['at-risk', 'at-risk']);
    await page.getByTestId('toast-button-undo').click();
    await expect(page.getByTestId('toast-undone')).toContainText('Undone: 2 projects changed.');
    expect(await healths()).toEqual(['on-track', 'on-track']);

    await visit(page, entrySite, PAGE, 'project-ready');
    await page.getByTestId(`project-task-delete-${task.id}`).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete task' }).click();
    await expect(page.getByTestId(`project-task-${task.id}-days`)).toHaveCount(0);
    await page.getByTestId('toast-button-undo').click();
    await expect(page.getByTestId(`project-task-${task.id}-days`)).toBeVisible();
  });

  test('OWN-D138 [e2e] the menu of a Roadmap mark and a restore from Trash carry Undo; undoing the creation of the project on screen shows that it is gone', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, '/roadmap?open=undo-main', 'roadmap-ready');
    const mark = page.getByTestId(`roadmap-milestone-${milestone.id}`);
    await mark.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('menuitem', { name: 'Mark done' }).click();
    await page.getByTestId('project-followups-save').click(); // R3-FLUENT: its open task is listed first
    await expect(mark).toHaveAttribute('data-state', 'done');
    await expect(page.getByTestId('toast-warning')).toContainText('Milestone "Design agreed" marked done.'); // with the server's warning about its open task
    await page.getByTestId('toast-button-undo').click();
    await expect(mark).not.toHaveAttribute('data-state', 'done');

    const gone = await read<Doc>(request, entrySite, bearer, '/projects/undo-second');
    await visit(page, entrySite, TABLE, 'projects-ready');
    await page.getByTestId('projects-delete-undo-second').click();
    await page.getByRole('dialog').getByRole('button', { name: /^Delete/ }).click();
    await expect(page.getByTestId('toast-project-delete')).toBeVisible();
    await visit(page, entrySite, '/settings/trash', 'settings-ready');
    await page.getByTestId(`settings-trash-${gone.id}-restore`).click();
    await expect(page.getByTestId(`settings-trash-${gone.id}`)).toHaveCount(0);
    await page.getByTestId('toast-button-undo').click();
    await expect(page.getByTestId(`settings-trash-${gone.id}`)).toBeVisible(); // in the trash again
    await page.getByTestId('toast-button-redo').click(); // the server repeats no change on a deleted project: it says what to do
    await expect(page.getByTestId('toast-redo-blocked')).toContainText("Can't redo: the project is deleted. Restore it first, in Settings, under Trash.");
    await page.getByTestId(`settings-trash-${gone.id}-restore`).click();
    await expect(page.getByTestId(`settings-trash-${gone.id}`)).toHaveCount(0);

    await visit(page, entrySite, TABLE, 'projects-ready');
    await page.getByTestId('projects-button-new').click();
    await page.getByTestId('project-newform-title').fill('Undo Made');
    await page.getByTestId('project-newform-save').click();
    await expect(page).toHaveURL(/\/projects\/undo-made$/);
    await expect(page.getByTestId('project-ready')).toBeAttached();
    await page.getByTestId('toast-button-undo').click();
    await expect(page.getByTestId('toast-undone')).toBeVisible();
    await expect(page.getByTestId('project-ready')).toHaveCount(0);
  });

  test('OWN-D138 [e2e] by keyboard the focus stays on the button while Undo becomes Redo; a double click undoes once', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, PAGE, 'project-ready');
    const sent = writesOf(page);
    await rename(page, 'Undo Main Twice');
    await page.getByTestId('toast-button-undo').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('toast-button-redo')).toBeFocused();
    await expect(heading(page)).toHaveText('Undo Main');
    await page.getByTestId('toast-undone').getByRole('button', { name: 'Dismiss' }).click();
    await rename(page, 'Undo Main Thrice');
    await page.getByTestId('toast-button-undo').dblclick();
    await expect(page.getByTestId('toast-undone')).toBeVisible();
    await expect(heading(page)).toHaveText('Undo Main');
    expect(undoRequests(sent)).toEqual(['undo', 'undo']);
    expect(await titleOf(request, entrySite, bearer)).toBe('Undo Main');
  });
});

test.describe('The keys', () => {
  test('OWN-D138 [e2e] ⌘Z undoes this session\'s last change and then the one before it, ⇧⌘Z and Ctrl+Y redo; a change of the connector or the API is never reached', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, PAGE, 'project-ready');
    const sent = writesOf(page);
    await rename(page, 'Undo Main One');
    await page.locator('[data-testid^="project-task-status-"]').first().click();
    await page.getByRole('menuitemradio', { name: 'In progress' }).click();
    const status = page.getByTestId(`project-task-status-${task.id}`);
    await expect(status).toContainText('In progress');
    await expect(page.getByTestId('toast-button-undo')).toHaveCount(2);
    // another record, by the token: newer than both, and not this session's
    const second = await read<Doc>(request, entrySite, bearer, '/projects/undo-second');
    await write(request, entrySite, bearer, 'patch', '/projects/undo-second', { title: 'Undo Second Elsewhere' }, second.version);

    await page.keyboard.press('ControlOrMeta+z');
    await expect(status).toContainText('Not started');
    await expect(heading(page)).toHaveText('Undo Main One');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(heading(page)).toHaveText('Undo Main');
    await page.keyboard.press('ControlOrMeta+z'); // nothing of this session is left
    await expect(page.getByTestId('toast-undo-none')).toContainText('Nothing to undo');
    expect((await read<Doc>(request, entrySite, bearer, '/projects/undo-second')).title).toBe('Undo Second Elsewhere');
    expect(undoRequests(sent)).toEqual(['undo', 'undo']);

    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(heading(page)).toHaveText('Undo Main One');
    await page.keyboard.press('Control+y');
    await expect(status).toContainText('In progress');
    await page.keyboard.press('Control+y');
    await expect(page.getByTestId('toast-undo-none')).toContainText('Nothing to redo');
    expect(undoRequests(sent)).toEqual(['undo', 'undo', 'redo', 'redo']);
    await page.keyboard.press('ControlOrMeta+z'); // a redo is a change like any other
    await expect(status).toContainText('Not started');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(heading(page)).toHaveText('Undo Main');
  });

  test('OWN-D164-AC-05 [e2e] two changes of one record are undone one after the other by key, and both redone (OWN-D138)', async ({ page, entrySite }) => {
    await visit(page, entrySite, PAGE, 'project-ready');
    const before = await heading(page).innerText();
    await rename(page, 'Undo Main Once');
    await rename(page, 'Undo Main Again');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(heading(page)).toHaveText('Undo Main Once');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(heading(page)).toHaveText(before);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(heading(page)).toHaveText('Undo Main Once');
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(heading(page)).toHaveText('Undo Main Again');
    await page.keyboard.press('ControlOrMeta+z'); // a redo is a change like any other
    await expect(heading(page)).toHaveText('Undo Main Once');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(heading(page)).toHaveText(before);
  });

  test('OWN-D138 [e2e] the older of two changes of one record is refused from its toast, with the keyboard kept in the toast, and is undone by key once the newer one is', async ({ page, entrySite }) => {
    await visit(page, entrySite, PAGE, 'project-ready');
    const before = await heading(page).innerText();
    await rename(page, 'Undo Main Older');
    await rename(page, 'Undo Main Newer');
    await expect(page.getByTestId('toast-button-undo')).toHaveCount(2);
    await page.getByTestId('toast-button-undo').first().focus();
    await page.keyboard.press('Enter');
    const refused = page.getByTestId('toast-undo-blocked');
    await expect(refused).toContainText('was changed after this.');
    await expect(refused.getByRole('button', { name: 'Dismiss' })).toBeFocused();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(heading(page)).toHaveText('Undo Main Older');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(heading(page)).toHaveText(before);
  });

  test('OWN-D138 [e2e] in a text field, an open editor or a dialog the key undoes no change: the typing is undone, or nothing is', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, PAGE, 'project-ready');
    await rename(page, 'Undo Main Typed');
    const sent = writesOf(page);
    await page.getByTestId('project-edit-title-display').click();
    const input = page.getByTestId('project-edit-title-input');
    await input.press('End');
    await page.keyboard.type('zz');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(input).not.toHaveValue('Undo Main Typedzz'); // the browser's own undo of the typing
    await page.keyboard.press('?');
    await expect(page.getByTestId('dialog-shortcuts')).toBeHidden(); // a letter like any other
    await input.fill('Undo Main Typed');
    await page.getByTestId('project-edit-title-save').focus();
    await page.keyboard.press('ControlOrMeta+z'); // the editor is still open
    await input.fill('Undo Main Typed'); // the browser may have undone the typing in the field beside the button
    await page.getByTestId('project-edit-title-cancel').click();
    await expect(input).toHaveCount(0);
    await page.getByRole('button', { name: 'Add task' }).click();
    await page.getByTestId('project-taskform-cancel').focus();
    await page.keyboard.press('ControlOrMeta+z'); // and so is a dialog
    await page.keyboard.press('Escape');
    expect(sent).toEqual([]);
    expect(await titleOf(request, entrySite, bearer)).toBe('Undo Main Typed');
    await page.getByTestId('project-page').getByRole('heading', { level: 1 }).focus();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(heading(page)).toHaveText('Undo Main');
  });

  test('OWN-D138 [e2e] while a save is under way the key says so and undoes nothing older; a refused undo says why and the next press goes on to the change before it', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, PAGE, 'project-ready');
    await rename(page, 'Undo Main First');
    const sent = writesOf(page);
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route('**/api/v1/tasks/*/status', async (route) => { await held; await route.continue(); });
    const status = page.getByTestId(`project-task-status-${task.id}`);
    await status.click();
    await page.getByRole('menuitemradio', { name: 'In progress' }).click();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(page.getByTestId('toast-undo-saving')).toContainText('still being saved');
    release();
    await expect(status).toContainText('In progress');
    await expect(page.getByTestId('toast-saved').filter({ hasText: 'is now In progress' })).toBeVisible();
    expect(undoRequests(sent)).toEqual([]);

    const now = await read<Row>(request, entrySite, bearer, `/tasks/${task.id}`);
    await write(request, entrySite, bearer, 'post', `/tasks/${task.id}/status`, { status: 'done' }, now.version); // the same field: another one would not be in the way (owner 2026-12-30)
    await page.keyboard.press('ControlOrMeta+z');
    await expect(page.getByTestId('toast-undo-blocked')).toContainText('Can\'t undo: task "Plan it" was changed after this.');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(heading(page)).toHaveText('Undo Main');
    const again = await read<Row>(request, entrySite, bearer, `/tasks/${task.id}`);
    await write(request, entrySite, bearer, 'post', `/tasks/${task.id}/status`, { status: 'not-started' }, again.version);
  });

  test('OWN-D138 [e2e] a lost connection keeps the change and its Undo; signing out empties the list', async ({ page, entrySite }) => {
    await visit(page, entrySite, PAGE, 'project-ready');
    await rename(page, 'Undo Main Offline');
    await page.route('**/api/v1/changes/*/undo', (route) => route.abort());
    await page.getByTestId('toast-button-undo').click();
    await expect(page.getByTestId('toast-undo-blocked')).toContainText('the server could not be reached');
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await page.getByTestId('toast-button-undo').click(); // still offered
    await expect(heading(page)).toHaveText('Undo Main');
    await rename(page, 'Undo Main Left');
    await page.getByTestId('shell-user-menu').click();
    await page.getByTestId('shell-button-signout').click();
    await expect(page.getByTestId('auth-gate')).toBeVisible();
    await expect(page.getByTestId('toast-button-undo')).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(page.locator('[data-testid^="toast-"]')).toHaveCount(0);
  });
});

test.describe('The Undo history', () => {
  test('OWN-D138 [e2e] it holds the changes of the page, the connector and the API with their channel; a connector change undone there is redone by key; more than one page can be read', async ({ page, request, entrySite, bearer }) => {
    const called = await request.post(`${entrySite.api.baseUrl}/mcp`, {
      headers: { authorization: `Bearer ${bearer}`, accept: 'application/json, text/event-stream', 'content-type': 'application/json' },
      data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'create_task', arguments: { projectRef: 'undo-main', name: 'From the connector', effortDays: 1, reason: 'Synthetic: added by the connector.' } } },
    });
    const answer = (await called.json()) as { result?: { isError?: boolean } };
    expect(answer.result?.isError ?? false, JSON.stringify(answer)).toBe(false);
    const [made] = await read<{ id: string }[]>(request, entrySite, bearer, '/changes?channel=mcp&limit=1');
    await visit(page, entrySite, '/history', 'history-ready');
    const row = page.getByTestId(`history-row-${made?.id}`);
    // every change of this site has the same time (a fixed clock), so the newest is not always on the first page here
    await expect(async () => {
      if (await row.count() === 0) await page.getByTestId('history-button-more').click({ timeout: 1000 });
      expect(await row.count()).toBe(1);
    }).toPass({ timeout: 10_000 });
    await expect(row).toContainText('Task "From the connector" added');
    await expect(row).toContainText('Reason: Synthetic: added by the connector.');
    await expect(row.getByRole('link', { name: /^Undo Main/ })).toHaveAttribute('href', PAGE);
    for (const channel of ['On screen', 'Connector', 'API']) await expect(page.locator('[data-testid^="history-channel-"]').filter({ hasText: channel }).first()).toBeVisible();
    await expect(page.getByTestId('history-table')).not.toContainText(/chs_/); // no raw id
    await row.getByRole('button', { name: /^Undo/ }).focus();
    await page.keyboard.press('Enter');
    await expect(row.getByRole('button', { name: /^Redo/ })).toBeFocused();
    const names = async () => (await read<{ name: string }[]>(request, entrySite, bearer, `${PAGE}/tasks`)).map((one) => one.name);
    expect(await names()).toEqual(['Plan it']);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(page.getByTestId(`history-state-${made?.id}`)).toContainText('then redone');
    expect(await names()).toContain('From the connector');

    const second = await read<Doc>(request, entrySite, bearer, '/projects/undo-second');
    for (let i = 0; i < 52; i += 1) await write(request, entrySite, bearer, 'patch', '/projects/undo-second', { title: `Undo Second ${i}` }, second.version + i);
    await page.reload();
    await expect(page.getByTestId('history-ready')).toBeAttached();
    const listed = page.locator('[data-testid^="history-row-"]'); // every change of this site has the same time, so only the number of rows is checked
    const firstPage = await listed.count();
    expect(firstPage).toBeLessThanOrEqual(50);
    await page.getByTestId('history-button-more').click();
    await expect.poll(() => listed.count()).toBeGreaterThan(firstPage);
  });

  test('OWN-D164-AC-10 [e2e] an undo that would also change what was entered since is refused by the name of the record, on the toast and in the history', async ({ page, request, entrySite, bearer }) => {
    await post(request, entrySite, bearer, '/projects', { key: 'undo-reach', title: 'Undo Reach', startDate: '2027-02-01', lifecycle: 'active' });
    const sized = await post(request, entrySite, bearer, '/projects/undo-reach/tasks', { name: 'Only one with days', effortDays: 3 });
    const answer = await request.delete(`${entrySite.api.baseUrl}/api/v1/tasks/${sized.id}`, { headers: { authorization: `Bearer ${bearer}`, 'if-match': `"${sized.version}"` }, params: { reason: 'Synthetic: a task taken away.' } });
    expect(answer.status(), await answer.text()).toBe(200);
    const gone = ((await answer.json()) as { changeSetId: string }).changeSetId;
    const project = await read<Doc>(request, entrySite, bearer, '/projects/undo-reach');
    await write(request, entrySite, bearer, 'patch', '/projects/undo-reach', { sizeDays: 30 }, project.version); // the task's days would clear it
    await visit(page, entrySite, '/history', 'history-ready');
    const row = page.getByTestId(`history-row-${gone}`);
    await expect(async () => { // as above: the newest is not always on the first page here
      if (await row.count() === 0) await page.getByTestId('history-button-more').click({ timeout: 1000 });
      expect(await row.count()).toBe(1);
    }).toPass({ timeout: 10_000 });
    await row.getByRole('button', { name: /^Undo/ }).click();
    const why = 'Can\'t undo: it would also change project "Undo Reach", entered or changed since.';
    await expect(page.getByTestId('toast-undo-blocked')).toContainText(why);
    await expect(page.getByTestId(`history-refused-${gone}`)).toHaveText(why);
    expect(await read<{ sizeDays: number }>(request, entrySite, bearer, '/projects/undo-reach')).toMatchObject({ sizeDays: 30 });
  });

  test('OWN-D138 [e2e] a viewer has no Undo, no link to the history, no key, and the page of the history reads nothing; axe and no sideways scroll at 1440, 900 and 390 px, with a toast and the shortcut map', async ({ page, browser, entrySite }) => {
    for (const [width, height] of [[1440, 900], [900, 800], [390, 800]] as const) {
      await page.setViewportSize({ width, height });
      await visit(page, entrySite, '/history', 'history-ready');
      await expect(page.getByTestId('shell-link-history')).toBeVisible();
      await expect(page.getByRole('button', { name: /^Undo: / }).first(), `an Undo in view at ${width}`).toBeInViewport({ ratio: 1 });
      await expectNoSeriousViolations(page, `the Undo history at ${width}`);
      expect(await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), `width ${width}`).toBe(true);
      await visit(page, entrySite, PAGE, 'project-ready');
      const before = await heading(page).innerText();
      await rename(page, `Undo Main ${width}`);
      const toast = page.getByTestId('toast-saved');
      await expect(toast).toBeVisible();
      await expectNoSeriousViolations(page, `the toast at ${width}`);
      const box = await toast.boundingBox();
      const rail = await page.getByTestId('nav-rail').boundingBox();
      if (!box || !rail) throw new Error('no toast or rail');
      expect(width < 768 ? box.y + box.height <= rail.y : box.x >= rail.x + rail.width, `the toast is clear of the navigation at ${width}`).toBe(true);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      await page.getByTestId('toast-button-undo').click();
      await expect(heading(page)).toHaveText(before);
      await page.keyboard.press('?');
      await expect(page.getByTestId('dialog-shortcuts')).toBeVisible();
      await expectNoSeriousViolations(page, `the shortcut map at ${width}`);
      await page.keyboard.press('Escape');
    }

    const context = await browser.newContext({ baseURL: entrySite.api.baseUrl });
    const viewer = await context.newPage();
    await asRole(viewer, 'viewer');
    const asked = apiRequests(viewer);
    const sent = writesOf(viewer);
    await visit(viewer, entrySite, '/history', 'history-section-closed');
    await expect(viewer.getByTestId('history-section-closed')).toContainText('Only the owner and a planner');
    expect(asked.filter((line) => /\/changes(\/(?!feed))?$/.test(line))).toEqual([]);
    await expect(viewer.getByRole('button', { name: /^(Undo|Redo)/ })).toHaveCount(0);
    await expect(viewer.getByTestId('shell-link-history')).toHaveCount(0);
    await viewer.keyboard.press('ControlOrMeta+z');
    await viewer.keyboard.press('?');
    await expect(viewer.getByTestId('dialog-shortcuts')).toBeVisible();
    await expect(viewer.getByTestId('shortcut-row-undo-last')).toHaveCount(0);
    await expect(viewer.getByTestId('shortcut-row-quickAdd-open')).toHaveCount(0); // R3-NAV: quick add is a writer's
    await expect(viewer.getByTestId('shortcut-row-search-focus')).toBeAttached();
    await expect(viewer.locator('[data-testid^="toast-"]')).toHaveCount(0);
    expect(sent.filter((one) => one.path !== '/auth/login')).toEqual([]);
    await context.close();
  });
});

test.describe('The shortcut map', () => {
  test('OWN-D138 [e2e] `?` opens the list of every registered shortcut, Esc closes it and the focus returns; the user menu opens it too; the listed keys do what they say', async ({ page, entrySite }) => {
    await visit(page, entrySite, PAGE, 'project-ready');
    const opener = page.getByRole('button', { name: 'Add task' });
    await opener.focus();
    await page.keyboard.press('?');
    const map = page.getByTestId('dialog-shortcuts');
    await expect(map).toBeVisible();
    await expect(map.getByRole('region', { name: 'List of shortcuts' })).toBeFocused();
    const rows = await map.locator('[data-testid^="shortcut-row-"]').evaluateAll((nodes) => nodes.map((node) => (node.getAttribute('data-testid') ?? '').replace('shortcut-row-', '')));
    expect(rows).toEqual([
      'undo-last', 'redo-last', 'shortcuts-show', 'search-focus', 'quickAdd-open', /* R3-NAV */ 'edit-save', 'edit-saveLong', 'edit-cancel', 'edit-fix', 'menu-next', 'menu-previous', 'menu-close', 'roadmap-zoomIn', 'roadmap-zoomOut', 'roadmap-openProject', 'roadmap-markMenu',
      'roadmap-rows', 'roadmap-marks', 'roadmap-move', 'move-day', 'move-week', 'move-review', 'move-cancel', // R3-DRAG
      'load-move', 'load-rowEnds', 'load-gridEnds', 'loadChart-move', 'dependencies-resolve', 'dependencies-move', 'dependencies-ends', 'dependencies-collapse',
    ]);
    await expect(map).not.toContainText(/baseline|palette|presentation|what-if|briefing|explain|confirm/i); // what was dropped is not listed
    await page.keyboard.press('Escape');
    await expect(map).toBeHidden();
    await expect(opener).toBeFocused();

    await page.getByTestId('shell-user-menu').click();
    await page.getByTestId('shell-button-shortcuts').click();
    await expect(map).toBeVisible();
    await expect(page.getByTestId('shell-menu-user')).toHaveCount(0);
    await page.getByTestId('shortcut-button-close').click();
    await expect(page.getByTestId('shell-user-menu')).toBeFocused();

    // the keys of a screen go through the same registry
    await visit(page, entrySite, '/roadmap', 'roadmap-ready');
    const chart = page.getByTestId('roadmap-chart');
    await chart.focus();
    const zoom = await chart.getAttribute('data-zoom');
    await page.keyboard.press('+');
    await expect(chart).not.toHaveAttribute('data-zoom', zoom as string);
    await page.keyboard.press('-');
    await expect(chart).toHaveAttribute('data-zoom', zoom as string);
    await page.getByTestId('roadmap-label-undo-main').press('ControlOrMeta+Enter');
    await expect(page).toHaveURL(/\/projects\/undo-main$/);
  });

  test('P06/AC-34 [e2e] a title of 200 characters keeps the width of a toast, which shows the whole of it (UI-925)', async ({ page, request, entrySite, bearer }) => {
    const long = `Longname${'x'.repeat(192)}`;
    expect(long).toHaveLength(200);
    await post(request, entrySite, bearer, '/projects', { key: 'undo-long', title: long, lifecycle: 'active' });
    await visit(page, entrySite, '/projects?view=table&cols=title,health', 'projects-ready');
    const save = async (key: string) => {
      await page.getByTestId(`projects-edit-${key}-health`).click();
      await page.getByTestId(`projects-edit-${key}-health-input`).selectOption('off-track');
      await page.getByTestId(`projects-edit-${key}-health-save`).click();
      await expect(page.getByTestId(`projects-edit-${key}-health`)).toHaveText('Off track');
      return page.getByTestId('toast-saved').last();
    };
    const short = await (await save('undo-main')).boundingBox();
    const toast = await save('undo-long');
    await expect(toast).toContainText(`Health of ${long} changed to Off track.`);
    const box = await toast.boundingBox();
    expect([box?.x, box?.width]).toEqual([short?.x, short?.width]);
    expect(await toast.locator('.toast-body').evaluate((node) => node.scrollWidth <= node.clientWidth && node.scrollHeight <= node.clientHeight + 1)).toBe(true); // nothing is cut off
    await expect(toast.getByTestId('toast-button-undo')).toBeInViewport();
  });
});

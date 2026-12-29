// OWN-D112 (R2-PROJECTS): the phase 3 criteria of data entry on the Projects screen; the rest of it is in e2e/r2-projects. The plan is built through the API on
// a database of its own; the page does every write under test. Today of the site is Friday 2026-12-04. Synthetic names only.
import type { Page } from '@playwright/test';
import { asRole, discardEdit, entryTest, expect, read, visit, write, writesOf } from '../support/entry.ts';

const test = entryTest('pe');
test.describe.configure({ mode: 'serial' });

interface Doc { id: string; version: number; title: string; lifecycle: string; groupId: string | null; goalIds: string[]; tags: string[]; health: string; startDate: string | null; sizeDays: number | null; epic: string | null; closure: { date: string; outcome: string } | null }
const cell = (page: Page, key: string, column: string) => page.getByTestId(`projects-cell-${key}-${column}`);
const edit = (page: Page, key: string, column: string, part = '') => page.getByTestId(`projects-edit-${key}-${column}${part === '' ? '' : `-${part}`}`);
const status = (page: Page, key: string) => page.getByTestId(`projects-status-${key}`);
const form = (page: Page, name: string, part: string) => page.getByTestId(`project-${name}form-${part}`);
const choose = async (page: Page, key: string, to: string) => { await status(page, key).click(); await page.getByTestId(`projects-status-${key}-option-${to}`).click(); };
const TABLE = '/projects?view=table';

let ids: Record<string, string> = {};
test.beforeAll(async ({ request, entrySite, bearer }) => {
  const add = <T = { id: string }>(path: string, data: Record<string, unknown>) => write<T>(request, entrySite, bearer, 'post', path, data);
  const group = await add('/groups', { name: 'Platform' });
  const goal = await add('/goals', { name: 'Modernise', outcome: 'Fewer legacy systems.', color: '#1f6feb' });
  const person = await add('/people', { name: 'Avery Able', kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }] });
  const alpha = await add('/projects', { key: 'alpha', title: 'Alpha', startDate: '2026-11-30', lifecycle: 'active', tags: ['core'] });
  await add('/projects/alpha/assignments', { personId: person.id, allocationPercent: 50 });
  await add('/projects/alpha/tasks', { name: 'Read the spec', effortDays: 5 });
  await add('/projects/alpha/tasks', { name: 'Build it', effortDays: 5 });
  await add('/projects/alpha/milestones', { name: 'Agreed', date: '2026-12-11' });
  await add('/projects/alpha/milestones', { name: 'Filing', kind: 'deadline', deadlineType: 'hard', date: '2027-01-29' });
  await add('/projects/alpha/waits', { name: 'Vendor approval', startDate: '2026-12-14', days: 3 });
  const beta = await add('/projects', { key: 'beta', title: 'Beta', startDate: '2026-12-07', sizeDays: 10, lifecycle: 'active' });
  await add('/projects/beta/assignments', { personId: person.id, allocationPercent: 50 });
  await add('/projects/beta/dependencies', { type: 'project', title: 'Feed is live', target: { projectId: alpha.id } });
  await add('/projects', { key: 'gamma', title: 'Gamma', startDate: '2026-11-02', lifecycle: 'active' });
  await add('/projects', { key: 'delta', title: 'Delta', lifecycle: 'proposed' });
  await add('/projects', { key: 'fair', title: 'Fair', type: 'event', startDate: '2026-12-07', finishDate: '2026-12-11', lifecycle: 'active' });
  await add('/projects', { key: 'done', title: 'Done', startDate: '2026-11-02', sizeDays: 5, lifecycle: 'complete', closure: { date: '2026-12-01', outcome: 'Delivered **early**.' } });
  ids = { group: group.id, goal: goal.id, alpha: alpha.id, beta: beta.id };
});

test.describe('New project (OWN-D112)', () => {
  test('S03-1 [e2e] New project: the key follows the title, the dry run says what is added, one create is sent, its page opens and it is in the plan', async ({ page, entrySite, request, bearer }) => {
    await visit(page, entrySite, '/projects', 'projects-ready');
    const sent = writesOf(page);
    await page.getByTestId('projects-button-new').click();
    await expect(form(page, 'new', 'title')).toBeFocused();
    await page.keyboard.type('Omega Test');
    await expect(form(page, 'new', 'key')).toHaveValue('omega-test');
    await form(page, 'new', 'startDate').fill('1/4/27');
    await form(page, 'new', 'groupId').selectOption({ label: 'Platform' });
    await page.getByRole('checkbox', { name: 'Modernise' }).check();
    await form(page, 'new', 'summary').fill('One line about it.');
    await expect(form(page, 'new', 'line')).toHaveText('It is added to the plan as Proposed. It has no End date yet: that is worked out once it has a start date, a Scope and people. No other End date moves.');
    expect(sent).toEqual([]);
    await form(page, 'new', 'save').click();
    await expect(page.getByTestId('project-header-title')).toHaveText('Omega Test');
    expect(new URL(page.url()).pathname).toBe('/projects/omega-test');
    await expect(page.getByTestId('toast-project-new')).toContainText('Project "Omega Test" created.');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: 'POST', path: '/projects', body: { title: 'Omega Test', key: 'omega-test', type: 'work', startDate: '2027-01-04', groupId: ids.group, goalIds: [ids.goal], summary: 'One line about it.' } });
    expect((await read<Doc>(request, entrySite, bearer, '/projects/omega-test')).lifecycle).toBe('proposed');
    await visit(page, entrySite, TABLE, 'projects-ready');
    await expect(status(page, 'omega-test')).toHaveText('Proposed');
    const rows = await page.locator('tr[data-testid^="projects-row-"]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-testid')));
    expect(rows.slice(-2)).toEqual(['projects-row-omega-test', 'projects-row-delta']); // by start date (OWN-D93), one with none after it
  });

  test('OWN-D174-AC-05 [e2e] the key proposed is free: a project in the trash and an archived one keep theirs; a typed key is left alone; the project can be made', async ({ page, entrySite, request, bearer }) => {
    const act = async (method: 'post' | 'delete', path: string, version: number) => {
      const answer = await request[method](`${entrySite.api.baseUrl}/api/v1${path}`, { headers: { authorization: `Bearer ${bearer}`, 'if-match': `"${version}"` }, ...(method === 'post' ? { data: { reason: 'Synthetic' } } : {}) });
      expect(answer.status()).toBe(200);
    };
    const trashed = await write<Doc>(request, entrySite, bearer, 'post', '/projects', { key: 'kept-trash', title: 'Kept Trash' });
    await act('delete', `/projects/${trashed.id}?reason=Synthetic`, trashed.version);
    const archived = await write<Doc>(request, entrySite, bearer, 'post', '/projects', { key: 'kept-archive', title: 'Kept Archive' });
    await act('post', `/projects/${archived.id}/archive`, archived.version);
    await visit(page, entrySite, '/projects', 'projects-ready');
    await page.getByTestId('projects-button-new').click();
    const [title, key] = [form(page, 'new', 'title'), form(page, 'new', 'key')];
    await expect(title).toBeFocused();
    await title.fill('Kept Archive');
    await expect(key).toHaveValue('kept-archive-2');
    await key.fill('kept-trash');
    await title.fill('Kept Trash');
    await expect(key).toHaveValue('kept-trash'); // typed: left alone, and the server has the last word
    await expect(form(page, 'new', 'error-key')).toContainText('already used');
    await expect(form(page, 'new', 'save')).toBeDisabled();
    await key.fill('');
    await title.fill('Kept Trash!');
    await expect(key).toHaveValue('kept-trash-2');
    await form(page, 'new', 'save').click();
    await expect(page).toHaveURL(/\/projects\/kept-trash-2$/);
  });

  test('OWN-D174-AC-06 [e2e] the keys in use cannot be read: the form opens all the same, a taken key is refused at its field, and what was typed stays', async ({ page, entrySite }) => {
    await visit(page, entrySite, '/projects', 'projects-ready');
    await page.route(/\/api\/v1\/projects\?.*previousKeys/, (route) => route.abort());
    await page.getByTestId('projects-button-new').click();
    await form(page, 'new', 'title').fill('Alpha?');
    await form(page, 'new', 'summary').fill('Kept.');
    await expect(form(page, 'new', 'key')).toHaveValue('alpha');
    await expect(form(page, 'new', 'error-key')).toContainText('This key is already used by another project');
    await expect(form(page, 'new', 'title')).toHaveValue('Alpha?');
    await expect(form(page, 'new', 'summary')).toHaveValue('Kept.');
    await form(page, 'new', 'key').fill('alpha-asks');
    await expect(form(page, 'new', 'save')).toBeEnabled();
  });

  test('S03-2 [e2e] a key that is taken is said under the field and Save stays off; Enter sends nothing; a free key turns it on; Cancel asks before it drops the input', async ({ page, entrySite }) => {
    await visit(page, entrySite, '/projects', 'projects-ready');
    const sent = writesOf(page);
    await page.getByTestId('projects-button-new').click();
    await form(page, 'new', 'title').fill('Something New');
    await form(page, 'new', 'key').fill('alpha');
    await expect(form(page, 'new', 'error-key')).toContainText('This key is already used by another project');
    await expect(form(page, 'new', 'save')).toBeDisabled();
    await form(page, 'new', 'key').press('Enter');
    await form(page, 'new', 'title').fill('Something Newer');
    await expect(form(page, 'new', 'key')).toHaveValue('alpha'); // typed: it no longer follows the title
    await form(page, 'new', 'key').fill('something-new');
    await expect(form(page, 'new', 'line')).toContainText('added to the plan');
    await expect(form(page, 'new', 'error-key')).toHaveCount(0);
    await expect(form(page, 'new', 'save')).toBeEnabled();
    await form(page, 'new', 'title').fill('ALPHA'); // the plan name of another plan project
    await expect(form(page, 'new', 'error-title')).toContainText('Another plan project has the same plan name.');
    await expect(form(page, 'new', 'save')).toBeDisabled();
    await form(page, 'new', 'cancel').click();
    await discardEdit(page);
    await expect(page.getByTestId('dialog-project-new')).toBeHidden();
    await expect(page.getByTestId('projects-button-new')).toBeFocused();
    expect(sent).toEqual([]);
  });
});

test.describe('Status, closure and Delete (OWN-D112)', () => {
  test('S03-6 [e2e] Complete with an outcome and a future date: the warning is shown before and after the save, and the project leaves the plan', async ({ page, entrySite, request, bearer }) => {
    await visit(page, entrySite, TABLE, 'projects-ready');
    await choose(page, 'gamma', 'complete');
    await expect(form(page, 'status', 'date')).toHaveValue('12/4/26'); // today, until it is changed
    await form(page, 'status', 'date').fill('10/30/26');
    await form(page, 'status', 'save').click();
    await expect(form(page, 'status', 'error-date')).toContainText('The project starts on 11/2/26');
    await form(page, 'status', 'date').fill('12/18/26');
    await form(page, 'status', 'outcome').fill('Handed over.');
    await expect(form(page, 'status', 'effect')).toContainText('The closure date is in the future.');
    await form(page, 'status', 'save').click();
    await expect(page.getByTestId('toast-project-status')).toContainText('Gamma is now Complete. The closure date is in the future.');
    await expect(page.getByTestId('projects-row-gamma')).toHaveCount(0);
    await expect(page.locator('.projects-heading')).toBeFocused(); // the row and its menu are gone
    expect((await read<Doc>(request, entrySite, bearer, '/projects/gamma')).closure).toMatchObject({ date: '2026-12-18', outcome: 'Handed over.' });
  });

  test('P03-AC-21 [e2e] complete with date and outcome, reopen, and Delete with its pre-flight: what the project holds and who waits on it; one soft delete that can be undone', async ({ page, entrySite, request, bearer }) => {
    await visit(page, entrySite, TABLE, 'projects-ready');
    const sent = writesOf(page);
    await choose(page, 'alpha', 'complete');
    await expect(form(page, 'status', 'effect')).toContainText('Still open: 2 tasks not done ("Read the spec", "Build it"), 1 milestone not done ("Agreed") and 1 wait that ends after the closure date ("Vendor approval").');
    // R3-FLUENT (UI-706): what waits on it is ticked, its tasks are not; here nothing follows
    const waiting = form(page, 'status', 'dependencies').getByRole('checkbox', { name: 'Feed is live (Beta)' });
    await expect(waiting).toBeChecked();
    await waiting.uncheck();
    await expect(form(page, 'status', 'tasks').getByRole('checkbox', { checked: true })).toHaveCount(0);
    await form(page, 'status', 'outcome').fill('Shipped.');
    await form(page, 'status', 'save').click();
    await expect(page.getByTestId('projects-row-alpha')).toHaveCount(0);
    expect(sent[0]?.body).toEqual({ lifecycle: 'complete', closure: { date: '2026-12-04', outcome: 'Shipped.' } });

    await page.getByTestId('projects-input-closed').click();
    await choose(page, 'alpha', 'active');
    await expect(page.getByRole('heading', { name: 'Reopen project' })).toBeVisible();
    await expect(form(page, 'status', 'effect')).toContainText('The closure date it has now (12/4/26) and its outcome note would be removed.');
    await form(page, 'status', 'save').click();
    await expect(status(page, 'alpha')).toHaveText('Active');
    expect((await read<Doc>(request, entrySite, bearer, '/projects/alpha')).closure).toBeNull();

    await page.getByTestId('projects-delete-alpha').click();
    const dialog = page.getByTestId('dialog-project-delete');
    await expect(dialog).toContainText('Delete the project Alpha (alpha)?');
    await expect(form(page, 'delete', 'holds')).toHaveText('Deleted with it: 2 tasks, 1 milestone, 1 deadline, 1 wait and 1 person on it.');
    await expect(form(page, 'delete', 'effect')).toContainText('1 open dependency of another project waits on this project: Beta ("Feed is live").');
    await expect(form(page, 'delete', 'effect')).toContainText('Avery Able');
    await expect(form(page, 'delete', 'cancel')).toBeFocused();
    await page.keyboard.press('Enter'); // on Cancel: nothing is deleted
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId('projects-delete-alpha')).toBeFocused();
    expect(sent).toHaveLength(2);
    await page.getByTestId('projects-delete-alpha').click();
    const answered = page.waitForResponse((response) => response.request().method() === 'DELETE');
    await form(page, 'delete', 'confirm').click();
    const changeSetId = ((await (await answered).json()) as { changeSetId: string }).changeSetId;
    await expect(page.getByTestId('toast-project-delete')).toContainText('Project "Alpha" deleted. It can be restored in Settings, under Trash.');
    await expect(page.getByTestId('projects-row-alpha')).toHaveCount(0);
    expect(sent[2]).toMatchObject({ method: 'DELETE', path: `/projects/${ids.alpha}` });
    expect(sent[2]?.ifMatch).toMatch(/^"\d+"$/);
    await write(request, entrySite, bearer, 'post', `/changes/${changeSetId}/undo`, { reason: 'Put Alpha back for the next test.' });
    expect((await read<Doc>(request, entrySite, bearer, '/projects/alpha')).title).toBe('Alpha');
  });

  test('P03-AC-28 [e2e] the closure of a closed project: the owner and a planner edit it in the expanded card, the date required and the note clearable; a contributor and a viewer read it', async ({ page, entrySite }) => {
    const card = '/projects?closed=1&open=done';
    await visit(page, entrySite, card, 'projects-ready');
    const sent = writesOf(page);
    const closure = page.getByTestId('projects-peek-closure-done');
    await expect(closure).toContainText('Complete on 12/1/26');
    await expect(closure.locator('strong')).toHaveText('early');
    await page.getByTestId('projects-closure-done').click();
    await form(page, 'closure', 'date').fill('');
    await form(page, 'closure', 'save').click();
    await expect(form(page, 'closure', 'error-date')).toBeVisible();
    await form(page, 'closure', 'date').fill('12/2/26');
    await expect(form(page, 'closure', 'preview')).toContainText('End date 12/1/26 → 12/2/26.');
    await form(page, 'closure', 'save').click();
    await expect(closure).toContainText('Complete on 12/2/26');
    await page.getByTestId('projects-closure-done').click();
    await form(page, 'closure', 'outcome').fill('');
    await form(page, 'closure', 'save').click();
    await expect(closure.locator('strong')).toHaveCount(0);
    expect(sent.map((one) => one.body)).toEqual([{ closure: { date: '2026-12-02' } }, { closure: { outcome: null } }]);
    expect(sent.every((one) => /^"\d+"$/.test(one.ifMatch ?? ''))).toBe(true);
    for (const [role, buttons] of [['planner', 1], ['contributor', 0], ['viewer', 0]] as const) {
      await page.unroute('**/api/v1/auth/session');
      await asRole(page, role);
      await page.goto(`${entrySite.api.baseUrl}${card}`);
      await expect(closure, role).toContainText('Complete on 12/2/26');
      await expect(closure.getByRole('button'), role).toHaveCount(buttons);
    }
  });
});

test.describe('Cells and bulk edit (OWN-D112)', () => {
  // the bulk edit below meets a project that was renamed and is in the group already
  test.beforeAll(async ({ request, entrySite, bearer }) => {
    const now = await read<Doc>(request, entrySite, bearer, '/projects/beta');
    await write(request, entrySite, bearer, 'patch', '/projects/beta', { title: 'Beta Renamed', groupId: ids.group, reason: 'Synthetic.' }, now.version);
  });

  test('S03-5 [e2e] a start date changed elsewhere meanwhile: the cell shows both values and offers Keep mine and Take theirs', async ({ page, entrySite, request, bearer }) => {
    const elsewhere = async (startDate: string) => { const now = await read<Doc>(request, entrySite, bearer, '/projects/alpha'); await write(request, entrySite, bearer, 'patch', '/projects/alpha', { startDate, reason: 'Synthetic.' }, now.version); };
    await visit(page, entrySite, TABLE, 'projects-ready');
    await edit(page, 'alpha', 'start').click();
    await edit(page, 'alpha', 'start', 'input').fill('12/21/26');
    await elsewhere('2026-12-15');
    await edit(page, 'alpha', 'start', 'save').click();
    await expect(edit(page, 'alpha', 'start', 'conflict')).toContainText('It is now 12/15/26.');
    await expect(edit(page, 'alpha', 'start', 'mine')).toContainText('12/21/26');
    await edit(page, 'alpha', 'start', 'reload').click(); // Take theirs
    await expect(cell(page, 'alpha', 'start')).toHaveText('12/15/26');
    await edit(page, 'alpha', 'start').click();
    await edit(page, 'alpha', 'start', 'input').fill('12/21/26');
    await elsewhere('2026-12-16');
    await edit(page, 'alpha', 'start', 'save').click();
    await edit(page, 'alpha', 'start', 'keep').click();
    await expect(cell(page, 'alpha', 'start')).toHaveText('12/21/26');
  });

  test('P03-AC-19 [e2e] bulk edit of two selected projects (group, tags, status) is one change set through changes.apply with one optional reason; what a filter hides is not changed', async ({ page, entrySite, request, bearer }) => {
    await visit(page, entrySite, TABLE, 'projects-ready');
    const sent = writesOf(page);
    await expect(page.getByTestId('projects-bulkbar')).toHaveCount(0);
    await page.getByTestId('projects-select-alpha').check();
    await page.getByTestId('projects-select-beta').focus();
    await page.keyboard.press('Space');
    await page.getByTestId('projects-select-fair').check();
    await expect(page.getByTestId('projects-bulkbar-count')).toHaveText('3 projects selected');
    await page.getByTestId('filter-input-q').fill('a'); // Alpha, Beta and Fair stay
    await page.getByTestId('projects-select-fair').uncheck();
    await expect(page.getByTestId('projects-bulkbar-count')).toHaveText('2 projects selected');
    await page.getByTestId('projects-bulkbar-edit').click();
    await expect(page.getByTestId('projects-bulkform-names')).toHaveText('Beta Renamed, Alpha');
    await page.getByTestId('projects-bulkform-save').click();
    await expect(page.getByTestId('projects-bulkform-error-groupId')).toContainText('Nothing would change.');
    await page.getByTestId('projects-bulkform-groupId').selectOption({ label: 'Platform' }); // Beta has it already
    await page.getByTestId('projects-bulkform-addTags').fill('Q1, infra');
    await page.getByTestId('projects-bulkform-lifecycle').selectOption('paused');
    await page.getByTestId('projects-bulkform-reason').fill('Waiting for the vendor.');
    await page.getByTestId('projects-bulkform-save').click();
    await expect(page.getByTestId('toast-projects-bulk')).toContainText('2 projects changed.');
    await expect(page.getByTestId('projects-bulkbar')).toHaveCount(0);
    await expect(status(page, 'alpha')).toHaveText('Paused');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: 'POST', path: '/changes' });
    const body = sent[0]?.body as { reason: string; operations: { id: string; expectedVersion: number; data: Record<string, unknown> }[] };
    expect(body.reason).toBe('Waiting for the vendor.');
    expect(body.operations.map((op) => [op.id, op.data])).toEqual([[ids.beta, { tags: ['q1', 'infra'], lifecycle: 'paused' }], [ids.alpha, { groupId: ids.group, tags: ['core', 'q1', 'infra'], lifecycle: 'paused' }]]);
    expect(body.operations.every((op) => Number.isInteger(op.expectedVersion))).toBe(true);
    expect((await read<Doc>(request, entrySite, bearer, '/projects/alpha')).tags).toEqual(['core', 'q1', 'infra']);
  });

  test('OWN-D173-AC-11 [e2e] the list of a new filter was asked for before the save and is answered after it: the page reads it again and shows what was saved', async ({ page, entrySite, request, bearer }) => {
    const now = await read<Doc>(request, entrySite, bearer, '/projects/alpha');
    if (now.lifecycle !== 'active') await write(request, entrySite, bearer, 'patch', '/projects/alpha', { lifecycle: 'active', reason: 'Synthetic.' }, now.version);
    await visit(page, entrySite, TABLE, 'projects-ready');
    let saved = (): void => undefined;
    const save = new Promise<void>((resolve) => { saved = resolve; });
    let asked = 0;
    let inHand = false; // the old list, answered by the server
    await page.route((url) => url.pathname === '/api/v1/plan/projects' && url.searchParams.get('q') === 'a', async (route) => {
      asked += 1;
      const first = asked === 1;
      const answer = await route.fetch(); // the first one: the list as it was before the save
      if (first) { inHand = true; await save; }
      await route.fulfill({ response: answer }).catch(() => undefined); // the page may not want it any more
    });
    await page.getByTestId('projects-select-alpha').check();
    const old = page.waitForRequest((one) => one.url().includes('/plan/projects?q=a'));
    await page.getByTestId('filter-input-q').fill('a');
    await old;
    await expect.poll(() => inHand).toBe(true);
    await page.getByTestId('projects-bulkbar-edit').click();
    await page.getByTestId('projects-bulkform-lifecycle').selectOption('paused');
    const answered = page.waitForResponse((one) => one.request().method() === 'POST' && new URL(one.url()).pathname === '/api/v1/changes');
    await page.getByTestId('projects-bulkform-save').click();
    await answered;
    await expect(page.getByTestId('toast-projects-bulk')).toBeVisible(); // the save is told and the page is read again
    saved();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await expect(status(page, 'alpha')).toHaveText('Paused');
  });

  test('OWN-D173-AC-14 [e2e] Clear all right after a text was typed, on a slow computer: the box is empty and the list is whole', async ({ page, entrySite }) => {
    await visit(page, entrySite, `${TABLE}&goal=${ids.goal}`, 'projects-ready');
    const clear = page.getByTestId('filter-button-clear');
    const at = await clear.boundingBox();
    if (!at) throw new Error('Clear all is not on the page');
    const slow = await page.context().newCDPSession(page);
    await slow.send('Emulation.setCPUThrottlingRate', { rate: 20 });
    await page.getByTestId('filter-input-q').focus();
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
    await Promise.all([page.keyboard.press('b'), page.mouse.down(), page.mouse.up()]);
    await expect(clear).toHaveCount(0);
    await expect(page.getByTestId('filter-input-q')).toHaveValue('');
    await expect(page).not.toHaveURL(/[?&](q|goal)=/);
  });
});

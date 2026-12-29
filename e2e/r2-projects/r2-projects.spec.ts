// OWN-D112 (2026-12-26, slice R2-PROJECTS): data entry on the Projects screen: New project, the status menu with its dialogs, the closure, Delete with its
// pre-flight, cells edited in place and the bulk edit; what of it Home has; what a role that may not write sees. The plan is built through the API on a
// database of its own; the page does every write under test. Today of the site is Friday 2026-12-04. Synthetic names only. The tests that carry the ids of phase 3
// (S03-1, -2, -5, -6, P03-AC-19, -21, -28) are in e2e/p03-projects-entry.
import type { Page } from '@playwright/test';
import { asRole, discardEdit, entryTest, expect, expectNoSeriousViolations, problem, read, visit, write, writesOf } from '../support/entry.ts';

const test = entryTest('rp');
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
  await add('/projects', { key: 'delta', title: 'Delta', lifecycle: 'proposed' });
  await add('/projects', { key: 'fair', title: 'Fair', type: 'event', startDate: '2026-12-07', finishDate: '2026-12-11', lifecycle: 'active' });
  await add('/projects', { key: 'omega-test', title: 'Omega Test', startDate: '2027-01-04', lifecycle: 'proposed' });
  await add('/projects', { key: 'done', title: 'Done', startDate: '2026-11-02', sizeDays: 5, lifecycle: 'complete', closure: { date: '2026-12-01', outcome: 'Delivered **early**.' } });
  ids = { group: group.id, goal: goal.id, alpha: alpha.id, beta: beta.id };
});

test.describe('New project (OWN-D112)', () => {
  test('OWN-D112 [e2e] an event needs both dates; a refused create keeps the input', async ({ page, entrySite }) => {
    await visit(page, entrySite, '/projects', 'projects-ready');
    await page.getByTestId('projects-button-new').focus();
    await page.keyboard.press('Enter');
    await form(page, 'new', 'title').fill('Winter Fair');
    await expect(form(page, 'new', 'finishDate')).toHaveCount(0);
    await form(page, 'new', 'type').selectOption('event');
    await form(page, 'new', 'startDate').fill('12/14/26');
    await form(page, 'new', 'finishDate').fill('12/10/26');
    await form(page, 'new', 'save').click();
    await expect(form(page, 'new', 'error-finishDate')).toHaveText('End date is before start');
    await form(page, 'new', 'finishDate').fill('12/16/26');
    await expect(form(page, 'new', 'line')).toContainText('Its End date is 12/16/26, as entered.');
    await page.route('**/api/v1/projects', (route) => (route.request().method() === 'POST' ? route.fulfill(problem(403, 'forbidden')) : route.fallback()));
    await form(page, 'new', 'save').click();
    await expect(form(page, 'new', 'error')).toHaveText('You do not have permission to change this project.');
    await expect(form(page, 'new', 'title')).toHaveValue('Winter Fair');
  });
});

test.describe('Status, closure and Delete (OWN-D112)', () => {
  test('OWN-D112 [e2e] the status menu of a row lists what the rules allow; Pause says what it does before the save, then writes once with If-Match; Resume from the card by keyboard', async ({ page, entrySite, request, bearer }) => {
    await visit(page, entrySite, TABLE, 'projects-ready');
    const sent = writesOf(page);
    await status(page, 'beta').click();
    await expect(page.getByTestId('projects-status-beta-menu').getByRole('menuitemradio')).toHaveText(['Active', 'Paused', 'Complete', 'Deferred', 'Cancelled']);
    await page.getByTestId('projects-status-beta-option-paused').click();
    await expect(page.getByTestId('dialog-project-statuschange')).toContainText('it loads no one while it is paused');
    await expect(form(page, 'status', 'effect')).toContainText('Total load changes for 1 person: Avery Able');
    expect(sent).toEqual([]);
    await form(page, 'status', 'save').click();
    await expect(page.getByTestId('toast-project-status')).toContainText('Beta is now Paused.');
    await expect(status(page, 'beta')).toHaveText('Paused');
    await expect(status(page, 'beta')).toBeFocused();
    expect(new URL(page.url()).pathname).toBe('/projects'); // the row's own click did not open the project
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: 'PATCH', path: `/projects/${ids.beta}`, body: { lifecycle: 'paused' } });
    expect(sent[0]?.ifMatch).toMatch(/^"\d+"$/);

    await visit(page, entrySite, '/projects', 'projects-ready');
    await status(page, 'beta').focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowUp'); // Paused is current; Active is above it
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Resume project' })).toBeVisible();
    await expect(form(page, 'status', 'effect')).toContainText('End date');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('dialog-project-statuschange')).toBeHidden();
    await expect(status(page, 'beta')).toBeFocused();
    await choose(page, 'beta', 'active');
    await form(page, 'status', 'save').click();
    await expect(status(page, 'beta')).toHaveText('Active');
    expect((await read<Doc>(request, entrySite, bearer, '/projects/beta')).lifecycle).toBe('active');
  });

  test('OWN-D112 [e2e] a status saved over a newer version is refused: the input is kept, and a second save goes through on the latest version', async ({ page, entrySite, request, bearer }) => {
    await visit(page, entrySite, TABLE, 'projects-ready');
    await choose(page, 'delta', 'deferred');
    await form(page, 'status', 'outcome').fill('No budget this year.');
    const now = await read<Doc>(request, entrySite, bearer, '/projects/delta');
    await write(request, entrySite, bearer, 'patch', '/projects/delta', { summary: 'Changed elsewhere.', reason: 'Synthetic.' }, now.version);
    await form(page, 'status', 'save').click();
    await expect(form(page, 'status', 'error')).toContainText('What you entered is kept.');
    await expect(form(page, 'status', 'outcome')).toHaveValue('No budget this year.');
    await form(page, 'status', 'save').click();
    await expect(page.getByTestId('toast-project-status')).toContainText('Delta is now Deferred.');
    expect((await read<Doc>(request, entrySite, bearer, '/projects/delta')).closure?.outcome).toBe('No budget this year.');
  });
});

test.describe('Cells and bulk edit (OWN-D112)', () => {
  test('OWN-D112 [e2e] cells: group, Scope with the End date before the save, health, tags, Epic and title; one PATCH each with only that field; what is calculated or comes from the tasks is not editable', async ({ page, entrySite, request, bearer }) => {
    await visit(page, entrySite, `${TABLE}&cols=title,group,goals,health,start,end,scope,remaining,refs,tags`, 'projects-ready');
    const sent = writesOf(page);
    await edit(page, 'beta', 'group').click();
    await edit(page, 'beta', 'group', 'input').selectOption({ label: 'Platform' });
    await edit(page, 'beta', 'group', 'save').click();
    await expect(cell(page, 'beta', 'group')).toHaveText('Platform');
    await expect(edit(page, 'beta', 'group')).toBeFocused();
    await edit(page, 'beta', 'scope').focus();
    await page.keyboard.press('Enter');
    await edit(page, 'beta', 'scope', 'input').fill('5');
    await expect(edit(page, 'beta', 'scope', 'preview')).toContainText('End date');
    await page.keyboard.press('Enter');
    await expect(cell(page, 'beta', 'scope')).toContainText('5 d');
    await edit(page, 'beta', 'health').click();
    await edit(page, 'beta', 'health', 'input').selectOption('at-risk');
    await page.keyboard.press('Enter');
    await expect(cell(page, 'beta', 'health')).toHaveText('At risk');
    await edit(page, 'beta', 'goals').click();
    await edit(page, 'beta', 'goals', 'editor').getByText('Modernise').click(); // the label's text: the row is not opened
    await edit(page, 'beta', 'goals', 'save').click();
    await expect(cell(page, 'beta', 'goals')).toHaveText('Modernise');
    await edit(page, 'beta', 'refs').click();
    await edit(page, 'beta', 'refs', 'input').fill('key-12062');
    await page.keyboard.press('Enter');
    await expect(cell(page, 'beta', 'refs')).toHaveText('KEY-12062');
    await edit(page, 'beta', 'tags').click();
    await edit(page, 'beta', 'tags', 'input').fill('Thrown away');
    await page.keyboard.press('Escape');
    await discardEdit(page);
    await edit(page, 'beta', 'title').click();
    await edit(page, 'beta', 'title', 'input').fill('Beta Renamed');
    await page.keyboard.press('Enter');
    await expect(cell(page, 'beta', 'title').getByRole('link')).toHaveText('Beta Renamed');
    expect(sent.map((one) => one.body)).toEqual([{ groupId: ids.group }, { sizeDays: 5 }, { health: 'at-risk' }, { goalIds: [ids.goal] }, { epic: 'KEY-12062' }, { title: 'Beta Renamed' }]);
    expect(sent.every((one) => one.method === 'PATCH' && /^"\d+"$/.test(one.ifMatch ?? ''))).toBe(true);
    expect(new URL(page.url()).pathname).toBe('/projects');
    for (const column of ['scope', 'remaining', 'end']) await expect(edit(page, 'alpha', column)).toHaveCount(0); // from the tasks; calculated
    for (const column of ['scope', 'remaining']) await expect(edit(page, 'fair', column)).toHaveCount(0); // an event
    await expect(edit(page, 'fair', 'end')).toHaveText('12/11/26');
    expect((await read<Doc>(request, entrySite, bearer, '/projects/beta')).tags).toEqual([]);
  });

  test('OWN-D112 [e2e] a proposed project reads Proposed in the table and Active once it is activated', async ({ page, entrySite }) => {
    await visit(page, entrySite, TABLE, 'projects-ready');
    await expect(status(page, 'omega-test')).toHaveText('Proposed');
    await choose(page, 'omega-test', 'active');
    await expect(page.getByRole('heading', { name: 'Activate project' })).toBeVisible();
    await form(page, 'status', 'save').click();
    await expect(status(page, 'omega-test')).toHaveText('Active');
  });

  test('OWN-D112 [e2e] a changed cell is not lost when the view changes: another layout, grouping or filter asks first (OWN-D71)', async ({ page, entrySite }) => {
    await visit(page, entrySite, TABLE, 'projects-ready');
    await edit(page, 'beta', 'title').click();
    await edit(page, 'beta', 'title', 'input').fill('Half typed');
    await page.getByTestId('projects-view-cards').click();
    await page.getByTestId('dialog-unsaved-keep').click();
    await expect(edit(page, 'beta', 'title', 'input')).toHaveValue('Half typed');
    await expect(edit(page, 'beta', 'title', 'input')).toBeFocused();
    await page.getByTestId('projects-select-groupby').selectOption('group');
    await page.getByTestId('dialog-unsaved-keep').click();
    await expect(page.getByTestId('projects-select-groupby')).toHaveValue('none');
    await page.getByTestId('projects-view-cards').click();
    await discardEdit(page);
    await expect(page.getByTestId('projects-card-beta')).toBeVisible();
    await expect(page.getByTestId('projects-card-link-beta')).toHaveText('Beta Renamed');
  });

  test('OWN-D112 [e2e] a new start date says what goes with it before the save, may leave it, and says after it what moved', async ({ page, entrySite, request, bearer }) => {
    await visit(page, entrySite, TABLE, 'projects-ready');
    await edit(page, 'alpha', 'start').click();
    await edit(page, 'alpha', 'start', 'input').fill('+1w');
    await expect(edit(page, 'alpha', 'start', 'carry-notice')).toContainText('Moves with the start, 5 working days later: milestone 12/11/26 → 12/18/26; wait 12/14/26 → 12/21/26.');
    await edit(page, 'alpha', 'start', 'carry').click();
    await expect(edit(page, 'alpha', 'start', 'carry-notice')).toContainText('Only the start date changes.');
    await edit(page, 'alpha', 'start', 'save').click();
    await expect(page.getByTestId('toast-startdate')).toContainText('Start date saved. The milestones and waits were not moved.');
    await expect(cell(page, 'alpha', 'start')).toHaveText('12/7/26');
    await edit(page, 'alpha', 'start').click();
    await edit(page, 'alpha', 'start', 'input').fill('12/14/26');
    await edit(page, 'alpha', 'start', 'input').press('Enter');
    await expect(page.getByTestId('toast-startdate').last()).toContainText('1 milestone and 1 wait moved by 5 working days.');
    const plan = await read<{ milestones: { name: string; date: string }[] }>(request, entrySite, bearer, '/projects/alpha?expand=milestones');
    expect(plan.milestones.find((one) => one.name === 'Agreed')?.date).toBe('2026-12-18');
  });

  test('OWN-D112 [e2e] a bulk edit over a newer version changes nothing, names the project and keeps the form; the second save goes through', async ({ page, entrySite, request, bearer }) => {
    await visit(page, entrySite, TABLE, 'projects-ready');
    await page.getByTestId('projects-select-all').check();
    await expect(page.getByTestId('projects-bulkbar-count')).toHaveText('4 projects selected');
    await page.getByTestId('projects-bulkbar-edit').click();
    await page.getByTestId('projects-bulkform-health').selectOption('off-track');
    const now = await read<Doc>(request, entrySite, bearer, '/projects/fair');
    await write(request, entrySite, bearer, 'patch', '/projects/fair', { summary: 'Changed elsewhere.', reason: 'Synthetic.' }, now.version);
    await page.getByTestId('projects-bulkform-save').click();
    await expect(page.getByTestId('projects-bulkform-error')).toContainText('Someone changed "Fair"');
    expect((await read<Doc>(request, entrySite, bearer, '/projects/alpha')).health).toBe('on-track'); // all or nothing
    await expect(page.getByTestId('projects-bulkform-health')).toHaveValue('off-track');
    await page.getByTestId('projects-bulkform-save').click();
    await expect(page.getByTestId('toast-projects-bulk')).toContainText('4 projects changed.');
    expect((await read<Doc>(request, entrySite, bearer, '/projects/fair')).health).toBe('off-track');
  });
});

test.describe('Home, roles and widths (OWN-D112)', () => {
  // paused, so that Home has a project to make active
  test.beforeAll(async ({ request, entrySite, bearer }) => {
    const now = await read<Doc>(request, entrySite, bearer, '/projects/beta');
    await write(request, entrySite, bearer, 'patch', '/projects/beta', { lifecycle: 'paused', reason: 'Synthetic.' }, now.version);
  });

  test('OWN-D112 [e2e] on an empty plan Projects, Home, the Roadmap and Quarters offer New project in their empty state (UI-926 Entry); a viewer is not offered it', async ({ page, emptySite }) => {
    const empty = [['/projects', 'projects'], ['/', 'projects'], ['/roadmap', 'roadmap'], ['/quarters', 'quarters']] as const;
    for (const [path, area] of empty) {
      await visit(page, emptySite, path, `state-empty-${area}`);
      await page.getByTestId(`${area}-empty-new`).click();
      await form(page, 'new', 'title').fill('Not saved');
      await page.keyboard.press('Escape');
      await discardEdit(page); // each of these pages has the question
      await expect(page.getByTestId('dialog-project-new'), path).toBeHidden();
      await expect(page.getByTestId(`${area}-empty-new`), path).toBeFocused();
    }
    await asRole(page, 'viewer');
    for (const [path, area] of empty) {
      await page.goto(`${emptySite.api.baseUrl}${path}`);
      await expect(page.getByTestId(`state-empty-${area}`), path).toBeVisible();
      await expect(page.getByRole('button', { name: 'New project' }), path).toHaveCount(0);
    }
  });

  test('OWN-D112 [e2e] Home has New project, the status menu and the cells; no selection, no Delete; the Legacy view keeps its seven columns', async ({ page, entrySite }) => {
    await visit(page, entrySite, '/?view=table&when=month', 'projects-ready');
    await expect(page.getByTestId('projects-button-new')).toBeVisible();
    await expect(status(page, 'beta')).toBeVisible();
    await expect(edit(page, 'beta', 'start')).toBeVisible();
    await expect(page.locator('[data-testid^="projects-select-"][type="checkbox"], [data-testid^="projects-delete-"]')).toHaveCount(0);
    await choose(page, 'beta', 'active');
    await form(page, 'status', 'save').click();
    await expect(status(page, 'beta')).toHaveText('At risk'); // the Status column's own word for an active project that is off track
    await visit(page, entrySite, '/?when=month&open=beta', 'projects-ready');
    await expect(page.getByTestId('projects-open-beta')).toBeVisible();
    await expect(page.locator('[data-testid^="projects-delete-"]')).toHaveCount(0);
    await visit(page, entrySite, `${TABLE}&preset=legacy`, 'projects-ready');
    await expect(page.getByTestId('projects-table').getByRole('columnheader')).toHaveCount(7);
    await expect(status(page, 'beta')).toBeVisible();
  });

  test('OWN-D112 [e2e] a planner has everything but Delete; a contributor and a viewer see no control', async ({ page, entrySite }) => {
    await asRole(page, 'planner');
    await visit(page, entrySite, TABLE, 'projects-ready');
    await expect(page.getByTestId('projects-select-beta')).toBeVisible();
    await expect(page.locator('[data-testid^="projects-delete-"]')).toHaveCount(0);
    for (const role of ['contributor', 'viewer']) {
      await page.unroute('**/api/v1/auth/session');
      await asRole(page, role);
      for (const path of [TABLE, '/projects?open=beta', '/']) {
        await page.goto(`${entrySite.api.baseUrl}${path}`);
        await expect(page.getByTestId('projects-ready')).toBeAttached();
        await expect(page.locator('[data-testid^="projects-status-"], [data-testid^="projects-edit-"], [data-testid^="projects-select-"][type="checkbox"], [data-testid^="projects-delete-"], [data-testid="projects-button-new"]'), `${role} ${path}`).toHaveCount(0);
      }
    }
  });

  for (const width of [1440, 900, 390]) {
    test(`OWN-D112 [e2e] axe at ${width} px: the table with a cell in edit and a selection, the cards, and each dialog; no sideways scroll of the page`, async ({ page, entrySite }, info) => {
      await page.setViewportSize({ width, height: 900 });
      const check = async (name: string) => {
        const wide = await page.locator('html').evaluate((node) => (node as unknown as { scrollWidth: number; clientWidth: number }).scrollWidth - (node as unknown as { clientWidth: number }).clientWidth);
        expect(wide, name).toBeLessThanOrEqual(0);
        await info.attach(`${name}-${width}`, { body: await page.screenshot({ path: info.outputPath(`${name}-${width}.png`) }), contentType: 'image/png' });
        await expectNoSeriousViolations(page, `${name} at ${width} px`);
      };
      await visit(page, entrySite, TABLE, 'projects-ready');
      await page.getByTestId('projects-select-beta').check();
      await edit(page, 'beta', 'start').click();
      await edit(page, 'beta', 'start', 'input').fill('+1w');
      await expect(edit(page, 'beta', 'start', 'carry-notice')).not.toBeEmpty();
      await check('table');
      await edit(page, 'beta', 'start', 'cancel').click();
      await discardEdit(page);
      await page.getByTestId('projects-bulkbar-edit').click();
      await check('bulk');
      await page.keyboard.press('Escape');
      await page.getByTestId('projects-delete-beta').click();
      await expect(form(page, 'delete', 'effect')).toContainText('No other End date moves.');
      await check('delete');
      await page.keyboard.press('Escape');
      await choose(page, 'beta', 'complete');
      await form(page, 'status', 'date').fill('1/29/27');
      await expect(form(page, 'status', 'effect').getByRole('listitem').first()).toBeVisible();
      await check('status');
      await page.keyboard.press('Escape');
      await discardEdit(page);
      await visit(page, entrySite, '/projects?closed=1&open=done', 'projects-ready');
      await page.getByTestId('projects-card-done').scrollIntoViewIfNeeded(); // a card's body is read when it comes near the window (UC-44)
      await expect(page.getByTestId('projects-closure-done')).toBeVisible();
      await check('cards');
      await page.getByTestId('projects-button-new').click();
      await form(page, 'new', 'title').fill('Wide Test');
      await expect(form(page, 'new', 'line')).toContainText('added to the plan');
      await check('new');
    });
  }
});

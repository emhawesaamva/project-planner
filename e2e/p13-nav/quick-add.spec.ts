// R3-NAV (OWN-D147, UI-135): quick add. "+ Add" in the header and the key N open "Add…": Project, Milestone, Task. The dialogs are the ones of the
// Projects screen and of the project page, so these tests check where they are opened from, what they are given and what comes after the save; the
// rules of the forms themselves are tested with the pages. A database of its own; synthetic names only.
import type { Page } from '@playwright/test';
import { asRole, discardEdit, entryTest, expect, expectNoSeriousViolations, read, visit, write, writesOf } from '../support/entry.ts';

import { emptyPlan } from './fresh-plan.ts';

const test = entryTest('nvq');
test.describe.configure({ mode: 'serial' });

interface Doc { id: string; version: number; key: string; name?: string; title?: string }
const addButton = (page: Page) => page.getByTestId('shell-button-add');
const chooser = (page: Page) => page.getByTestId('dialog-quickadd');
const picker = (page: Page) => page.getByTestId('shell-add-projects');
const options = (page: Page) => picker(page).locator('option');
const toast = (page: Page, id: string) => page.getByTestId(id).last();

test.beforeAll(async ({ request, entrySite, bearer }) => {
  await emptyPlan(entrySite); // the tests add to the plan: a second group on the same worker, or a repeat, starts from the same four projects
  const add = (body: Record<string, unknown>) => write<Doc>(request, entrySite, bearer, 'post', '/projects', body);
  await add({ key: 'nvq-base', title: 'Meadow Mowing', lifecycle: 'active', startDate: '2027-03-01', sizeDays: 10 });
  await add({ key: 'nvq-other', title: 'Hedge Laying', lifecycle: 'proposed' });
  await add({ key: 'nvq-event', title: 'Open Day', type: 'event', lifecycle: 'active', startDate: '2027-05-03', finishDate: '2027-05-04' });
  await add({ key: 'nvq-closed', title: 'Pond Dredging', lifecycle: 'complete', startDate: '2026-11-02', sizeDays: 2, closure: { date: '2026-11-20' } });
});

test.describe('Quick add (R3-NAV)', () => {
  test('P13-AC-04 [e2e] quick add: N, or "+ Add" in the header, opens "Add…" with Project, Milestone and Task, and each opens the right creation dialog from a screen that is not its own; nobody but the owner and a planner has it (no `c` chord, no dependency and no suggestion: OWN-D147)', async ({ page, entrySite }) => {
    await visit(page, entrySite, '/quarters', 'quarters-ready');
    await expect(addButton(page)).toHaveAccessibleName('Add');
    await expect(addButton(page)).toHaveText('Add');
    // by key, from the page
    await page.getByRole('heading', { level: 1 }).focus();
    await page.keyboard.press('n');
    await expect(chooser(page)).toBeVisible();
    await expect(chooser(page).getByRole('heading', { level: 2 })).toHaveText('Add…');
    await expect(chooser(page).getByRole('group', { name: 'What to add' }).getByRole('button')).toHaveText(['Project', 'Milestone', 'Task']);
    await expect(page.getByTestId('shell-add-kind-project')).toBeFocused();
    await page.keyboard.press('n'); // a second N while it is open is nothing
    await expect(page.locator('dialog[open]')).toHaveCount(1);
    // Project: the New project dialog of the Projects screen
    await page.keyboard.press('Enter');
    await expect(chooser(page)).toBeHidden();
    await expect(page.getByTestId('dialog-project-new')).toBeVisible();
    await expect(page.getByTestId('dialog-project-new').getByRole('heading', { level: 2 })).toHaveText('New project');
    await expect(page.getByTestId('project-newform').locator('label, legend')).toContainText(['Title', 'Key', 'Type', 'Start date', 'Group', 'Goals', 'Summary']);
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused(); // the keyboard is back where it was

    // by mouse: Milestone asks for the project first, then shows the project page's Add milestone
    await addButton(page).click();
    await page.getByTestId('shell-add-kind-milestone').click();
    await expect(page.getByTestId('shell-add-find')).toBeFocused();
    await expect(page.getByLabel('Project for the new milestone')).toBeVisible();
    await expect(options(page)).toHaveText(['Hedge Laying', 'Meadow Mowing', 'Open Day']); // open projects, by title; the closed one is not offered
    await expect(page.getByTestId('shell-add-count')).toHaveText('3 open projects. Chosen: Hedge Laying'); // on Quarters no project's page is open: the first of the list
    await picker(page).selectOption({ label: 'Open Day' });
    await expect(page.getByTestId('shell-add-count')).toHaveText('3 open projects. Chosen: Open Day');
    await page.getByTestId('shell-add-continue').click();
    await expect(page.getByTestId('shell-add-project')).toHaveText('Project: Open Day'); // the dialog says which project it adds to
    await expect(page.getByTestId('dialog-milestone-form').getByRole('heading', { level: 2 })).toHaveText('Add milestone');
    await expect(page.getByTestId('project-milestoneform-date')).toHaveAttribute('aria-required', 'true'); // an event's milestone needs its date: the page's rule
    await page.getByTestId('project-milestoneform-cancel').click();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await expect(addButton(page)).toBeFocused();

    // Task: work projects only; Back returns to the three choices
    await addButton(page).click();
    await page.getByTestId('shell-add-kind-task').click();
    await expect(page.getByLabel('Project for the new task')).toBeVisible();
    await expect(options(page)).toHaveText(['Hedge Laying', 'Meadow Mowing']); // an event has no tasks
    await page.getByTestId('shell-add-back').click();
    await expect(page.getByTestId('shell-add-kind-project')).toBeVisible();
    await page.getByTestId('shell-add-kind-task').click();
    await page.getByTestId('shell-add-find').fill('MEAD');
    await expect(page.getByTestId('shell-add-count')).toHaveText('1 of 2 open projects. Chosen: Meadow Mowing');
    await page.getByTestId('shell-add-find').press('Enter'); // the only one left is taken
    await expect(page.getByTestId('dialog-task-form').getByRole('heading', { level: 2 })).toHaveText('Add task');
    await expect(page.getByTestId('project-taskform').locator('label')).toContainText(['Name', 'Days', 'Milestone', 'Jira keys', 'Description']);
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog[open]')).toHaveCount(0);

    // what was dropped has no key
    for (const key of ['c', 's', 'ControlOrMeta+k']) {
      await page.getByRole('heading', { level: 1 }).focus();
      await page.keyboard.press(key);
      await expect(page.locator('dialog[open]')).toHaveCount(0);
    }
    // the `?` map lists N for a writer
    await page.keyboard.press('?');
    await expect(page.getByTestId('shortcut-row-quickAdd-open')).toHaveText(/Add a project, a milestone or a task\s*N/);
  });

  test('OWN-D147-AC-25 [e2e] a project added from another screen: one change set, the screen stays, the toast says it with Undo and the link Open; Open goes to the new project; Undo takes it away again', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, '/roadmap', 'roadmap-ready');
    const sent = writesOf(page);
    await addButton(page).click();
    await page.getByTestId('shell-add-kind-project').click();
    await page.getByTestId('project-newform-title').fill('Orchard Fencing');
    await expect(page.getByTestId('project-newform-key')).toHaveValue('orchard-fencing');
    await page.getByTestId('project-newform-save').click();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await expect(page).toHaveURL(/\/roadmap$/); // quick add does not leave the screen
    const said = toast(page, 'toast-project-new');
    await expect(said).toContainText('Project "Orchard Fencing" created.');
    await expect(said.getByRole('button', { name: /^Undo/ })).toBeVisible();
    const open = said.getByRole('link', { name: /^Open/ });
    await expect(open).toHaveAttribute('href', '/projects/orchard-fencing');
    expect(sent.map((one) => `${one.method} ${one.path}`)).toEqual(['POST /projects']);
    await expect(page.getByTestId('roadmap-label-orchard-fencing')).toBeVisible(); // the screen under it was read again
    await open.click();
    await expect(page).toHaveURL(/\/projects\/orchard-fencing$/);
    await expect(page.getByTestId('project-header-title')).toHaveText('Orchard Fencing');
    await expect(page.getByTestId('toast-project-new')).toHaveCount(0); // the toast went with the link

    // again, and this time Undo
    await addButton(page).click();
    await page.getByTestId('shell-add-kind-project').click();
    await page.getByTestId('project-newform-title').fill('Beehive Stand');
    await page.getByTestId('project-newform-save').click();
    await expect(page).toHaveURL(/\/projects\/orchard-fencing$/);
    await toast(page, 'toast-project-new').getByRole('button', { name: /^Undo/ }).click();
    const undone = toast(page, 'toast-undone');
    await expect(undone).toContainText('Undone: Project "Beehive Stand" created.');
    await expect(undone.getByRole('link', { name: /^Open/ })).toHaveCount(0); // nothing to open any more
    expect((await request.get(`${entrySite.api.baseUrl}/api/v1/projects/beehive-stand`, { headers: { authorization: `Bearer ${bearer}` } })).status()).toBe(404);
    // the rules are the dialog's own: a title that is taken is refused before the save
    await addButton(page).click();
    await page.getByTestId('shell-add-kind-project').click();
    await page.getByTestId('project-newform-title').fill('Orchard Fencing');
    await expect(page.getByTestId('project-newform-error-title')).toContainText('Another plan project has the same plan name.');
    await expect(page.getByTestId('project-newform-save')).toBeDisabled();
    await page.getByTestId('project-newform-cancel').click();
    await discardEdit(page);
    await expect(page.locator('dialog[open]')).toHaveCount(0);
  });

  test('OWN-D147-AC-26 [e2e] a milestone added from another screen with the project chosen in the picker: the project page\'s own rules apply, one change set, the toast has Undo and Open, Open lands on its row, and Undo removes it', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, '/workload', 'load-ready');
    const sent = writesOf(page);
    await addButton(page).focus();
    await page.keyboard.press('Enter');
    await page.getByTestId('shell-add-kind-milestone').click();
    await page.getByTestId('shell-add-find').fill('zzz');
    await expect(page.getByTestId('shell-add-none')).toHaveText('No project matches. Type less, or clear the box.');
    await expect(page.getByTestId('shell-add-continue')).toBeDisabled();
    await page.getByTestId('shell-add-find').press('Enter'); // nothing to take
    await expect(chooser(page)).toBeVisible();
    await page.getByTestId('shell-add-find').fill('mow');
    await page.getByTestId('shell-add-continue').click();
    const form = page.getByTestId('project-milestoneform');
    await expect(form).toBeVisible();
    await page.getByTestId('project-milestoneform-save').click(); // the page's rule: a milestone needs a name
    await expect(page.getByTestId('project-milestoneform-error-name')).toBeVisible();
    expect(sent).toEqual([]);
    await page.getByTestId('project-milestoneform-name').fill('First cut');
    await page.getByTestId('project-milestoneform-date').fill('2027-03-12');
    await page.getByTestId('project-milestoneform-save').click();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await expect(page).toHaveURL(/\/workload$/);
    const said = toast(page, 'toast-milestone');
    await expect(said).toContainText('Milestone "First cut" added.');
    const made = (await read<Doc[]>(request, entrySite, bearer, '/projects/nvq-base/milestones')).find((one) => one.name === 'First cut') as Doc;
    expect(sent.map((one) => `${one.method} ${one.path}`)).toEqual([`POST /projects/${(await read<Doc>(request, entrySite, bearer, '/projects/nvq-base')).id}/milestones`]);
    const open = said.getByRole('link', { name: /^Open/ });
    await expect(open).toHaveAttribute('href', `/projects/nvq-base#project-row-milestone-${made.id}`);
    await open.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('project-ready')).toBeAttached();
    await expect(page.locator(':focus')).toHaveAttribute('id', `project-row-milestone-${made.id}`);
    await expect(page.locator(`[id="project-row-milestone-${made.id}"]`)).toContainText('First cut');

    // on the project's own page the project is chosen already; Undo from the toast
    await addButton(page).click();
    await page.getByTestId('shell-add-kind-milestone').click();
    await expect(page.getByTestId('shell-add-count')).toHaveText('4 open projects. Chosen: Meadow Mowing'); // with the one the test before added
    await expect(picker(page)).toHaveValue((await read<Doc>(request, entrySite, bearer, '/projects/nvq-base')).id);
    await page.getByTestId('shell-add-continue').click();
    await page.getByTestId('project-milestoneform-name').fill('Second cut');
    await page.getByTestId('project-milestoneform-save').click();
    await expect(toast(page, 'toast-milestone')).toContainText('Milestone "Second cut" added.');
    await expect(page.getByTestId('project-milestones-table')).toContainText('Second cut'); // the page shows it at once
    await toast(page, 'toast-milestone').getByRole('button', { name: /^Undo/ }).click();
    await expect(toast(page, 'toast-undone')).toContainText('Undone: Milestone "Second cut" added.');
    await expect(page.getByTestId('project-milestones-table')).not.toContainText('Second cut');
    expect((await read<Doc[]>(request, entrySite, bearer, '/projects/nvq-base/milestones')).map((one) => one.name)).toEqual(['First cut']);
  });

  test('OWN-D147-AC-27 [e2e] tasks added from another screen with "Add another": each save is its own change set and the form opens again, empty, for the same project; the last one closes it; Open lands on the task\'s row and ⌘Z undoes the last one', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, '/goals', 'goals-ready');
    const sent = writesOf(page);
    await page.getByRole('heading', { level: 1 }).focus();
    await page.keyboard.press('n');
    await page.getByTestId('shell-add-kind-task').click();
    await page.getByTestId('shell-add-find').fill('hedge');
    await expect(page.getByTestId('shell-add-count')).toContainText('Chosen: Hedge Laying');
    await page.getByTestId('shell-add-find').press('Enter');
    const another = page.getByTestId('shell-add-another');
    await expect(another).not.toBeChecked();
    await expect(page.getByLabel('Add another')).toBeVisible();
    await page.getByTestId('project-taskform-name').fill('Cut the stakes');
    await page.getByTestId('project-taskform-days').fill('2');
    await another.check();
    await page.getByTestId('project-taskform-save').click();
    // the form is there again, empty, with the box still ticked and the keyboard in its first field
    await expect(page.getByTestId('project-taskform-name')).toHaveValue('');
    await expect(page.getByTestId('project-taskform-name')).toBeFocused();
    await expect(page.getByTestId('project-taskform-days')).toHaveValue('');
    await expect(another).toBeChecked();
    await expect(toast(page, 'toast-task')).toContainText('Task "Cut the stakes" added.');
    await page.getByTestId('project-taskform-name').fill('Weave the binders');
    await another.uncheck();
    await page.getByTestId('project-taskform-save').click();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await expect(page).toHaveURL(/\/goals$/);
    const project = await read<Doc>(request, entrySite, bearer, '/projects/nvq-other');
    expect(sent.map((one) => `${one.method} ${one.path}`)).toEqual([`POST /projects/${project.id}/tasks`, `POST /projects/${project.id}/tasks`]);
    const tasks = await read<(Doc & { effortDays: number | null })[]>(request, entrySite, bearer, '/projects/nvq-other/tasks');
    expect(tasks.map((one) => [one.name, one.effortDays])).toEqual([['Cut the stakes', 2], ['Weave the binders', null]]);
    const said = toast(page, 'toast-task');
    await expect(said).toContainText('Task "Weave the binders" added.');
    const last = tasks[1] as Doc;
    await expect(said.getByRole('link', { name: /^Open/ })).toHaveAttribute('href', `/projects/nvq-other#project-row-task-${last.id}`);
    await said.getByRole('link', { name: /^Open/ }).click();
    await expect(page.getByTestId('project-ready')).toBeAttached();
    await expect(page.locator(':focus')).toHaveAttribute('id', `project-row-task-${last.id}`);
    // ⌘Z: the last change of this page, as after any save
    await page.keyboard.press('ControlOrMeta+z'); // with the keyboard on the row
    await expect(toast(page, 'toast-undone')).toContainText('Undone: Task "Weave the binders" added.');
    expect((await read<Doc[]>(request, entrySite, bearer, '/projects/nvq-other/tasks')).map((one) => one.name)).toEqual(['Cut the stakes']);
  });

  test('OWN-D147-AC-28 [e2e] N is a letter while typing and nothing while a dialog is open; a changed form asks before it is dropped, once, on a page with a guard of its own and on a page without', async ({ page, entrySite }) => {
    await visit(page, entrySite, '/quarters', 'quarters-ready'); // a page with no unsaved-edit guard of its own
    await page.getByTestId('search-input').click();
    await page.keyboard.type('nn');
    await expect(page.getByTestId('search-input')).toHaveValue('nn');
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await page.getByTestId('search-input').fill('');
    for (const path of ['/quarters', '/projects/nvq-base']) {
      if (path !== '/quarters') await visit(page, entrySite, path, 'project-ready');
      await addButton(page).click();
      await page.getByTestId('shell-add-kind-task').click();
      await page.getByTestId('shell-add-find').fill('meadow');
      await expect(page.getByTestId('shell-add-count')).toContainText('Chosen: Meadow Mowing');
      await page.getByTestId('shell-add-find').press('Enter');
      await page.getByTestId('project-taskform-name').fill('Not kept');
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('dialog-unsaved'), path).toHaveCount(1);
      await page.getByTestId('dialog-unsaved-keep').click();
      await expect(page.getByTestId('project-taskform-name'), path).toHaveValue('Not kept');
      await page.getByTestId('project-taskform-cancel').click();
      await discardEdit(page);
      await expect(page.locator('dialog[open]'), path).toHaveCount(0);
    }
    await expect(page.getByTestId('project-tasks-table')).toHaveCount(0); // nothing was added
  });

  for (const role of ['viewer', 'contributor']) {
    test(`OWN-D147-AC-29 [e2e] a ${role} has neither the Add button nor the key, and sends no write`, async ({ page, entrySite }) => {
      await asRole(page, role);
      const sent = writesOf(page);
      for (const [path, ready] of [['/quarters', 'quarters-ready'], ['/projects/nvq-base', 'project-ready']] as const) {
        await visit(page, entrySite, path, ready);
        await expect(addButton(page)).toHaveCount(0);
        await expect(page.getByTestId('search-input')).toBeVisible(); // the search is everybody's
        await page.getByRole('heading', { level: 1 }).focus();
        await page.keyboard.press('n');
        await page.keyboard.press('Shift+n');
        await expect(page.locator('dialog[open]')).toHaveCount(0);
      }
      await page.keyboard.press('?');
      await expect(page.getByTestId('dialog-shortcuts')).toBeVisible();
      await expect(page.getByTestId('shortcut-row-quickAdd-open')).toHaveCount(0);
      expect(sent.filter((one) => one.path !== '/auth/login')).toEqual([]);
    });
  }

  for (const width of [1440, 900, 390]) {
    test(`OWN-D147-AC-30 [e2e] quick add at ${width} px: the header fits, the choices and the project picker pass axe, and nothing scrolls sideways`, async ({ page, entrySite }, info) => {
      await page.setViewportSize({ width, height: 900 });
      await visit(page, entrySite, '/quarters', 'quarters-ready');
      expect(await page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth'), 'the header fits').toBeLessThanOrEqual(0);
      const header = await page.getByTestId('shell-header').evaluate((node) => node.scrollWidth - node.clientWidth);
      expect(header, 'nothing in the header is cut off').toBeLessThanOrEqual(0);
      await expect(addButton(page)).toHaveAccessibleName('Add');
      const size = await addButton(page).boundingBox();
      expect(Math.min(size?.width ?? 0, size?.height ?? 0)).toBeGreaterThanOrEqual(24); // WCAG 2.5.8
      await addButton(page).click();
      await expect(chooser(page)).toBeVisible();
      if (info.project.name === 'chromium') await page.screenshot({ path: info.outputPath(`add-${width}.png`) }); // a picture for the reader: the driver's screenshot adds a style on WebKit that the page's CSP reports
      await expectNoSeriousViolations(page, `the Add dialog at ${width} px`);
      await page.getByTestId('shell-add-kind-milestone').click();
      await expect(picker(page)).toBeVisible();
      if (info.project.name === 'chromium') await page.screenshot({ path: info.outputPath(`add-picker-${width}.png`) }); // a picture for the reader: the driver's screenshot adds a style on WebKit that the page's CSP reports
      await expectNoSeriousViolations(page, `the project picker at ${width} px`);
      await picker(page).selectOption({ label: 'Meadow Mowing' });
      await page.getByTestId('shell-add-continue').click();
      await expect(page.getByTestId('project-milestoneform')).toBeVisible();
      await expect(page.getByLabel('Add another')).toBeVisible();
      await expectNoSeriousViolations(page, `Add milestone from quick add at ${width} px`);
      expect(await page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')).toBeLessThanOrEqual(0);
    });
  }
});

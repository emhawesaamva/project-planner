// R2-PAGE step 4: plan tasks on the project page: add, edit, delete, the status menu, the Days grammar and the milestone picker; Scope and remaining
// days lock as soon as a task has days (OWN-D50). The plan is built through the API on a database of its own; the page does every write under
// test, with real keyboard and pointer input. Today of the site is Friday 2026-12-04. Synthetic names only.
import type { Page } from '@playwright/test';
import { entryTest, expect, read, write, visit, writesOf, problem, asRole, expectNoSeriousViolations, discardEdit } from '../support/entry.ts';

const test = entryTest('tk');
test.describe.configure({ mode: 'serial' });

const KEY = 'entry-tasks';
const EVENT = 'entry-event';
interface Row { id: string; version: number; name: string; effortDays: number | null; status: string; milestoneId: string | null }
const section = (page: Page) => page.getByTestId('project-section-tasks');
const dlg = (page: Page) => page.getByTestId('dialog-task-form');
const form = (page: Page, name: string) => page.getByTestId(`project-taskform-${name}`);
const tasks = (request: Parameters<typeof read>[0], site: Parameters<typeof read>[1], bearer: string) => read<Row[]>(request, site, bearer, `/projects/${KEY}/tasks`);

test.describe('Plan tasks (R2-PAGE)', () => {
  test('P04/AC-16 [e2e] the owner adds a task: the picker lists only this project\'s milestones (no deadline), 16h is read back as 2.133 days and sent as days, the preview line shows before the save; then Scope and remaining days are locked from the tasks', async ({ page, request, entrySite, bearer }) => {
    const person = await write<{ id: string }>(request, entrySite, bearer, 'post', '/people', { name: 'Tao Tasks', kind: 'team', capacity: [{ from: '2026-12-01', percent: 100 }] });
    await write(request, entrySite, bearer, 'post', '/projects', { key: KEY, title: 'Entry Tasks', startDate: '2026-12-07', sizeDays: 10, lifecycle: 'active' });
    await write(request, entrySite, bearer, 'post', `/projects/${KEY}/assignments`, { personId: person.id, allocationPercent: 100 });
    const design = await write<{ id: string }>(request, entrySite, bearer, 'post', `/projects/${KEY}/milestones`, { name: 'Design', date: '2026-12-11' });
    await write(request, entrySite, bearer, 'post', `/projects/${KEY}/milestones`, { name: 'Audit window', kind: 'deadline', deadlineType: 'soft', date: '2027-03-31' });
    await write(request, entrySite, bearer, 'post', '/projects', { key: 'entry-other', title: 'Entry Other', startDate: '2026-12-07', lifecycle: 'active' });
    await write(request, entrySite, bearer, 'post', '/projects/entry-other/milestones', { name: 'Elsewhere', date: '2026-12-11' });

    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await expect(page.getByTestId('project-edit-sizedays')).toContainText('10 d'); // no task has days: Scope can be entered
    const sent = writesOf(page);
    const add = page.getByRole('button', { name: 'Add task' });
    await add.click();
    await expect(page.getByRole('dialog', { name: 'Add task' })).toBeVisible();
    await expect(dlg(page).getByLabel('Name')).toBeFocused();
    await dlg(page).getByLabel('Name').fill('Build');
    await expect(dlg(page).getByLabel(/^Milestone/).locator('option')).toHaveText(['No milestone', '1. Design']); // this project's milestones only, never a deadline
    await dlg(page).getByLabel(/^Milestone/).selectOption({ label: '1. Design' });
    await dlg(page).getByLabel(/^Days/).fill('16h');
    await expect(page.getByTestId('project-taskform-note-days')).toHaveText('2.133 days');
    await expect(page.getByTestId('project-taskform-preview')).toContainText('End date 12/18/26 → 12/11/26'); // the size will come from the tasks; the milestone holds the End date
    await dlg(page).getByLabel(/^Days/).press('Enter');
    await expect(dlg(page)).toBeHidden();
    await expect(page.getByTestId('toast-task')).toContainText('Task "Build" added.');
    await expect(add).toBeFocused();
    expect(sent).toHaveLength(1);
    expect(sent[0]?.method).toBe('POST');
    expect(sent[0]?.body).toEqual({ name: 'Build', effortDays: 2.133, milestoneId: design.id, description: null });
    await expect(section(page)).toContainText('Build');
    // OWN-D50: the page was read again: the project's own Scope and remaining days are locked and say where the size comes from
    await expect(page.getByTestId('project-edit-sizedays-locked')).toContainText('from the tasks: 2.13 days');
    await expect(page.getByTestId('project-edit-remainingdays-locked')).toContainText('from the tasks: 2.13 days');
    await expect(page.getByTestId('project-edit-sizedays')).toHaveCount(0);
    await expect(page.getByTestId('project-header-end')).toContainText('12/11/26');
    await expect(section(page).getByRole('columnheader')).toHaveText(['Name', 'Days', 'Status', 'Milestone', 'Actions']);
  });

  test('S04-2 [e2e] Days set to 90m shows its validation message, nothing is sent and Esc leaves the data unchanged', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    const edit = page.getByRole('button', { name: 'Edit task Build' });
    await edit.click();
    await expect(dlg(page).getByLabel(/^Days/)).toHaveValue('2.133');
    await dlg(page).getByLabel(/^Days/).fill('90m');
    await dlg(page).getByLabel(/^Days/).press('Enter');
    const error = page.getByTestId('project-taskform-error-days');
    await expect(error).toContainText('Days is a number of days such as 2, 2d or 1.5, or hours such as 16h.');
    await expect(error).toHaveAttribute('role', 'alert');
    await expect(dlg(page).getByLabel(/^Days/)).toBeFocused();
    await expect(dlg(page).getByLabel(/^Days/)).toHaveAttribute('aria-invalid', 'true');
    await expectNoSeriousViolations(page, 'the task dialog with an error');
    await page.keyboard.press('Escape');
    await discardEdit(page); // OWN-D71
    await expect(dlg(page)).toBeHidden();
    await expect(edit).toBeFocused();
    expect(sent).toEqual([]);
    expect((await tasks(request, entrySite, bearer)).map((task) => task.effortDays)).toEqual([2.133]);
  });

  test('R2-PAGE [e2e] the owner edits a task: only the changed field is sent with If-Match; a second task is added with no days and reads unsized', async ({ page, entrySite }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    const edit = page.getByRole('button', { name: 'Edit task Build' });
    await edit.click();
    await dlg(page).getByLabel(/^Days/).fill('4');
    await expect(page.getByTestId('project-taskform-preview')).toHaveText('No End date moves. The work ends 12/9/26 → 12/10/26, with 1 working day left before the End date moves.'); // the milestone (12/11) still holds it (OWN-D163)
    await dlg(page).getByLabel(/^Days/).fill('8');
    await expect(page.getByTestId('project-taskform-preview')).toContainText('End date 12/11/26 → 12/16/26');
    await form(page, 'save').click();
    await expect(dlg(page)).toBeHidden();
    expect(sent).toHaveLength(1);
    expect(sent[0]?.method).toBe('PATCH');
    expect(sent[0]?.ifMatch).toMatch(/^"\d+"$/);
    expect(sent[0]?.body).toEqual({ effortDays: 8 });
    await expect(edit).toBeFocused();
    await expect(page.getByTestId('project-edit-sizedays-locked')).toContainText('from the tasks: 8 days');

    await page.getByRole('button', { name: 'Add task' }).click();
    await dlg(page).getByLabel('Name').fill('Write the guide');
    await dlg(page).getByLabel(/Description/).fill('For the help desk.');
    await form(page, 'save').click();
    await expect(dlg(page)).toBeHidden();
    expect(sent[1]?.body).toEqual({ name: 'Write the guide', effortDays: null, milestoneId: null, description: 'For the help desk.' });
    await expect(section(page)).toContainText('Unsized: counts 0 days');
  });

  test('R2-PAGE [e2e] the status menu sets Not started, In progress and Done (tasks.setStatus with If-Match); when the last task of a milestone is done the warning is said once', async ({ page, request, entrySite, bearer }) => {
    const build = (await tasks(request, entrySite, bearer)).find((task) => task.name === 'Build');
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    const pill = page.getByTestId(`project-task-status-${build?.id ?? ''}`);
    await expect(pill).toContainText('Not started');
    await pill.click();
    await expect(page.getByRole('menuitemradio')).toHaveText(['Not started', 'In progress', 'Done']);
    await page.getByRole('menuitemradio', { name: 'In progress' }).click();
    await expect(pill).toContainText('In progress');
    expect(sent[0]).toMatchObject({ method: 'POST', path: `/tasks/${build?.id ?? ''}/status`, body: { status: 'in-progress' } });
    expect(sent[0]?.ifMatch).toMatch(/^"\d+"$/);
    await expect(page.getByTestId('toast-warning')).toHaveCount(0);
    // from the keyboard: Enter opens, Down moves, Enter chooses
    await pill.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menuitemradio', { name: 'In progress' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(pill).toContainText('Done');
    await expect(pill).toBeFocused();
    expect(sent[1]).toMatchObject({ body: { status: 'done' } });
    await expect(page.getByTestId('toast-warning')).toContainText('Every task that leads to milestone "Design" is now done');
    expect(sent).toHaveLength(2);
    // a refusal (a faked 403) is written in the section and nothing changes
    await page.route('**/api/v1/tasks/*/status', (route) => route.fulfill(problem(403, 'forbidden')));
    await pill.click();
    await page.getByRole('menuitemradio', { name: 'Not started' }).click();
    await expect(page.getByTestId('project-tasks-status-error')).toHaveText('You do not have permission to change this task.');
    await expect(pill).toContainText('Done');
    await page.unroute('**/api/v1/tasks/*/status');
  });

  test('OWN-D134 [e2e] Enter on a status pill whose last write is still under way opens the menu when it is done; it is not lost', async ({ page, request, entrySite, bearer }) => {
    const build = (await tasks(request, entrySite, bearer)).find((task) => task.name === 'Build');
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const pill = page.getByTestId(`project-task-status-${build?.id ?? ''}`);
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route('**/api/v1/tasks/*/status', async (route) => { await held; await route.continue(); });
    await pill.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menuitemradio', { name: 'Done' })).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Enter');
    await expect(pill).toBeFocused();
    await expect(pill).toHaveAttribute('aria-busy', 'true');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menu')).toHaveCount(0); // not before the write is done
    release();
    await expect(page.getByRole('menuitemradio', { name: 'In progress' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(pill).toContainText('Done');
  });

  test('R2-PAGE [e2e] a save after the task changed elsewhere stays in the dialog with the input kept and says so', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await page.getByRole('button', { name: 'Edit task Write the guide' }).click();
    await dlg(page).getByLabel('Name').fill('Write the guide (mine)');
    const row = (await tasks(request, entrySite, bearer)).find((task) => task.name === 'Write the guide');
    await write(request, entrySite, bearer, 'patch', `/tasks/${row?.id ?? ''}`, { name: 'Write the guide (theirs)' }, row?.version);
    await form(page, 'save').click();
    await expect(page.getByTestId('project-taskform-error')).toContainText('Someone changed this since you opened it.');
    await expect(dlg(page).getByLabel('Name')).toHaveValue('Write the guide (mine)');
    await form(page, 'cancel').click();
    await discardEdit(page); // OWN-D71
    await expect(section(page)).toContainText('Write the guide (theirs)'); // the page was read again
  });

  test('OWN-D50 [e2e] deleting the last task with days gives Scope and remaining days back, empty; delete confirms by name and focus goes to Add task', async ({ page, entrySite }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    page.on('dialog', () => { throw new Error('a native dialog was opened'); });
    const remove = page.getByRole('button', { name: 'Delete task Build' });
    await remove.click();
    const confirm = page.getByRole('dialog', { name: 'Delete task' });
    await expect(confirm).toContainText('Build');
    await expect(page.getByTestId('project-taskform-delete-cancel')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(confirm).toBeHidden();
    await expect(remove).toBeFocused();
    expect(sent).toEqual([]);
    await remove.click();
    await page.getByTestId('project-taskform-delete-confirm').click();
    await expect(confirm).toBeHidden();
    expect(sent).toHaveLength(1);
    expect(sent[0]?.method).toBe('DELETE');
    expect(sent[0]?.ifMatch).toMatch(/^"\d+"$/);
    await expect(page.getByTestId('toast-task')).toContainText('Task "Build" deleted.');
    await expect(page.getByRole('button', { name: 'Add task' })).toBeFocused();
    // no task has days any more: the two fields can be entered again
    await expect(page.getByTestId('project-edit-sizedays-locked')).toHaveCount(0);
    await expect(page.getByTestId('project-edit-sizedays')).toBeVisible();
    await expect(page.getByTestId('project-edit-remainingdays')).toContainText('Not entered');
  });

  test('R2-PAGE [e2e] an event has no Add task; a role that may not write sees the tasks with no control; axe finds no serious violation at 1440, 900 and 390 px', async ({ page, request, entrySite, bearer }) => {
    await write(request, entrySite, bearer, 'post', '/projects', { key: EVENT, title: 'Entry Event', type: 'event', startDate: '2027-02-01', finishDate: '2027-02-03', lifecycle: 'active' });
    await visit(page, entrySite, `/projects/${EVENT}`, 'project-ready');
    await expect(section(page)).toContainText('An event has no tasks');
    await expect(section(page).getByRole('button')).toHaveCount(0);
    for (const width of [1440, 900, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
      await expectNoSeriousViolations(page, `the Plan tasks section with controls at ${width} px`);
      await page.getByRole('button', { name: 'Add task' }).click();
      await expect(dlg(page)).toBeVisible();
      await expectNoSeriousViolations(page, `the task dialog at ${width} px`);
      const box = await dlg(page).boundingBox();
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
      await page.keyboard.press('Escape');
      await page.locator('[data-testid^="project-task-status-"]').first().click();
      await expect(page.getByRole('menu')).toBeVisible();
      await expectNoSeriousViolations(page, `the task status menu at ${width} px`);
      await page.keyboard.press('Escape');
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const role of ['viewer', 'contributor']) {
      await asRole(page, role);
      await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
      await expect(section(page)).toContainText('Write the guide (theirs)');
      await expect(section(page).getByRole('button', { name: /^(Add|Edit|Delete) task/ })).toHaveCount(0); // the group toggle is not a write control
      await expect(section(page).locator('[data-testid^="project-task-status-"]')).toHaveCount(0);
      await expect(section(page).getByRole('columnheader')).toHaveText(['Name', 'Days', 'Status', 'Milestone']); // exactly four columns
      await page.unroute('**/api/v1/auth/session');
    }
  });
});

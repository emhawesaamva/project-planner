// OWN-D150 (d): "Add another" of quick add. The form opens again over the page, and a modal dialog makes the page under it inert: the toast of the record just
// added is drawn inside that dialog, so its Undo and its Open can be used with the pointer and the keyboard while the form is open.
// A database of its own; synthetic names only.
import type { Page } from '@playwright/test';
import { entryTest, expect, expectNoSeriousViolations, read, visit, write, writesOf } from '../support/entry.ts';

const test = entryTest('dq');
test.describe.configure({ mode: 'serial' });

interface Doc { id: string; name: string }
const toast = (page: Page, id: string) => page.getByTestId(id).last();
const names = async (list: Promise<Doc[]>) => (await list).map((one) => one.name);

test.beforeAll(async ({ request, entrySite, bearer }) => {
  await write(request, entrySite, bearer, 'post', '/projects', { key: 'dq-hedge', title: 'Hedge Laying', lifecycle: 'active', startDate: '2027-03-01', sizeDays: 10 });
});

async function addTask(page: Page, name: string): Promise<void> {
  await page.getByTestId('project-taskform-name').fill(name);
  await page.getByTestId('project-taskform-save').click();
  await expect(page.getByTestId('project-taskform-name')).toHaveValue('');
  await expect(toast(page, 'toast-task')).toContainText(`Task "${name}" added.`);
}

test.describe('The toast of "Add another" can be used while the form is open again (OWN-D150 d)', () => {
  test('OWN-D150-AC-16 [e2e] Undo in the toast takes the task away while the dialog stays open, by pointer and by keyboard; the toast is inside the dialog only for that; axe is clean', async ({ page, request, entrySite, bearer }) => {
    const tasks = () => read<Doc[]>(request, entrySite, bearer, '/projects/dq-hedge/tasks');
    await visit(page, entrySite, '/goals', 'goals-ready');
    await page.getByRole('heading', { level: 1 }).focus();
    await page.keyboard.press('n');
    await page.getByTestId('shell-add-kind-task').click();
    await page.getByTestId('shell-add-find').fill('hedge');
    await expect(page.getByTestId('shell-add-count')).toContainText('Chosen: Hedge Laying');
    await page.getByTestId('shell-add-find').press('Enter');
    await page.getByTestId('shell-add-another').check();
    await addTask(page, 'Cut the stakes');
    const form = page.locator('dialog[open]');
    await expect(form).toHaveCount(1);
    const said = toast(page, 'toast-task');
    await expect(form.getByTestId('toast-task')).toHaveCount(1); // drawn in the dialog, where it can be reached
    await expectNoSeriousViolations(page, 'the Add task dialog open again with the toast of the task before');
    await said.getByRole('button', { name: /^Undo/ }).click(); // a real click: it fails when the toast is under the dialog
    await expect(toast(page, 'toast-undone')).toContainText('Undone: Task "Cut the stakes" added.');
    expect(await names(tasks())).toEqual([]);
    await expect(form).toHaveCount(1);
    await expect(page.getByTestId('shell-add-another')).toBeChecked();

    // by keyboard: Tab goes from the form on into the toast
    await addTask(page, 'Weave the binders');
    await page.getByTestId('project-taskform-name').focus();
    const undo = toast(page, 'toast-task').getByRole('button', { name: /^Undo/ });
    for (let i = 0; i < 20 && !(await undo.evaluate((el) => { const one = el as unknown as { ownerDocument: { activeElement: unknown } }; return one.ownerDocument.activeElement === one; })); i += 1) await page.keyboard.press('Tab');
    await expect(undo).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(toast(page, 'toast-undone')).toContainText('Undone: Task "Weave the binders" added.');
    expect(await names(tasks())).toEqual([]);

    // the last one closes the dialog: the toast is back in the page
    await page.getByTestId('project-taskform-name').fill('Lay the pleachers');
    await page.getByTestId('shell-add-another').uncheck();
    await page.getByTestId('project-taskform-save').click();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await expect(toast(page, 'toast-task')).toContainText('Task "Lay the pleachers" added.');
    await expect(page.locator('dialog').getByTestId('toast-task')).toHaveCount(0);
    await expectNoSeriousViolations(page, 'the page with the toast after quick add');
  });

  test('OWN-D150-AC-17 [e2e] Open in the toast goes to the task and the empty form goes with it; with text typed in the form the page asks first, and Keep editing stays', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, '/goals', 'goals-ready');
    const sent = writesOf(page);
    await page.getByTestId('shell-button-add').click();
    await page.getByTestId('shell-add-kind-task').click();
    await page.getByTestId('shell-add-find').fill('hedge');
    await expect(page.getByTestId('shell-add-count')).toContainText('Chosen: Hedge Laying');
    await page.getByTestId('shell-add-find').press('Enter');
    await page.getByTestId('shell-add-another').check();
    await addTask(page, 'Trim the brash');
    // text in the form: the page asks before it is left, and Keep editing stays (the toast went with the click on its link, as on every screen)
    await page.getByTestId('project-taskform-name').fill('Bind the top');
    await toast(page, 'toast-task').getByRole('link', { name: /^Open/ }).click();
    await expect(page.getByRole('dialog', { name: 'Discard your edit?' })).toBeVisible();
    await page.getByRole('button', { name: 'Keep editing' }).click();
    await expect(page).toHaveURL(/\/goals$/);
    await expect(page.getByTestId('project-taskform-name')).toHaveValue('Bind the top');
    // the next one is saved; with the form empty again, Open leaves at once and the form goes
    await page.getByTestId('project-taskform-save').click();
    await expect(page.getByTestId('project-taskform-name')).toHaveValue('');
    await expect(toast(page, 'toast-task')).toContainText('Task "Bind the top" added.');
    const made = (await read<Doc[]>(request, entrySite, bearer, '/projects/dq-hedge/tasks')).find((one) => one.name === 'Bind the top') as Doc;
    await toast(page, 'toast-task').getByRole('link', { name: /^Open/ }).click();
    await expect(page.getByTestId('project-ready')).toBeAttached();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await expect(page.locator(':focus')).toHaveAttribute('id', `project-row-task-${made.id}`);
    expect(sent.filter((one) => one.method === 'POST')).toHaveLength(2);
  });
});

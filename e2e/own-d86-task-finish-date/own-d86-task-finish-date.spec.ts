// OWN-D86: the finish date of a task is a field of the Edit dialog. Marking a task done asks for none; owner 2026-12-30: the last open task of a project gets today. It can be used while the task is done; it is
// saved, shown again, cleared to null, and off and empty when the task is not done. The plan is built through the API; the page does every write
// under test. Today of the site is Friday 2026-12-04. Synthetic names only.
import type { Page } from '@playwright/test';
import { entryTest, expect, read, write, visit, writesOf, discardEdit, expectNoSeriousViolations } from '../support/entry.ts';

const test = entryTest('tf');
test.describe.configure({ mode: 'serial' });

const KEY = 'finish-date';
interface Row { id: string; name: string; status: string; actualFinish: string | null }
const dialog = (page: Page) => page.getByTestId('dialog-task-form');
const field = (page: Page) => dialog(page).getByLabel(/^Finish date/);
const calendar = (page: Page) => page.getByTestId('project-taskform-actualFinish-calendar');
const save = (page: Page) => page.getByTestId('project-taskform-save');
const edit = (page: Page) => page.getByRole('button', { name: 'Edit task Build' });
const mark = async (page: Page, id: string, status: string) => {
  await page.getByTestId(`project-task-status-${id}`).click();
  await page.getByRole('menuitemradio', { name: status }).click();
  await page.getByTestId('project-taskstatus-save').click(); // owner 2026-12-30: the only task moves the End date, which is shown first
  await expect(page.getByTestId(`project-task-status-${id}`)).toContainText(status);
};

test.describe('Finish date of a task (OWN-D86)', () => {
  test('OWN-D86 [e2e] marking done sends no date and records today for the last open task; the Edit dialog takes one, shows it again and clears it; back to In progress the field is off and empty', async ({ page, request, entrySite, bearer }) => {
    await write(request, entrySite, bearer, 'post', '/projects', { key: KEY, title: 'Finish Date', startDate: '2026-11-30', lifecycle: 'active' });
    const { id } = await write<Row>(request, entrySite, bearer, 'post', `/projects/${KEY}/tasks`, { name: 'Build', effortDays: 2 });
    const stored = async () => { const task = (await read<Row[]>(request, entrySite, bearer, `/projects/${KEY}/tasks`)).find((row) => row.id === id); return [task?.status, task?.actualFinish]; };
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);

    // not done: shown, off, empty, with the reason; Add does not have the field
    await edit(page).click();
    await expect(field(page)).toBeDisabled();
    await expect(field(page)).toHaveValue('');
    await expect(calendar(page)).toBeDisabled();
    await expect(dialog(page)).toContainText('Available when the task is done.');
    await expectNoSeriousViolations(page, 'the task dialog with the finish date off');
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeHidden();
    await page.getByRole('button', { name: 'Add task' }).click();
    await expect(dialog(page)).toBeVisible();
    await expect(field(page)).toHaveCount(0);
    await page.keyboard.press('Escape');

    // done from the table: no date is sent or asked for (the End date is shown first, owner 2026-12-30); it is the last open task, so the server records today
    await mark(page, id, 'Done');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(sent.map((one) => [one.path, one.body])).toEqual([[`/tasks/${id}/status`, { status: 'done' }]]);
    expect(await stored()).toEqual(['done', '2026-12-04']);
    await expect(page.getByTestId('project-header-end')).toContainText('12/4/26');

    // a day after today is refused under the field and not sent; changing it is an edit the dialog asks about
    await edit(page).click();
    await expect(field(page)).toBeEnabled();
    await expect(field(page)).toHaveValue('12/4/26');
    await expect(dialog(page)).toContainText('The day the work finished. Leave empty if not known.');
    await field(page).fill('2026-12-07');
    await save(page).click();
    await expect(page.getByTestId('project-taskform-error-actualFinish')).toHaveText('Actual finish is in the future. This reads as Mon 12/7/26.');
    await expect(field(page)).toBeFocused();
    await page.keyboard.press('Escape');
    await discardEdit(page); // OWN-D71
    await expect(dialog(page)).toBeHidden();
    expect(sent).toHaveLength(1);

    // a day with no year is the latest one; it is saved and shown again
    await edit(page).click();
    await field(page).fill('12/2');
    await expect(page.getByTestId('project-taskform-note-actualFinish')).toContainText('Wed 12/2/26');
    await expect(page.getByTestId('project-taskform-preview')).toContainText('End date'); // no work is left: the finish date is the End date
    await expectNoSeriousViolations(page, 'the task dialog with a finish date');
    await save(page).click();
    await expect(dialog(page)).toBeHidden();
    expect(sent[1]).toMatchObject({ method: 'PATCH', path: `/tasks/${id}`, body: { actualFinish: '2026-12-02' } });
    expect(await stored()).toEqual(['done', '2026-12-02']);
    await expect(page.getByTestId('project-header-end')).toContainText('12/2/26');
    await edit(page).click();
    await expect(field(page)).toHaveValue('12/2/26');

    // emptied: null
    await field(page).fill('');
    await save(page).click();
    await expect(dialog(page)).toBeHidden();
    expect(sent[2]?.body).toEqual({ actualFinish: null });
    expect(await stored()).toEqual(['done', null]);

    // from the calendar, then back to In progress: the server clears it and the field is off again
    await edit(page).click();
    await calendar(page).click();
    await page.getByTestId('project-taskform-actualFinish-calendar-day-2026-12-03').click();
    await expect(field(page)).toHaveValue('12/3/26');
    await save(page).click();
    await expect(dialog(page)).toBeHidden();
    expect(await stored()).toEqual(['done', '2026-12-03']);
    await mark(page, id, 'In progress');
    expect(await stored()).toEqual(['in-progress', null]);
    await edit(page).click();
    await expect(field(page)).toBeDisabled();
    await expect(field(page)).toHaveValue('');
  });

  test('OWN-D86 [e2e] a date the server refuses is said under the field and the input is kept', async ({ page, request, entrySite, bearer }) => {
    const row = (await read<(Row & { version: number })[]>(request, entrySite, bearer, `/projects/${KEY}/tasks`))[0];
    await write(request, entrySite, bearer, 'post', `/tasks/${row?.id ?? ''}/status`, { status: 'done' }, row?.version);
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await page.route('**/api/v1/tasks/*', (route) => route.fulfill({
      status: 422, contentType: 'application/problem+json',
      body: JSON.stringify({ type: 'about:blank', title: 'Refused', status: 422, code: 'validation', detail: 'Refused.', instance: '/api/v1/x', requestId: 'req_synthetic', errors: [{ source: 'body', path: '/operations/0/data/actualFinish', code: 'task.actual_finish_future', message: 'Actual finish is in the future.' }] }),
    }));
    await edit(page).click();
    await field(page).fill('2026-12-03');
    await save(page).click();
    await expect(page.getByTestId('project-taskform-error-actualFinish')).toHaveText('Actual finish is in the future.');
    await expect(field(page)).toHaveValue('2026-12-03'); // what was typed is kept as typed
  });
});

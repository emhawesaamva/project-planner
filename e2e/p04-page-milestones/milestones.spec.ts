// R2-PAGE step 3: milestones and deadlines on the project page: add, edit, delete (with the pre-flight of a milestone in use), the status menu.
// The plan is built through the API on a database of its own; the page does every write under test, with real keyboard and pointer input.
// Today of the site is Friday 2026-12-04. Synthetic names only.
import type { Page } from '@playwright/test';
import { entryTest, expect, read, write, visit, writesOf, problem, asRole, expectNoSeriousViolations, discardEdit } from '../support/entry.ts';

const test = entryTest('ms');
test.describe.configure({ mode: 'serial' });

const KEY = 'entry-miles';
interface Row { id: string; version: number; name: string; number: number | null; date: string | null; status: string; milestoneId?: string | null }
const section = (page: Page) => page.getByTestId('project-section-milestones');
const dlg = (page: Page) => page.getByTestId('dialog-milestone-form');
const form = (page: Page, name: string) => page.getByTestId(`project-milestoneform-${name}`);
const milestones = (request: Parameters<typeof read>[0], site: Parameters<typeof read>[1], bearer: string) => read<Row[]>(request, site, bearer, `/projects/${KEY}/milestones`);

test.describe('Milestones and deadlines (R2-PAGE)', () => {
  test('S04-1 [e2e] the owner adds the milestone "QA sign-off" dated +2w: the date is read back, Enter saves, the row appears last with the next number (OWN-D85), focus returns to Add milestone', async ({ page, request, entrySite, bearer }) => {
    const person = await write<{ id: string }>(request, entrySite, bearer, 'post', '/people', { name: 'Mika Miles', kind: 'team', capacity: [{ from: '2026-12-01', percent: 100 }] });
    await write(request, entrySite, bearer, 'post', '/projects', { key: KEY, title: 'Entry Miles', startDate: '2026-12-07', sizeDays: 10, lifecycle: 'active' });
    await write(request, entrySite, bearer, 'post', `/projects/${KEY}/assignments`, { personId: person.id, allocationPercent: 100 });
    await write(request, entrySite, bearer, 'post', `/projects/${KEY}/milestones`, { name: 'Design agreed', date: '2026-12-11' });
    await write(request, entrySite, bearer, 'post', `/projects/${KEY}/milestones`, { name: 'Go-live', date: '2027-01-15' });

    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    const add = page.getByRole('button', { name: 'Add milestone' });
    await add.click();
    await expect(page.getByRole('dialog', { name: 'Add milestone' })).toBeVisible();
    await expect(dlg(page).getByLabel('Name')).toBeFocused();
    await dlg(page).getByLabel('Name').fill('QA sign-off');
    await dlg(page).getByLabel(/^Date/).fill('12/19');
    await expect(page.getByTestId('project-milestoneform-weekend-date')).toHaveText('Saturday'); // the weekend warning chip
    await page.getByTestId('project-milestoneform-fix-date').click();
    await expect(dlg(page).getByLabel(/^Date/)).toHaveValue('12/18/26');
    await dlg(page).getByLabel(/^Date/).fill('+2w');
    await expect(page.getByTestId('project-milestoneform-note-date')).toHaveText('Fri 12/18/26');
    await expect(dlg(page).getByLabel('Type')).toHaveCount(0); // OWN-D37: no owner, confirmation or type on a milestone
    await dlg(page).getByLabel(/^Date/).press('Enter');
    await expect(page.getByTestId('dialog-milestone-form')).toBeHidden();
    await expect(page.getByTestId('toast-milestone')).toContainText('Milestone "QA sign-off" added.');
    await expect(add).toBeFocused();
    expect(sent).toHaveLength(1);
    expect(sent[0]?.method).toBe('POST');
    expect(sent[0]?.path).toMatch(/^\/projects\/prj_[^/]+\/milestones$/);
    expect(sent[0]?.body).toEqual({ kind: 'milestone', name: 'QA sign-off', date: '2026-12-18', doneWhen: null });
    // OWN-D85: added last, so number 3, although it is dated before Go-live (1/15)
    await expect(page.getByTestId('project-milestone-3-name')).toContainText('QA sign-off');
    await expect(page.getByTestId('project-milestone-3-date')).toContainText('Fri 12/18/26');
    await expect(page.getByTestId('project-milestone-2-name')).toContainText('Go-live');
    await expect(section(page)).not.toContainText('❓'); // OWN-D37: no date confirmation
  });

  test('R2-PAGE [e2e] a blank name and an unreadable date send nothing and are written under their fields; a deadline needs its date and type; a deadline before the start warns once after the save', async ({ page, entrySite }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    await page.getByRole('button', { name: 'Add milestone' }).click();
    await dlg(page).getByLabel(/^Date/).fill('soon');
    await form(page, 'save').click();
    await expect(page.getByTestId('project-milestoneform-error-name')).toHaveText('Enter a name.');
    await expect(page.getByTestId('project-milestoneform-error-date')).toHaveText('Not a date — try +2w, mon, eom or 2/17/27');
    await expect(dlg(page).getByLabel('Name')).toBeFocused();
    await expect(dlg(page).getByLabel('Name')).toHaveAttribute('aria-invalid', 'true');
    await expectNoSeriousViolations(page, 'the milestone dialog with errors');
    await page.keyboard.press('Escape');
    await discardEdit(page); // OWN-D71
    await expect(page.getByTestId('dialog-milestone-form')).toBeHidden();
    expect(sent).toEqual([]);

    const addDeadline = page.getByRole('button', { name: 'Add deadline' });
    await addDeadline.click();
    await expect(page.getByRole('dialog', { name: 'Add deadline' })).toBeVisible();
    await expect(dlg(page).getByLabel(/Done when/)).toHaveCount(0);
    await dlg(page).getByLabel('Name').fill('Audit window');
    await form(page, 'save').click();
    await expect(page.getByTestId('project-milestoneform-error-date')).toHaveText('Enter the date of the deadline.');
    await expect(page.getByTestId('project-milestoneform-error-deadlineType')).toHaveText('Choose hard or soft.');
    await dlg(page).getByLabel(/^Date/).fill('2026-12-01');
    await dlg(page).getByLabel('Type').selectOption('hard');
    await form(page, 'save').click();
    await expect(page.getByTestId('dialog-milestone-form')).toBeHidden();
    const toast = page.getByTestId('toast-milestone');
    await expect(toast).toContainText('Deadline "Audit window" added.');
    await expect(toast).toContainText("is before the project's start date"); // the write's warning, once, in the same quiet toast
    await expect(toast).toContainText('12/1/26');
    await expect(addDeadline).toBeFocused();
    expect(sent.map((w) => w.body)).toEqual([{ kind: 'deadline', name: 'Audit window', date: '2026-12-01', doneWhen: null, deadlineType: 'hard' }]);
    await expect(page.getByTestId('project-deadlines-table')).toContainText('Audit window');
    await expect(page.getByTestId('project-deadlines-table')).toContainText('Hard');
  });

  test('R2-PAGE [e2e] the owner edits a milestone: only the changed field is sent with If-Match, the preview line says the End date move before the save, focus returns to Edit', async ({ page, entrySite }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    const edit = page.getByRole('button', { name: 'Edit milestone Go-live' });
    await edit.click();
    await expect(page.getByRole('dialog', { name: 'Edit milestone' })).toBeVisible();
    await expect(dlg(page).getByLabel('Name')).toHaveValue('Go-live');
    await expect(dlg(page).getByLabel(/^Date/)).toHaveValue('1/15/27');
    await dlg(page).getByLabel(/^Date/).fill('+1w'); // from the milestone's own date
    await expect(page.getByTestId('project-milestoneform-note-date')).toHaveText('Fri 1/22/27');
    await expect(page.getByTestId('project-milestoneform-preview')).toContainText('End date 1/15/27 → 1/22/27');
    await form(page, 'save').click();
    await expect(page.getByTestId('dialog-milestone-form')).toBeHidden();
    expect(sent).toHaveLength(1);
    expect(sent[0]?.method).toBe('PATCH');
    expect(sent[0]?.ifMatch).toMatch(/^"\d+"$/);
    expect(sent[0]?.body).toEqual({ date: '2027-01-22' });
    await expect(page.getByTestId('project-milestone-2-date')).toContainText('Fri 1/22/27');
    await expect(page.getByTestId('project-header-end')).toContainText('1/22/27');
    await expect(edit).toBeFocused();
    // Save with nothing changed sends nothing
    await edit.click();
    await form(page, 'save').click();
    await expect(page.getByTestId('dialog-milestone-form')).toBeHidden();
    expect(sent).toHaveLength(1);
  });

  test('R2-PAGE [e2e] the status menu marks a milestone done from the keyboard (with its open task listed first, R3-FLUENT: one change set that names the version); the warning about its open task is said once; a refusal is said in the section', async ({ page, request, entrySite, bearer }) => {
    const rows = await milestones(request, entrySite, bearer);
    const design = rows.find((row) => row.name === 'Design agreed');
    await write(request, entrySite, bearer, 'post', `/projects/${KEY}/tasks`, { name: 'Draft the design', milestoneId: design?.id ?? '' });
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    const pill = page.getByTestId(`project-milestone-status-${design?.id ?? ''}`);
    await expect(pill).toContainText('Upcoming');
    await pill.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menu', { name: 'Status of milestone Design agreed' })).toBeVisible();
    await expect(page.getByRole('menuitemradio', { name: 'Upcoming' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Mark milestone done' })).toBeVisible();
    await expect(page.getByRole('checkbox', { name: 'Draft the design' })).not.toBeChecked();
    expect(sent).toHaveLength(0);
    await page.keyboard.press('Enter');
    await expect(pill).toContainText('Done');
    await expect(pill).toBeFocused();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: 'POST', path: '/changes', body: { operations: [{ op: 'update', entity: 'milestones', id: design?.id, expectedVersion: design?.version, data: { status: 'done' } }] } });
    await expect(page.getByTestId('toast-warning')).toContainText('marked done');
    // Esc closes the menu without a write
    await pill.click();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(pill).toBeFocused();
    expect(sent).toHaveLength(1);
    // a refusal (a faked 403) is written in the section and nothing changes
    await page.route('**/api/v1/milestones/*/status', (route) => route.fulfill(problem(403, 'forbidden')));
    await pill.click();
    await page.getByRole('menuitemradio', { name: 'Upcoming' }).click();
    await expect(page.getByTestId('project-milestones-status-error')).toHaveText('You do not have permission to change this milestone.');
    await expect(pill).toContainText('Done');
    await page.unroute('**/api/v1/milestones/*/status');
  });

  test('P04-AC-21 [e2e] deleting a milestone that a task and a dependency use is refused with the counts and offers "Detach and delete", which sends detach=true', async ({ page, request, entrySite, bearer }) => {
    const design = (await milestones(request, entrySite, bearer)).find((row) => row.name === 'Design agreed');
    await write(request, entrySite, bearer, 'post', `/projects/${KEY}/dependencies`, { type: 'decision', title: 'Budget approved', milestoneId: design?.id ?? '' });
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    page.on('dialog', () => { throw new Error('a native dialog was opened'); });
    const remove = page.getByRole('button', { name: 'Delete milestone Design agreed' });
    await remove.click();
    const confirm = page.getByRole('dialog', { name: 'Delete milestone' });
    await expect(confirm).toContainText('Design agreed');
    await expect(page.getByTestId('project-milestoneform-delete-cancel')).toBeFocused();
    await page.getByTestId('project-milestoneform-delete-confirm').click();
    const referenced = page.getByTestId('project-milestoneform-delete-referenced');
    await expect(referenced).toContainText('1 task and 1 dependency reference this milestone.');
    await expect(confirm).toBeVisible();
    const detach = page.getByRole('button', { name: 'Detach and delete' });
    await expect(detach).toBeVisible();
    await expectNoSeriousViolations(page, 'the delete pre-flight');
    await detach.click();
    await expect(confirm).toBeHidden();
    expect(sent.map((w) => `${w.method} ${w.query}`)).toEqual(['DELETE ', 'DELETE ?detach=true']);
    for (const w of sent) expect(w.ifMatch).toMatch(/^"\d+"$/);
    await expect(page.getByTestId('toast-milestone')).toContainText('Milestone "Design agreed" deleted.');
    await expect(section(page)).not.toContainText('Design agreed');
    await expect(page.getByRole('button', { name: 'Add milestone' })).toBeFocused(); // the row is gone
    // the task and the dependency are still there, with no milestone
    await expect(page.getByTestId('project-section-tasks')).toContainText('Draft the design');
    const tasks = await read<Row[]>(request, entrySite, bearer, `/projects/${KEY}/tasks`);
    expect(tasks.find((task) => task.name === 'Draft the design')?.milestoneId).toBeNull();
    // a milestone nothing uses is deleted at the first confirm
    await page.getByRole('button', { name: 'Delete milestone QA sign-off' }).click();
    await page.getByTestId('project-milestoneform-delete-confirm').click();
    await expect(page.getByRole('dialog', { name: 'Delete milestone' })).toBeHidden();
    expect(sent.map((w) => `${w.method} ${w.query}`)).toEqual(['DELETE ', 'DELETE ?detach=true', 'DELETE ']);
  });

  test('R2-PAGE [e2e] a save after the milestone changed elsewhere stays in the dialog with the input kept and says so; the page is read again', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const edit = page.getByRole('button', { name: 'Edit milestone Go-live' });
    await edit.click();
    await dlg(page).getByLabel('Name').fill('Go-live (mine)');
    const row = (await milestones(request, entrySite, bearer)).find((m) => m.name === 'Go-live');
    await write(request, entrySite, bearer, 'patch', `/milestones/${row?.id ?? ''}`, { name: 'Go-live (theirs)' }, row?.version);
    await form(page, 'save').click();
    const error = page.getByTestId('project-milestoneform-error');
    await expect(error).toContainText('Someone changed this since you opened it.');
    await expect(error).toHaveAttribute('role', 'alert');
    await expect(dlg(page).getByLabel('Name')).toHaveValue('Go-live (mine)');
    await form(page, 'cancel').click();
    await discardEdit(page); // OWN-D71
    await expect(page.getByTestId('dialog-milestone-form')).toBeHidden();
    await expect(section(page)).toContainText('Go-live (theirs)'); // re-read after the refusal
    await expect(page.getByRole('button', { name: 'Edit milestone Go-live (theirs)' })).toBeVisible();
  });

  test('OWN-D126 [e2e] a deadline, a task and a wait changed elsewhere: Save again keeps mine with the version read then', async ({ page, request, entrySite, bearer }) => {
    const deadline = await write<Row>(request, entrySite, bearer, 'post', `/projects/${KEY}/milestones`, { kind: 'deadline', name: 'Audit window', date: '2027-02-12', deadlineType: 'hard' });
    const wait = await write<Row>(request, entrySite, bearer, 'post', `/projects/${KEY}/waits`, { name: 'Vendor reply', startDate: '2026-12-14', days: 2 });
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await page.getByTestId(`project-milestone-edit-${deadline.id}`).click();
    await dlg(page).getByLabel('Name').fill('Audit window (mine)');
    await write(request, entrySite, bearer, 'patch', `/milestones/${deadline.id}`, { date: '2027-02-19' }, deadline.version);
    await form(page, 'save').click();
    await expect(form(page, 'error')).toContainText('Save again to keep your values');
    await form(page, 'save').click();
    await expect(dlg(page)).toBeHidden();
    expect((await milestones(request, entrySite, bearer)).find((row) => row.id === deadline.id)).toMatchObject({ name: 'Audit window (mine)', date: '2027-02-19' });

    const task = await write<Row>(request, entrySite, bearer, 'post', `/projects/${KEY}/tasks`, { name: 'Draft the notice', effortDays: 1 });
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await page.getByRole('button', { name: 'Edit task Draft the notice' }).click();
    await page.getByTestId('project-taskform-name').fill('Draft the notice (mine)');
    await write(request, entrySite, bearer, 'patch', `/tasks/${task.id}`, { effortDays: 2 }, task.version);
    await page.getByTestId('project-taskform-save').click();
    await expect(page.getByTestId('project-taskform-error')).toContainText('Save again to keep your values');
    await page.getByTestId('project-taskform-save').click();
    await expect(page.getByTestId('dialog-task-form')).toBeHidden();
    expect((await read<(Row & { effortDays: number })[]>(request, entrySite, bearer, `/projects/${KEY}/tasks`)).find((row) => row.id === task.id)).toMatchObject({ name: 'Draft the notice (mine)', effortDays: 2 });

    await page.getByTestId(`project-wait-${wait.id}-edit`).click();
    await page.getByTestId('project-waitform-name').fill('Vendor reply (mine)');
    await write(request, entrySite, bearer, 'patch', `/waits/${wait.id}`, { days: 3 }, wait.version);
    await page.getByTestId('project-waitform-save').click();
    await expect(page.getByTestId('project-waitform-error')).toContainText('Save again to keep your values');
    await page.getByTestId('project-waitform-save').click();
    await expect(page.getByTestId('dialog-wait-form')).toBeHidden();
    const [stored] = (await read<(Row & { days: number })[]>(request, entrySite, bearer, `/projects/${KEY}/waits`)).filter((row) => row.id === wait.id);
    expect(stored).toMatchObject({ name: 'Vendor reply (mine)', days: 3 });
  });

  test('OWN-D126 [e2e] while the page is still being read again after a conflict, Esc and Cancel ask before what was typed is dropped, and Save waits for the version read', async ({ page, request, entrySite, bearer }) => {
    const row = await write<Row>(request, entrySite, bearer, 'post', `/projects/${KEY}/milestones`, { name: 'Slow answer', date: '2027-02-05' });
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    let release = (): void => undefined;
    const conflict = async (typed: string, theirs: string) => {
      await page.getByTestId(`project-milestone-edit-${row.id}`).click();
      await form(page, 'name').fill(typed);
      const now = (await milestones(request, entrySite, bearer)).find((one) => one.id === row.id);
      await write(request, entrySite, bearer, 'patch', `/milestones/${row.id}`, { date: theirs }, now?.version);
      const held = new Promise<void>((resolve) => { release = resolve; });
      await page.route('**/api/v1/**', async (route) => { if (route.request().method() === 'GET') await held; await route.fallback(); });
      await form(page, 'save').click();
      await expect(form(page, 'error')).toContainText('Save again to keep your values');
      await expect(form(page, 'save')).toBeDisabled(); // the version it needs is not there yet
    };
    await conflict('Slow answer (mine)', '2027-02-08');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('dialog-unsaved')).toBeVisible();
    await page.getByTestId('dialog-unsaved-keep').click();
    await expect(form(page, 'name')).toHaveValue('Slow answer (mine)');
    release();
    await expect(form(page, 'save')).toBeEnabled();
    await form(page, 'save').click();
    await expect(dlg(page)).toBeHidden();
    await page.unrouteAll({ behavior: 'wait' });
    expect((await milestones(request, entrySite, bearer)).find((one) => one.id === row.id)).toMatchObject({ name: 'Slow answer (mine)', date: '2027-02-08' });

    await conflict('Slow answer (dropped)', '2027-02-09');
    await form(page, 'cancel').click();
    await discardEdit(page);
    await expect(dlg(page)).toBeHidden();
    release();
    await page.unrouteAll({ behavior: 'wait' });
    await expect(page.getByTestId(`project-milestone-edit-${row.id}`)).toBeFocused();
    expect((await milestones(request, entrySite, bearer)).find((one) => one.id === row.id)).toMatchObject({ name: 'Slow answer (mine)', date: '2027-02-09' });
  });

  test('OWN-D126 [e2e] text shaped like a secret in a milestone and in a wait is marked while typed: Save is off, no save and no preview is sent, and the message does not repeat it', async ({ page, entrySite }) => {
    const shaped = ['123', '45', '6789'].join('-');
    const marked = 'This text looks like a number shaped like a Social Security number. Remove it and save again.';
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const bodies: string[] = [];
    page.on('request', (one) => { if (one.method() !== 'GET') bodies.push(one.postData() ?? ''); });
    await page.getByTestId('project-milestone-add').click();
    await form(page, 'date').fill('+2w');
    await form(page, 'name').fill('Call the vendor');
    await expect(form(page, 'preview')).toBeVisible(); // the form does ask for a preview with its texts
    expect(bodies.some((body) => body.includes('Call the vendor'))).toBe(true);
    await form(page, 'name').fill(`Call ${shaped}`);
    await expect(form(page, 'error-name')).toHaveText(marked);
    await expect(form(page, 'name')).toHaveAttribute('aria-invalid', 'true');
    await expect(form(page, 'save')).toBeDisabled();
    await form(page, 'name').press('Enter');
    await expectNoSeriousViolations(page, 'a marked field in a dialog'); // takes longer than the 300 ms before a preview is asked
    await expect(form(page, 'preview')).toHaveCount(0);
    expect(bodies.filter((body) => body.includes(shaped))).toEqual([]);
    await form(page, 'name').fill('Call the vendor');
    await expect(form(page, 'preview')).toBeVisible();
    await expect(form(page, 'error-name')).toHaveCount(0);
    await expect(form(page, 'save')).toBeEnabled();
    await form(page, 'cancel').click();
    await discardEdit(page);

    await page.getByTestId('project-wait-add').click();
    await page.getByTestId('project-waitform-description').fill(shaped);
    await expect(page.getByTestId('project-waitform-error-description')).toHaveText(marked);
    await expect(page.getByTestId('project-waitform-save')).toBeDisabled();
    await page.getByTestId('project-waitform-cancel').click();
    await discardEdit(page);
    expect(bodies.filter((body) => body.includes(shaped))).toEqual([]);
  });

  test('R2-PAGE [e2e] a role that may not write sees the milestones with no Add, Edit, Delete or status menu; axe finds no serious violation at 1440, 900 and 390 px', async ({ page, entrySite }) => {
    for (const width of [1440, 900, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
      await expectNoSeriousViolations(page, `the Milestones section with controls at ${width} px`);
      await page.getByRole('button', { name: 'Add deadline' }).click();
      await expect(page.getByTestId('dialog-milestone-form')).toBeVisible();
      await expectNoSeriousViolations(page, `the deadline dialog at ${width} px`);
      const box = await page.getByTestId('dialog-milestone-form').boundingBox();
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
      await page.keyboard.press('Escape');
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const role of ['viewer', 'contributor']) {
      await asRole(page, role);
      await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
      await expect(section(page)).toContainText('Go-live (theirs)');
      await expect(section(page).getByRole('button')).toHaveCount(0);
      await expect(section(page).getByRole('columnheader', { name: 'Actions' })).toHaveCount(0);
      await page.unroute('**/api/v1/auth/session');
    }
  });
});

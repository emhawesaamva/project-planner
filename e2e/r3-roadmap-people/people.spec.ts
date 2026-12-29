// R3-COMFORT (OWN-D142): the people of a project, edited from its Roadmap row. The plan is built through the API on a database of its own; the page does every
// write under test. Today of the site is Friday 2026-12-04. Synthetic names only.
import type { APIRequestContext, Page } from '@playwright/test';
import { asRole, discardEdit, entryTest, expect, expectNoSeriousViolations, problem, read, visit, write, writesOf } from '../support/entry.ts';
import type { Site } from '../support/entry.ts';

const test = entryTest('rp');
test.describe.configure({ mode: 'serial' });

interface Row { id: string; version: number; personId: string; allocationPercent: number | null; role: string | null }
interface Person { id: string; name: string }
const KEY = 'people-main';
let avery: Person;
let blake: Person;
let kept: Row;

const rows = (request: APIRequestContext, site: Site, bearer: string) => read<Row[]>(request, site, bearer, `/projects/${KEY}/assignments`);
const control = (page: Page) => page.getByTestId(`roadmap-people-${KEY}`);
const bar = (page: Page) => page.getByTestId(`roadmap-bar-${KEY}`);
const panel = (page: Page) => page.getByTestId('roadmap-people-panel');
const undo = async (page: Page): Promise<void> => {
  await page.getByTestId('toast-button-undo').last().click();
  await expect(page.getByTestId('toast-undone').last()).toBeVisible();
};

test.beforeAll(async ({ playwright, entrySite, bearer }) => {
  const request = await playwright.request.newContext();
  const add = <T,>(path: string, body: Record<string, unknown>) => write<T>(request, entrySite, bearer, 'post', path, body);
  avery = await add('/people', { name: 'Avery', kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }] });
  blake = await add('/people', { name: 'Blake', kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }] });
  await add('/projects', { key: KEY, title: 'People Main', startDate: '2026-12-07', lifecycle: 'active', sizeDays: 10 });
  await add('/projects', { key: 'people-empty', title: 'A project with a name long enough to need more than one line in the name column of the Roadmap', startDate: '2026-12-07', lifecycle: 'active' });
  kept = await add(`/projects/${KEY}/assignments`, { personId: avery.id, allocationPercent: 50, role: 'Lead' });
  await request.dispose();
});

test.describe('People on a project, from the Roadmap', () => {
  test('OWN-D142 [e2e] by mouse: the control names the count, the panel lists person, role and allocation; the End date and the load are said before the save; one write; the chart redraws; one Undo from the toast restores both', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, '/roadmap', 'roadmap-ready');
    const sent = writesOf(page);
    await expect(control(page)).toHaveText('1 person');
    await expect(control(page)).toHaveAccessibleName('1 person on People Main');
    const before = (await bar(page).getAttribute('data-end')) as string;
    await control(page).click();
    await expect(page.getByRole('dialog', { name: 'People on People Main' })).toBeVisible();
    await expect(page.getByTestId(`roadmap-people-row-${kept.id}`)).toContainText('AveryLead50%');
    const end = page.getByTestId('roadmap-people-end');
    const was = (await end.textContent()) as string;
    expect(was).toBe('End date 1/5/27 (calculated)');

    await page.getByTestId(`roadmap-people-edit-${kept.id}`).click();
    await expect(page.getByRole('dialog', { name: 'Edit person on project' })).toContainText('Avery');
    await page.getByTestId('project-assignmentform-edit-allocation').fill('100%');
    const line = page.getByTestId('project-assignmentform-edit-preview');
    await expect(line).toHaveText(/^Load changes: Avery, Dec 2026 to Jan 2027, most in \w{3} \d{4}: [\d.]+% → [\d.]+%\. End date 1\/5\/27 → 12\/18\/26\.$/);
    expect(sent).toEqual([]);
    await page.getByTestId('project-assignmentform-edit-save').click();
    await expect(page.getByTestId('dialog-assignment-edit')).toBeHidden();
    await expect(page.getByTestId('toast-assignment')).toContainText('Changes to Avery saved.');
    expect(sent.map((one) => [one.method, one.path, one.body])).toEqual([['PATCH', `/assignments/${kept.id}`, { allocationPercent: 100 }]]);
    await expect(panel(page)).toBeVisible();
    await expect(page.getByTestId(`roadmap-people-allocation-${kept.id}`)).toHaveText('100%');
    await expect(end).toHaveText('End date 12/18/26 (calculated)');
    await expect(bar(page)).toHaveAttribute('data-end', '2026-12-18');
    await undo(page); // the panel is not modal: the toast is in reach
    await expect(page.getByTestId(`roadmap-people-allocation-${kept.id}`)).toHaveText('50%');
    await expect(end).toHaveText(was);
    await expect(bar(page)).toHaveAttribute('data-end', before);
    expect((await rows(request, entrySite, bearer))[0]).toMatchObject({ allocationPercent: 50, role: 'Lead' });
    await panel(page).getByRole('button', { name: 'Close' }).click();
    await expect(panel(page)).toHaveCount(0);
    await expect(control(page)).toBeFocused();
    await expect(page).toHaveURL(/\/roadmap$/);
  });

  test('OWN-D142 [e2e] by keyboard: the control comes after the link of the row; Esc closes a form and then the panel, each time back to what opened it; a changed form asks first; the keys of the form do not zoom the chart', async ({ page, entrySite }) => {
    await visit(page, entrySite, '/roadmap', 'roadmap-ready');
    const sent = writesOf(page);
    await page.getByTestId(`roadmap-open-${KEY}`).focus();
    await page.keyboard.press('Tab');
    await expect(control(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'People on People Main' })).toBeFocused();
    await expect(page.getByTestId('roadmap-people-add')).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(page.getByTestId('roadmap-people-add')).toBeFocused();
    await page.keyboard.press('Tab'); // the table's own scroll box
    await page.keyboard.press('Tab');
    const edit = page.getByRole('button', { name: 'Edit Avery on the project' });
    await expect(edit).toBeFocused();
    await page.keyboard.press('Enter');
    const field = page.getByTestId('project-assignmentform-edit-allocation');
    await expect(field).toBeFocused();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('60+');
    await expect(page.getByTestId('roadmap-chart')).toHaveAttribute('data-zoom', 'month');
    await page.keyboard.press('Escape');
    await discardEdit(page);
    await expect(page.getByTestId('dialog-assignment-edit')).toBeHidden();
    await expect(panel(page)).toBeVisible();
    await expect(edit).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(field).toBeFocused();
    await page.keyboard.press('Escape'); // nothing changed: no question
    await expect(page.getByTestId('dialog-assignment-edit')).toBeHidden();
    await expect(edit).toBeFocused();
    await expect(panel(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(panel(page)).toHaveCount(0);
    await expect(control(page)).toBeFocused();
    expect(sent).toEqual([]);
  });

  test('OWN-D142 [e2e] add a person and remove one: who is on the project is not offered again, the load is said before both, each is one change set, and Undo takes it back', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, '/roadmap', 'roadmap-ready');
    const sent = writesOf(page);
    await control(page).click();
    await page.getByTestId('roadmap-people-add').click();
    const person = page.getByTestId('project-assignmentform-personId');
    await expect(person.locator('option')).toHaveText(['Choose…', 'Blake']);
    await page.getByTestId('project-assignmentform-save').click();
    await expect(page.getByTestId('project-assignmentform-error-personId')).toHaveText('Choose a person.');
    await person.selectOption(blake.id);
    await page.getByTestId('project-assignmentform-allocation').fill('120');
    await page.getByTestId('project-assignmentform-save').click();
    await expect(page.getByTestId('project-assignmentform-error-allocation')).toBeVisible();
    expect(sent).toEqual([]);
    await page.getByTestId('project-assignmentform-allocation').fill('50');
    await expect(page.getByTestId('project-assignmentform-preview')).toHaveText(/^Load changes: Avery, .*; Blake, .*\. End date/); // the project ends sooner, so theirs changes too
    await expect(page.getByTestId('project-assignmentform-preview')).toContainText('End date 1/5/27 → 12/18/26');
    await page.getByTestId('project-assignmentform-save').click();
    await expect(page.getByTestId('toast-assignment')).toContainText('Blake added to the project.');
    await expect(control(page)).toHaveText('2 people');
    await undo(page);
    await expect(control(page)).toHaveText('1 person');
    expect(await rows(request, entrySite, bearer)).toHaveLength(1);

    sent.length = 0;
    await page.getByRole('button', { name: 'Remove Avery from the project' }).click();
    const confirm = page.getByRole('dialog', { name: 'Remove person' });
    await expect(confirm).toContainText('Remove Avery from this project?');
    await expect(page.getByTestId('project-assignmentform-delete-preview')).toHaveText(/^Load changes: Avery, /);
    await page.getByTestId('project-assignmentform-delete-confirm').click();
    await expect(page.getByTestId('toast-assignment')).toContainText('Avery removed from the project.');
    expect(sent.map((one) => one.method)).toEqual(['DELETE']);
    await expect(control(page)).toHaveText('No people');
    await expect(panel(page)).toContainText('No one is assigned yet');
    await expect(page.getByTestId('roadmap-people-add')).toBeFocused();
    await undo(page);
    await expect(control(page)).toHaveText('1 person');
    expect((await rows(request, entrySite, bearer))[0]).toMatchObject({ id: kept.id, allocationPercent: 50, role: 'Lead' });
  });

  test('OWN-D142 [e2e] a refused save writes nothing, says why and keeps what was typed; a change made by someone else meanwhile is not passed over', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, '/roadmap', 'roadmap-ready');
    await control(page).click();
    await page.getByTestId('roadmap-people-add').click();
    await page.getByTestId('project-assignmentform-personId').selectOption(blake.id);
    await write(request, entrySite, bearer, 'post', `/projects/${KEY}/assignments`, { personId: blake.id, allocationPercent: 10 }); // in another window
    await page.getByTestId('project-assignmentform-save').click();
    await expect(page.getByTestId('dialog-assignment-form').getByRole('alert').first()).toBeVisible();
    await expect(page.getByTestId('dialog-assignment-form')).toBeVisible();
    expect(await rows(request, entrySite, bearer)).toHaveLength(2);
    await page.getByTestId('project-assignmentform-cancel').click();
    if (await page.getByTestId('dialog-unsaved').isVisible()) await discardEdit(page);
    const other = (await rows(request, entrySite, bearer)).find((row) => row.personId === blake.id) as Row;
    const gone = await request.delete(`${entrySite.api.baseUrl}/api/v1/assignments/${other.id}`, { headers: { authorization: `Bearer ${bearer}`, 'if-match': `"${other.version}"` }, params: { reason: 'Synthetic clean-up' } });
    expect(gone.ok()).toBe(true);

    await page.reload();
    await expect(page.getByTestId('roadmap-ready')).toBeAttached();
    await control(page).click();
    await page.getByTestId(`roadmap-people-edit-${kept.id}`).click();
    const field = page.getByTestId('project-assignmentform-edit-allocation');
    await field.fill('70');
    await page.route(`**/api/v1/assignments/${kept.id}`, (route) => route.fulfill(problem(422, 'validation_failed', [{ path: 'allocationPercent', code: 'assignment.allocation_invalid', message: 'Refused.' }])));
    await page.getByTestId('project-assignmentform-edit-save').click();
    await expect(page.getByTestId('dialog-assignment-edit').getByRole('alert').first()).toBeVisible();
    await expect(field).toHaveValue('70');
    await page.unroute(`**/api/v1/assignments/${kept.id}`);
    const now = (await rows(request, entrySite, bearer))[0] as Row;
    expect(now.allocationPercent).toBe(50);
    await write(request, entrySite, bearer, 'patch', `/assignments/${kept.id}`, { allocationPercent: 40 }, now.version);
    await page.getByTestId('project-assignmentform-edit-save').click();
    await expect(page.getByTestId('project-assignmentform-edit-error')).toContainText('Someone changed this since you opened it. Save again to keep your values');
    await expect(field).toHaveValue('70');
    expect((await rows(request, entrySite, bearer))[0]?.allocationPercent).toBe(40);
    await page.getByTestId('project-assignmentform-edit-save').click(); // said: a second Save keeps mine
    await expect(page.getByTestId('toast-assignment')).toBeVisible();
    await expect(page.getByTestId(`roadmap-people-allocation-${kept.id}`)).toHaveText('70%');
  });

  test('OWN-D142 [e2e] with a person filter, removing that person takes the row away and not the panel; closing it leaves the keyboard on the page', async ({ page, entrySite }) => {
    await visit(page, entrySite, `/roadmap?person=${avery.id}`, 'roadmap-ready');
    await control(page).click();
    await page.getByRole('button', { name: 'Remove Avery from the project' }).click();
    await page.getByTestId('project-assignmentform-delete-confirm').click();
    await expect(bar(page)).toHaveCount(0);
    await expect(panel(page)).toContainText('No one is assigned yet');
    await page.getByTestId('roadmap-people-add').click(); // the page still asks about a changed form
    await page.getByTestId('project-assignmentform-role').fill('Tester');
    await page.keyboard.press('Escape');
    await discardEdit(page);
    await expect(panel(page)).toBeVisible();
    await undo(page);
    await expect(bar(page)).toBeVisible();
    await page.getByTestId('roadmap-people-add').focus();
    await page.keyboard.press('Escape');
    await expect(panel(page)).toHaveCount(0);
    await expect(control(page)).toBeFocused();
  });

  test('OWN-D142 [e2e] a viewer and a contributor have no control, and nothing is read for them; the link of the row and its toggle work as before', async ({ page, entrySite }) => {
    for (const role of ['viewer', 'contributor']) {
      await asRole(page, role);
      await visit(page, entrySite, '/roadmap', 'roadmap-ready');
      await expect(bar(page)).toBeVisible();
      await expect(page.locator('.gantt-people')).toHaveCount(0);
      await page.unroute('**/api/v1/auth/session');
    }
    await page.reload();
    await expect(control(page)).toBeVisible();
    const label = page.getByTestId(`roadmap-label-${KEY}`);
    await label.click();
    await expect(label).toHaveAttribute('aria-expanded', 'true');
    await page.getByTestId(`roadmap-open-${KEY}`).click();
    await expect(page).toHaveURL(new RegExp(`/projects/${KEY}$`));
  });

  test('OWN-D142 [e2e] axe is clean with the panel and with each dialog open at 1440, 900 and 390 px; the control lies inside its row and the name column keeps its width', async ({ page, entrySite }) => {
    await visit(page, entrySite, '/roadmap', 'roadmap-ready');
    for (const width of [1440, 900, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.reload();
      await expect(page.getByTestId('roadmap-ready')).toBeAttached();
      for (const key of [KEY, 'people-empty']) {
        const cell = await page.getByTestId(`roadmap-row-${key}`).locator('.gantt-label').boundingBox();
        const box = await page.getByTestId(`roadmap-people-${key}`).boundingBox();
        const goal = await page.getByTestId(`roadmap-row-${key}`).locator('.gantt-sub').boundingBox();
        expect(goal && cell && goal.y + goal.height <= cell.y + cell.height + 1, `the goal line of ${key}`).toBe(true); // a title of two lines leaves it whole
        if (!cell || !box) throw new Error('no box');
        expect(cell.width).toBe(width < 768 ? 160 : 350);
        expect(box.height).toBeGreaterThanOrEqual(24);
        expect(box.x >= cell.x && box.x + box.width <= cell.x + cell.width && box.y >= cell.y && box.y + box.height <= cell.y + cell.height, `${key} at ${width} px`).toBe(true);
      }
      await control(page).click();
      await expect(page.getByTestId('roadmap-people-table')).toBeVisible();
      await expectNoSeriousViolations(page, `the People panel at ${width} px`);
      await page.screenshot({ path: test.info().outputPath(`panel-${width}.png`) });
      for (const [opener, dialog] of [[`roadmap-people-edit-${kept.id}`, 'dialog-assignment-edit'], ['roadmap-people-add', 'dialog-assignment-form'], [`roadmap-people-remove-${kept.id}`, 'dialog-assignment-delete']] as const) {
        await page.getByTestId(opener).click();
        await expect(page.getByTestId(dialog)).toBeVisible();
        await expectNoSeriousViolations(page, `${dialog} at ${width} px`);
        await page.screenshot({ path: test.info().outputPath(`${dialog}-${width}.png`) });
        await page.keyboard.press('Escape');
        await expect(page.getByTestId(dialog)).toBeHidden();
      }
    }
  });
});

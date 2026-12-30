// OWN-D169: someone leaves: the open dependencies they own on their page and in the warning, Hand over… on each project row of their page, and a preview line
// that never says a day that stands in for an End date. The plan is built through the API on a site of its own. Today is Friday 2026-12-04. Synthetic names only.
import type { APIRequestContext, Page } from '@playwright/test';
import { asRole, entryTest, expect, expectNoSeriousViolations, problem, read, visit, write, writesOf } from '../support/entry.ts';
import type { Site } from '../support/entry.ts';

const test = entryTest('lv');
test.describe.configure({ mode: 'serial' });

interface Row { id: string; version: number; personId: string; allocationPercent: number | null }
const id: Record<string, string> = {};
const rows = async (request: APIRequestContext, site: Site, bearer: string, key: string) => (await read<Row[]>(request, site, bearer, `/projects/${key}/assignments`)).map((row) => `${row.personId === id.lee ? 'lee' : 'nia'} ${row.allocationPercent}`);
const fits = async (page: Page, what: string): Promise<void> => {
  for (const width of [1440, 900, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoSeriousViolations(page, `${what} at ${width} px`);
    expect(await page.locator('html').evaluate((el) => el.scrollWidth - el.clientWidth), `${what} at ${width} px`).toBeLessThanOrEqual(0);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
};

test.beforeAll(async ({ playwright, entrySite, bearer }) => {
  const request = await playwright.request.newContext();
  const add = async (path: string, body: Record<string, unknown>) => (await write<{ id: string }>(request, entrySite, bearer, 'post', path, body)).id;
  const people = await read<{ id: string; name: string }[]>(request, entrySite, bearer, '/people');
  const person = async (name: string) => people.find((one) => one.name === name)?.id ?? await add('/people', { name, kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }] });
  const fresh = !people.some((one) => one.name === 'Olive Owner');
  id.lee = await person('Lee Leaver');
  id.nia = await person('Nia Next');
  id.olive = await person('Olive Owner');
  if (fresh) {
    for (const key of ['one', 'two']) {
      await add('/projects', { key: `leave-${key}`, title: `Leave ${key}`, startDate: '2026-12-07', lifecycle: 'active', sizeDays: 20 });
      await add(`/projects/leave-${key}/assignments`, { personId: id.lee, allocationPercent: 50 });
    }
    await add('/projects', { key: 'leave-done', title: 'Leave done', startDate: '2026-11-02', lifecycle: 'complete', closure: { date: '2026-11-20' }, sizeDays: 5 });
    await add('/projects/leave-done/assignments', { personId: id.lee, allocationPercent: 20 });
    await add('/projects', { key: 'leave-empty', title: 'Leave empty', startDate: '2027-01-11', lifecycle: 'active', sizeDays: 20 });
    await add('/projects/leave-one/dependencies', { type: 'decision', title: 'Signed contract', ownerId: id.lee });
    await add('/projects/leave-two/dependencies', { type: 'decision', title: 'Room booking', ownerId: id.olive, needBy: '2027-01-15' });
    await add('/projects/leave-two/dependencies', { type: 'decision', title: 'Badge list', ownerId: id.olive });
  }
  await request.dispose();
});

test('OWN-D169-AC-05 [e2e] a person on no project who owns open dependencies: their page lists each with a link to its row; a viewer reads the list without an action', async ({ page, entrySite }) => {
  await visit(page, entrySite, `/people/${id.olive}`, 'person-ready');
  await expect(page.getByTestId('state-empty-person')).toHaveText('Not on any project.');
  const table = page.getByTestId('person-dependencies-table');
  await expect(table.locator('tbody tr')).toHaveCount(2);
  await expect(table).toContainText('1/15/27');
  await expect(table).toContainText('Leave two');
  await fits(page, 'the page of an owner');
  await table.getByRole('link', { name: 'Room booking' }).click();
  await expect(page).toHaveURL(/\/projects\/leave-two#project-row-dependency-/);
  await expect(page.getByTestId('project-section-dependencies')).toContainText('Room booking');
  await asRole(page, 'viewer');
  await visit(page, entrySite, `/people/${id.lee}`, 'person-ready');
  await expect(page.getByTestId('person-dependencies-table').getByRole('link', { name: 'Signed contract' })).toBeVisible();
  await expect(page.getByTestId('person-page').getByRole('button')).toHaveCount(0);
});

test('OWN-D169-AC-06 [e2e] Edit person names the open dependencies when Status is Inactive, saves all the same, and says when they cannot be read; the refused delete that becomes Deactivate names them too', async ({ page, entrySite }) => {
  await visit(page, entrySite, '/team', 'team-table');
  const sent = writesOf(page);
  await page.getByTestId(`team-person-${id.olive}-edit`).click();
  const status = page.getByTestId('person-editform-status');
  const note = page.getByTestId('person-editform-note-status');
  await expect(note).toHaveCount(0);
  await status.selectOption({ label: 'Inactive' });
  await expect(note).toContainText('Olive Owner owns 2 open dependencies and stays the owner:');
  await expect(note).toContainText('"Room booking" (Leave two)');
  await expect(note).toContainText('"Badge list" (Leave two)');
  await expect(status).toHaveAccessibleDescription(/Room booking/);
  await fits(page, 'the Edit person dialog');
  await page.getByTestId('person-editform-save').click();
  await expect(page.getByTestId('dialog-person-edit')).toBeHidden();
  expect(sent.map((one) => one.body)).toEqual([{ active: false }]);
  await page.getByTestId('toast-button-undo').last().click();
  await expect(page.getByTestId(`team-person-${id.olive}-status`)).toHaveText('Active');

  await page.getByTestId(`team-person-${id.olive}-delete`).click();
  await page.getByTestId('person-delete-confirm').click();
  await expect(page.getByTestId('person-delete-confirm')).toHaveText('Deactivate');
  await expect(page.getByTestId('person-delete-owned')).toContainText('"Room booking" (Leave two)');
  await fits(page, 'the Deactivate dialog');
  await page.getByTestId('person-delete-cancel').click();

  await page.route(`**/api/v1/plan/people/${id.lee}*`, (route) => route.fulfill(problem(422, 'validation')));
  await page.getByTestId(`team-person-${id.lee}-edit`).click();
  await status.selectOption({ label: 'Inactive' });
  await expect(note).toContainText('could not be read');
  await expect(page.getByTestId('person-editform-save')).toBeEnabled();
});

test('OWN-D169-AC-07 [e2e] Hand over… on a project row of the Person page: that project only, one change set with Undo, focus on Projects when the row is gone; none on a closed project; a project that cannot be read is said', async ({ page, request, entrySite, bearer }) => {
  await visit(page, entrySite, `/people/${id.lee}`, 'person-ready');
  const button = (title: string) => page.getByRole('button', { name: `Hand over the work of Lee Leaver on ${title}` });
  await expect(button('Leave one')).toBeVisible();
  await expect(button('Leave two')).toBeVisible();
  await expect(page.getByTestId('person-assignments-table')).toContainText('Leave done');
  await expect(button('Leave done')).toHaveCount(0);
  await fits(page, 'the page of a leaver');

  await page.route('**/api/v1/projects/leave-two?*', (route) => route.fulfill(problem(422, 'validation')));
  await button('Leave two').click();
  await expect(page.getByTestId('state-error-person-handover')).toBeVisible();
  await page.getByTestId('person-handover-close').click();
  await expect(button('Leave two')).toBeFocused();
  await page.unroute('**/api/v1/projects/leave-two?*');

  const sent = writesOf(page);
  await button('Leave one').click();
  await expect(page.getByTestId('dialog-handover')).toBeVisible();
  await page.getByTestId('project-handover-receiver').selectOption({ label: 'Nia Next' });
  await expect(page.getByTestId('project-handover-move-dependencies')).toContainText('"Signed contract"');
  await expect(page.getByTestId('project-handoverform-save')).toBeEnabled();
  await fits(page, 'the Hand over dialog');
  await page.getByTestId('project-handoverform-save').click();
  await expect(page.getByTestId('dialog-handover')).toBeHidden();
  await expect(button('Leave one')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeFocused();
  await expect(page.getByTestId('person-no-dependencies')).toBeVisible();
  expect(sent).toHaveLength(1);
  expect(await rows(request, entrySite, bearer, 'leave-one')).toEqual(['nia 50']);
  expect(await rows(request, entrySite, bearer, 'leave-two')).toEqual(['lee 50']);
  await page.getByTestId('toast-button-undo').last().click();
  await expect(button('Leave one')).toBeVisible();
  expect(await rows(request, entrySite, bearer, 'leave-one')).toEqual(['lee 50']);
});

test('OWN-D169-AC-08 [e2e] a person added to a project with no schedule: the line says that it had no End date and the one it gets; the last person set to Inactive: that it has none any more', async ({ page, entrySite }) => {
  await visit(page, entrySite, '/projects/leave-empty', 'project-ready');
  await page.getByTestId('project-assignment-add').click();
  await page.getByTestId('project-assignmentform-personId').selectOption({ label: 'Nia Next' });
  await page.getByTestId('project-assignmentform-allocation').fill('50');
  const line = page.getByTestId('project-assignmentform-preview');
  await expect(line).toHaveText('Load changes: Nia Next, Jan to Mar 2027, most in Feb: 0% → 50%. The project had no End date; it would end 3/9/27.');
  await page.getByTestId('project-assignmentform-save').click();
  await expect(page.getByTestId('dialog-assignment-form')).toBeHidden();
  await visit(page, entrySite, '/team', 'team-table');
  await page.getByTestId(`team-person-${id.nia}-edit`).click();
  await page.getByTestId('person-editform-status').selectOption({ label: 'Inactive' });
  await expect(page.getByTestId('person-editform-preview')).toContainText(/leave-empty would have no End date any more \(\d+\/\d+\/27 now\)/);
  await expect(page.getByTestId('person-editform-preview')).not.toContainText('→ 1/11/27');
});

test('owner 2026-12-30 [e2e] a project that starts today gets its first person, whose work ends today, the very day that stood in for an End date: the line and the server say that it gains one', async ({ page, request, entrySite, bearer }) => {
  await write(request, entrySite, bearer, 'post', '/projects', { key: 'leave-today', title: 'Leave today', startDate: '2026-12-04', lifecycle: 'active', sizeDays: 1 });
  await visit(page, entrySite, '/projects/leave-today', 'project-ready');
  await page.getByTestId('project-assignment-add').click();
  await page.getByTestId('project-assignmentform-personId').selectOption({ label: 'Olive Owner' });
  const asked = page.waitForResponse((response) => response.url().endsWith('/changes/preview'));
  await page.getByTestId('project-assignmentform-allocation').fill('100');
  const { data } = (await (await asked).json()) as { data: { impact: { finishChanges: Record<string, unknown>[] } } };
  expect(data.impact.finishChanges).toMatchObject([{ projectKey: 'leave-today', before: '2026-12-04', after: '2026-12-04', hadSchedule: false, hasSchedule: true }]);
  const line = page.getByTestId('project-assignmentform-preview');
  await expect(line).toContainText('The project had no End date; it would end 12/4/26.');
  await expect(line).not.toContainText('No End date moves');
});

test('owner 2026-12-30 [e2e] a team member with capacity becomes a stakeholder: the preview names the End date that goes and does not warn that the capacity goes', async ({ page, request, entrySite, bearer }) => {
  const sam = await write<{ id: string }>(request, entrySite, bearer, 'post', '/people', { name: 'Sam Sole', kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }] });
  await write(request, entrySite, bearer, 'post', '/projects', { key: 'leave-sole', title: 'Leave sole', startDate: '2026-12-07', lifecycle: 'active', sizeDays: 5 });
  await write(request, entrySite, bearer, 'post', '/projects/leave-sole/assignments', { personId: sam.id, allocationPercent: 100 });
  await visit(page, entrySite, '/team', 'team-table');
  await page.getByTestId(`team-person-${sam.id}-edit`).click();
  const asked = page.waitForResponse((response) => response.url().endsWith('/changes/preview'));
  await page.getByTestId('person-editform-kind').selectOption({ label: 'Stakeholder' });
  const { data } = (await (await asked).json()) as { data: { warnings: { code: string }[] } };
  expect(data.warnings.map((warning) => warning.code)).toEqual(['person.stakeholder_assigned']);
  const line = page.getByTestId('person-editform-preview');
  await expect(line).toContainText('leave-sole would have no End date any more (12/11/26 now)');
  await expect(line).not.toContainText(/capacity/i);
  await page.getByTestId('person-editform-save').click();
  await expect(page.getByTestId('dialog-person-edit')).toBeHidden();
  expect(await read<{ kind: string; capacity: unknown[] }>(request, entrySite, bearer, `/people/${sam.id}`)).toMatchObject({ kind: 'stakeholder', capacity: [] });
});

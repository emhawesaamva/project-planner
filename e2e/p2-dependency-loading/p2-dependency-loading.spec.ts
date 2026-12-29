// P2 (OWN-D69): a form waits for the choice lists it depends on. The dependency dialog (projects, target milestones, people) and the Add person dialog
// (people), with the read behind a list held back or refused by `page.route`. A database of its own; synthetic names only. Today is Friday 2026-12-04.
import type { Page } from '@playwright/test';
import { entryTest, expect, read, write, visit, writesOf, problem, expectNoSeriousViolations } from '../support/entry.ts';

const test = entryTest('dl');
test.describe.configure({ mode: 'serial' });

const KEY = 'loading-deps';
const ids = { platform: '', release: '', portal: '', launch: '', person: '', stored: '' };
interface Row { id: string; title: string; target: { projectId: string; milestoneId: string | null } | null }
const dlg = (page: Page) => page.getByTestId('dialog-dependency-form');
const title = (page: Page) => page.getByTestId('project-dependencyform-title');
const project = (page: Page) => page.getByTestId('project-dependencyform-targetProjectId');
const milestone = (page: Page) => page.getByTestId('project-dependencyform-targetMilestoneId');
const save = (page: Page) => page.getByTestId('project-dependencyform-save');
const blocked = (page: Page) => page.getByTestId('project-dependencyform-blocked');
const rows = (request: Parameters<typeof read>[0], site: Parameters<typeof read>[1], bearer: string) => read<Row[]>(request, site, bearer, `/projects/${KEY}/dependencies`);

/** Holds every read of one API path until `release`; call it before the page is loaded (the section reads the same target projects). */
async function hold(page: Page, path: string): Promise<{ release: () => void }> {
  let release = (): void => undefined;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route((url) => url.pathname === `/api/v1${path}`, async (route) => { await gate; await route.continue(); });
  return { release };
}
/** Refuses every read of one API path with a 500 until `restore`. */
async function refuse(page: Page, path: string): Promise<{ restore: () => void }> {
  let broken = true;
  await page.route((url) => url.pathname === `/api/v1${path}`, (route) => (broken ? route.fulfill(problem(500, 'internal')) : route.continue()));
  return { restore: () => { broken = false; } };
}

test.describe('A form waits for its choice lists (P2, OWN-D69)', () => {
  test('OWN-D69 [e2e] add: Save is refused, with the reason, while the target milestones load; then the milestone is chosen and stored', async ({ page, request, entrySite, bearer }) => {
    const make = async (path: string, body: Record<string, unknown>) => (await write<{ id: string }>(request, entrySite, bearer, 'post', path, body)).id;
    ids.person = await make('/people', { name: 'Dana Deps', kind: 'team', capacity: [{ from: '2026-12-01', percent: 100 }] });
    await make('/projects', { key: KEY, title: 'Loading Deps', startDate: '2026-12-07', sizeDays: 10, lifecycle: 'active' });
    ids.platform = await make('/projects', { key: 'loading-platform', title: 'Platform Release', startDate: '2026-12-07', sizeDays: 5, lifecycle: 'active' });
    ids.release = await make('/projects/loading-platform/milestones', { name: 'Release 12', date: '2027-01-08' });
    ids.portal = await make('/projects', { key: 'loading-portal', title: 'Portal Launch', startDate: '2026-12-07', sizeDays: 5, lifecycle: 'active' });
    ids.launch = await make('/projects/loading-portal/milestones', { name: 'Go live', date: '2027-01-22' });

    const held = await hold(page, `/projects/${ids.platform}`);
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    await page.getByRole('button', { name: 'Add dependency' }).click();
    await title(page).fill('Platform release 12');
    await project(page).selectOption({ label: 'Platform Release' });
    await title(page).press('Enter'); // the save of the owner's report
    await expect(dlg(page)).toBeVisible();
    await expect(blocked(page)).toHaveText('Not saved. You can save when the target milestones have loaded.');
    await expect(blocked(page)).toHaveRole('status');
    await expect(milestone(page)).toBeFocused();
    await expect(milestone(page)).toHaveAttribute('aria-busy', 'true');
    await expect(milestone(page)).toHaveAccessibleDescription(/You can save when the target milestones have loaded/);
    await expect(milestone(page).locator('option')).toHaveText(['Loading…']);
    await expect(save(page)).toBeDisabled();
    await save(page).click({ force: true });
    await save(page).press('Enter');
    await expectNoSeriousViolations(page, 'the dependency dialog while the target milestones load');
    expect(sent).toEqual([]);

    held.release();
    await expect(milestone(page).locator('option')).toHaveText(['The whole project', '1. Release 12']);
    await expect(blocked(page)).toHaveText('Everything has loaded. You can save now.');
    await expect(milestone(page)).not.toHaveAttribute('aria-busy');
    await expect(save(page)).toBeEnabled();
    expect(sent).toEqual([]); // the refused save is not sent later by itself
    await milestone(page).selectOption({ label: '1. Release 12' });
    await expect(blocked(page)).toBeEmpty();
    await save(page).click();
    await expect(dlg(page)).toBeHidden();
    expect(sent).toHaveLength(1);
    const [row] = await rows(request, entrySite, bearer);
    ids.stored = row?.id ?? '';
    expect(row?.target).toMatchObject({ projectId: ids.platform, milestoneId: ids.release });
  });

  test('OWN-D69 [e2e] edit: the stored target milestone is kept while its list loads, and a changed title sends the title alone', async ({ page, request, entrySite, bearer }) => {
    const held = await hold(page, `/projects/${ids.platform}`);
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    await page.getByRole('button', { name: 'Edit dependency Platform release 12' }).click();
    await expect(milestone(page)).toHaveValue(ids.release); // named "Loading…", never "The whole project"
    await expect(milestone(page).locator('option')).toHaveText(['Loading…']);
    await title(page).fill('Platform release 12.1');
    await title(page).press('Enter');
    await expect(blocked(page)).toContainText('Not saved.');
    expect(sent).toEqual([]);
    held.release();
    await expect(milestone(page).locator('option:checked')).toHaveText('1. Release 12');
    await save(page).click();
    await expect(dlg(page)).toBeHidden();
    expect(sent.map((w) => w.body)).toEqual([{ title: 'Platform release 12.1' }]);
    expect((await rows(request, entrySite, bearer))[0]?.target).toMatchObject({ projectId: ids.platform, milestoneId: ids.release });
  });

  test('OWN-D69 [e2e] another target project waits for its own milestones; a type without a target does not wait', async ({ page, request, entrySite, bearer }) => {
    const held = await hold(page, `/projects/${ids.portal}`);
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    await page.getByRole('button', { name: 'Edit dependency Platform release 12.1' }).click();
    await expect(save(page)).toBeEnabled();
    await project(page).selectOption({ label: 'Portal Launch' });
    await expect(milestone(page).locator('option')).toHaveText(['Loading…']);
    await expect(save(page)).toBeDisabled();
    await dlg(page).getByLabel('Type').selectOption('vendor');
    await expect(save(page)).toBeEnabled();
    await expect(blocked(page)).toBeEmpty();
    await dlg(page).getByLabel('Type').selectOption('project');
    await project(page).selectOption({ label: 'Portal Launch' });
    await expect(save(page)).toBeDisabled();
    held.release();
    await milestone(page).selectOption({ label: '1. Go live' });
    await save(page).click();
    await expect(dlg(page)).toBeHidden();
    expect(sent.map((w) => w.body)).toEqual([{ target: { projectId: ids.portal, milestoneId: ids.launch } }]);
    expect((await rows(request, entrySite, bearer))[0]?.target).toMatchObject({ projectId: ids.portal, milestoneId: ids.launch });
  });

  test('OWN-D69 [e2e] the target milestones cannot be loaded: the field says so, Save stays refused, Cancel works, and Try again brings the list', async ({ page, entrySite }) => {
    const down = await refuse(page, `/projects/${ids.portal}`);
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    const edit = page.getByRole('button', { name: 'Edit dependency Platform release 12.1' });
    await edit.click();
    await expect(page.getByTestId('project-dependencyform-list-targetMilestoneId')).toContainText('The target milestones could not be loaded.');
    await expect(milestone(page)).toHaveValue(ids.launch);
    await expect(milestone(page).locator('option')).toHaveText(['Not loaded']);
    await expect(milestone(page)).toHaveAccessibleDescription(/could not be loaded/);
    await expect(save(page)).toBeDisabled();
    await title(page).press('Enter');
    await expect(blocked(page)).toHaveText('Not saved. You cannot save until the target milestones have loaded. Choose Try again, or cancel.');
    await expect(milestone(page)).toBeFocused();
    await expectNoSeriousViolations(page, 'the dependency dialog when the target milestones could not be loaded');
    await page.getByTestId('project-dependencyform-cancel').click();
    await expect(dlg(page)).toBeHidden();

    await edit.click();
    const again = page.getByRole('button', { name: 'Try again to load the target milestones' });
    await again.click(); // still down
    await expect(again).toBeVisible();
    await expect(milestone(page)).toBeFocused();
    down.restore();
    await again.click();
    await expect(milestone(page).locator('option:checked')).toHaveText('1. Go live');
    await expect(again).toHaveCount(0);
    await expect(save(page)).toBeEnabled();
    expect(sent).toEqual([]);
  });

  test('OWN-D69 [e2e] the projects and the owners are waited for in the same way; the stored ones are kept', async ({ page, entrySite }) => {
    const projects = await hold(page, '/projects');
    const people = await hold(page, '/people');
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await page.getByRole('button', { name: 'Edit dependency Platform release 12.1' }).click();
    await expect(project(page).locator('option')).toHaveText(['Loading…']); // was "Restricted project"
    await expect(project(page)).toHaveValue(ids.portal);
    await expect(blocked(page)).toHaveText('You can save when the projects and people have loaded.');
    projects.release();
    await expect(project(page).locator('option:checked')).toHaveText('Portal Launch');
    await expect(blocked(page)).toHaveText('You can save when the people have loaded.');
    people.release();
    await expect(save(page)).toBeEnabled();
  });

  test('OWN-D69 [e2e] Add person: waits for the people, and says so when they cannot be loaded instead of "No one left to add"', async ({ page, entrySite }) => {
    const down = await refuse(page, '/people');
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    await page.getByRole('button', { name: 'Add person' }).click();
    const person = page.getByTestId('project-assignmentform-personId');
    await expect(page.getByTestId('project-assignmentform-list-personId')).toContainText('The people could not be loaded.');
    await expect(person.locator('option')).toHaveText(['Not loaded']);
    await page.getByTestId('project-assignmentform-allocation').fill('20');
    await page.getByTestId('project-assignmentform-allocation').press('Enter');
    await expect(page.getByTestId('project-assignmentform-blocked')).toContainText('Not saved.');
    await expect(page.getByTestId('project-assignmentform-error-personId')).toHaveCount(0);
    expect(sent).toEqual([]);
    down.restore();
    await page.getByTestId('project-assignmentform-retry-personId').click();
    await person.selectOption({ label: 'Dana Deps' });
    await expect(page.getByTestId('project-assignmentform-allocation')).toHaveValue('20');
    await page.getByTestId('project-assignmentform-save').click();
    await expect(page.getByTestId('dialog-assignment-form')).toBeHidden();
    expect(sent.map((w) => w.body)).toEqual([{ personId: ids.person, allocationPercent: 20, role: null }]);
  });
});

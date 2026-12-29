// OWN-D84 (2026-12-22): the status pill of the project header opens "Project status", which explains the six statuses and what each allowed one
// would do to this project. Opening and reading it writes nothing; the change itself (OWN-D115) is in e2e/own-d115-page-status. The plan is built through the API on a database of its own. Today of the site is Friday
// 2026-12-04. Synthetic names only.
import type { Page } from '@playwright/test';
import { asRole, entryTest, expect, expectNoSeriousViolations, problem, read, visit, write, writesOf } from '../support/entry.ts';

const test = entryTest('st');
test.describe.configure({ mode: 'serial' });

const WORK = 'status-work';
const DONE = 'status-done';
const LATER = 'status-later';
const EVENT = 'status-event';
const STATUSES = ['proposed', 'active', 'paused', 'complete', 'deferred', 'cancelled'];
const pill = (page: Page) => page.getByTestId('project-header-lifecycle-pill');
const dialog = (page: Page) => page.getByTestId('dialog-project-status');
const close = (page: Page) => page.getByTestId('project-status-close');
const reach = (page: Page, status: string) => page.getByTestId(`project-status-reach-${status}`);
const effect = (page: Page, status: string) => page.getByTestId(`project-status-effect-${status}`);
const choice = (page: Page, status: string) => page.getByTestId(`project-status-choose-${status}`);
/** Every dry run has answered. */
const worked = async (page: Page) => { await expect(dialog(page)).toBeVisible(); await expect(dialog(page).getByText('Working out what this would do…')).toHaveCount(0); };

test.beforeAll(async ({ request, entrySite, bearer }) => {
  const add = <T = { id: string }>(path: string, body: Record<string, unknown>) => write<T>(request, entrySite, bearer, 'post', path, body);
  const work = await add('/projects', { key: WORK, title: 'Status Work', startDate: '2026-12-07', lifecycle: 'active' });
  const person = await add('/people', { name: 'Avery Able', kind: 'team', capacity: [{ from: '2026-12-01', percent: 100 }] });
  await add(`/projects/${WORK}/assignments`, { personId: person.id, allocationPercent: 50 });
  await add(`/projects/${WORK}/tasks`, { name: 'Build the feed', effortDays: 5 });
  await add(`/projects/${WORK}/milestones`, { name: 'Feed agreed', date: '2026-12-11' });
  await add(`/projects/${WORK}/waits`, { name: 'Vendor approval', startDate: '2026-12-14', days: 3 });
  await add('/projects', { key: DONE, title: 'Status Done', startDate: '2026-11-02', sizeDays: 5, lifecycle: 'complete', closure: { date: '2026-12-01', outcome: 'Delivered.' } });
  await add('/projects', { key: LATER, title: 'Status Later', startDate: '2026-11-02', lifecycle: 'active' });
  await add(`/projects/${LATER}/tasks`, { name: 'Read the spec', effortDays: 5 });
  await add(`/projects/${LATER}/assignments`, { personId: person.id, allocationPercent: 50 });
  await add(`/projects/${LATER}/dependencies`, { type: 'project', title: 'Feed is live', target: { projectId: work.id } });
  await add('/projects', { key: EVENT, title: 'Status Event', type: 'event', startDate: '2026-12-07', finishDate: '2026-12-11', lifecycle: 'active' });
});

test.describe('The project status dialog (OWN-D84)', () => {
  test('OWN-D84 [e2e] the pill opens it by pointer: six statuses, what is allowed from Active, and what each would do to this project; reading it writes nothing', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, `/projects/${WORK}`, 'project-ready');
    const sent = writesOf(page);
    await expect(pill(page)).toHaveText('Active');
    const end = await page.getByTestId('project-header-end').locator('dd > span').first().innerText();
    await page.getByRole('button', { name: 'Status of project Status Work: Active. Show the status options', exact: true }).click();
    await worked(page);
    await expect(close(page)).toBeFocused();
    await expect(page.getByTestId('project-status-notice')).toHaveText('This shows what each status would do. Nothing is saved until you choose one and confirm it.');
    await expect(dialog(page).getByRole('heading', { level: 3 })).toHaveText(['Proposed', 'Active', 'Paused', 'Complete', 'Deferred', 'Cancelled']);
    await expect(reach(page, 'active')).toHaveText('Current status');
    await expect(reach(page, 'proposed')).toHaveText('Not allowed from Active. It can be reached from Complete, Deferred or Cancelled.');
    for (const status of ['paused', 'complete', 'deferred', 'cancelled']) await expect(reach(page, status)).toHaveText('Allowed from Active');
    for (const status of ['proposed', 'active']) {
      await expect(effect(page, status)).toHaveCount(0);
      await expect(choice(page, status)).toHaveCount(0); // OWN-D115: a button for what the rules allow only
    }
    await expect(dialog(page).getByRole('button')).toHaveText(['Close', 'Pause project…', 'Complete project…', 'Defer project…', 'Cancel project…']);

    await expect(effect(page, 'paused')).toContainText(`End date: stays ${end}.`);
    await expect(effect(page, 'paused')).toContainText('Total load changes for 1 person: Avery Able, Dec 2026');
    await expect(effect(page, 'complete')).toContainText('For this project now, if the closure date were today (12/4/26)');
    await expect(effect(page, 'deferred')).toContainText(`End date: ${end} → none.`);
    await expect(effect(page, 'cancelled')).toContainText('1 open dependency of another project waits on this project: Status Later ("Feed is live").');
    expect(sent).toEqual([]);
    expect((await read<{ lifecycle: string; version: number }>(request, entrySite, bearer, `/projects/${WORK}`)).lifecycle).toBe('active');
  });

  test('OWN-D84 [e2e] Complete: refused before the start is said in words, and still on offer for another date; for a started project the End date effect and the open work are shown', async ({ page, entrySite }) => {
    await visit(page, entrySite, `/projects/${WORK}`, 'project-ready'); // starts 12/7/26, after today
    await pill(page).click();
    await worked(page);
    await expect(effect(page, 'complete')).toContainText("The rules would refuse it: The closure date 12/4/26 is before the project's start date 12/7/26.");
    await expect(choice(page, 'complete')).toBeEnabled();
    await close(page).click();
    await expect(dialog(page)).toBeHidden();

    await visit(page, entrySite, `/projects/${LATER}`, 'project-ready');
    const end = await page.getByTestId('project-header-end').locator('dd > span').first().innerText();
    expect(end).toMatch(/^\d+\/\d+\/\d\d$/);
    await pill(page).click();
    await worked(page);
    await expect(effect(page, 'complete')).toContainText(`End date: ${end} → 12/4/26.`);
    await expect(effect(page, 'complete')).toContainText('Still open: 1 task not done ("Read the spec").');
    await expect(effect(page, 'cancelled')).toContainText(`End date: ${end} → none.`);
  });

  test('OWN-D84 [e2e] from Complete only the three plan statuses are allowed; a reopen says what it removes; an event is explained by its dates', async ({ page, entrySite }) => {
    await visit(page, entrySite, `/projects/${DONE}`, 'project-ready');
    await pill(page).click();
    await worked(page);
    for (const status of ['proposed', 'active', 'paused']) {
      await expect(reach(page, status)).toHaveText('Allowed from Complete');
      await expect(effect(page, status)).toContainText('The closure date it has now (12/1/26) and its outcome note would be removed.');
      await expect(effect(page, status)).toContainText('End date: 12/1/26 → no schedule (it has no one allocated).');
    }
    await expect(reach(page, 'complete')).toHaveText('Current status');
    await expect(reach(page, 'deferred')).toHaveText('Not allowed from Complete. It can be reached from Proposed, Active or Paused.');
    await expect(reach(page, 'cancelled')).toHaveText('Not allowed from Complete. It can be reached from Proposed, Active, Paused or Deferred.');

    await visit(page, entrySite, `/projects/${EVENT}`, 'project-ready');
    await pill(page).click();
    await worked(page);
    await expect(page.getByTestId('project-status-meaning-paused')).toContainText('Its dates are the ones entered.');
    await expect(effect(page, 'paused')).toContainText('End date: stays 12/11/26.');
  });

  test('OWN-D172-AC-01 [e2e] a completed project whose only person is inactive since: each way to reopen it says that it would have no schedule, in the dialog and in the form that changes it; no day is given', async ({ page, request, entrySite, bearer }) => {
    const add = <T = { id: string }>(path: string, body: Record<string, unknown>) => write<T>(request, entrySite, bearer, 'post', path, body);
    const idle = await add('/people', { name: 'Indy Idle', kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }] });
    await add('/projects', { key: 'status-idle', title: 'Status Idle', startDate: '2026-11-02', sizeDays: 30, remainingDays: 10, lifecycle: 'active' });
    await add('/projects/status-idle/assignments', { personId: idle.id, allocationPercent: 50 });
    const version = async (path: string) => (await read<{ version: number }>(request, entrySite, bearer, path)).version;
    await write(request, entrySite, bearer, 'post', '/projects/status-idle/complete', { date: '2026-11-02', outcome: 'Delivered.' }, await version('/projects/status-idle'));
    await write(request, entrySite, bearer, 'patch', `/people/${idle.id}`, { active: false }, await version(`/people/${idle.id}`));
    await visit(page, entrySite, '/projects/status-idle', 'project-ready');
    await pill(page).click();
    await worked(page);
    const said = 'End date: 11/2/26 → no schedule (it has no one who can work on it).';
    for (const status of ['proposed', 'active', 'paused']) {
      await expect(effect(page, status)).toContainText(said);
      await expect(effect(page, status)).not.toContainText('12/4/26');
    }
    await choice(page, 'active').click();
    await expect(page.getByTestId('project-statusform-effect')).toContainText(said);
  });

  test('OWN-D84 [e2e] by keyboard: Enter opens it, only Close and the allowed statuses can be reached, clicking the text of every status sends nothing, Esc and Close give the pill the keyboard back', async ({ page, entrySite }) => {
    await visit(page, entrySite, `/projects/${WORK}`, 'project-ready');
    const sent = writesOf(page);
    await pill(page).focus();
    await page.keyboard.press('Enter');
    await worked(page);
    await expect(close(page)).toBeFocused();
    await expect(dialog(page).locator('a, button, input, select, textarea, summary, [tabindex], [role="button"], [role="radio"], [role="link"], [role^="menuitem"], [role="option"]')).toHaveCount(5);
    for (const status of STATUSES) {
      const item = page.getByTestId(`project-status-item-${status}`);
      await item.scrollIntoViewIfNeeded();
      await expect(item).toHaveCSS('cursor', 'auto');
      await item.getByRole('heading', { level: 3 }).click();
      await expect(close(page)).toBeInViewport({ ratio: 1 }); // it stays at the top while the text scrolls
    }
    await expect(dialog(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeHidden();
    await expect(pill(page)).toBeFocused();
    await page.keyboard.press('Space');
    await worked(page);
    await page.keyboard.press('Enter'); // on Close
    await expect(dialog(page)).toBeHidden();
    await expect(pill(page)).toBeFocused();
    await expect(pill(page)).toHaveText('Active');
    expect(sent).toEqual([]);
  });

  test('OWN-D84 [e2e] a dry run that cannot be read is said for that status; the general text stays', async ({ page, entrySite }) => {
    await visit(page, entrySite, `/projects/${WORK}`, 'project-ready');
    await page.route('**/api/v1/changes/preview', async (route) => {
      if ((route.request().postData() ?? '').includes('"paused"')) await route.fulfill(problem(500, 'internal')); // a 429 is asked again by itself (OWN-D173)
      else await route.fallback();
    });
    await pill(page).click();
    await worked(page);
    await expect(effect(page, 'paused')).toContainText('could not be worked out just now');
    await expect(page.getByTestId('project-status-meaning-paused')).toContainText('it loads no one while it is paused');
    await page.keyboard.press('Escape');
    await expect(pill(page)).toBeFocused();
  });

  test('OWN-D84 [e2e] while the figures of the project are not there it says it is working, and that it could not when they cannot be read; never "none" for the End date', async ({ page, entrySite }) => {
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route('**/api/v1/plan/sizing/**', async (route) => { await held; await route.fulfill(problem(400, 'validation')); });
    const answered = page.waitForResponse((response) => response.url().endsWith('/changes/preview'));
    await visit(page, entrySite, `/projects/${WORK}`, 'project-page');
    await pill(page).click();
    await answered;
    await expect(effect(page, 'paused')).toContainText('Working out what this would do…');
    release();
    await expect(effect(page, 'paused')).toContainText('could not be worked out just now');
    await expect(effect(page, 'cancelled')).not.toContainText('End date: none');
  });

  for (const role of ['viewer', 'contributor']) {
    test(`OWN-D84 [e2e] a ${role} sees the plain pill`, async ({ page, entrySite }) => {
      await asRole(page, role);
      await visit(page, entrySite, `/projects/${WORK}`, 'project-ready');
      await expect(pill(page)).toHaveText('Active');
      await expect(page.getByTestId('project-header-lifecycle').getByRole('button')).toHaveCount(0);
      await pill(page).click();
      await expect(dialog(page)).toBeHidden();
    });
  }

  for (const width of [1440, 900, 390]) {
    test(`OWN-D84 [e2e] axe and no sideways scroll at ${width} px`, async ({ page, entrySite }, info) => {
      await page.setViewportSize({ width, height: 900 });
      await visit(page, entrySite, `/projects/${WORK}`, 'project-ready');
      await pill(page).click();
      await worked(page);
      expect(await dialog(page).evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);
      await info.attach(`dialog-${width}`, { body: await page.screenshot({ path: info.outputPath(`dialog-${width}.png`) }), contentType: 'image/png' });
      await expectNoSeriousViolations(page, `the project status dialog at ${width} px`);
    });
  }
});

// OWN-D71 (2026-12-22): Cancel and Esc ask "Discard your edit?" when, and only when, something was changed: in the entry dialogs and in the fields
// edited in place. The plan is built through the API on a database of its own; the page does every write under test, with real keyboard and pointer
// input. Today of the site is Friday 2026-12-04. Synthetic names only.
import type { Page } from '@playwright/test';
import { entryTest, expect, read, write, visit, writesOf, problem, discardEdit, expectNoSeriousViolations } from '../support/entry.ts';

const test = entryTest('dq');
test.describe.configure({ mode: 'serial' });

const KEY = 'discard-work';
const guard = (page: Page) => page.getByTestId('dialog-unsaved');
const keep = (page: Page) => page.getByTestId('dialog-unsaved-keep');
const milestone = (page: Page, name: string) => page.getByTestId(`project-milestoneform-${name}`);
const task = (page: Page, name: string) => page.getByTestId(`project-taskform-${name}`);
const field = (page: Page, name: string) => page.getByTestId(`project-edit-${name}`);
const open = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const press = async (page: Page, keys: readonly string[]) => { for (const key of keys) await page.keyboard.press(key); };

/** The question is up, on top (its button has the keyboard, which nothing under a modal dialog can have), and it is the only one. */
async function asked(page: Page): Promise<void> {
  await expect(guard(page)).toBeVisible();
  await expect(keep(page)).toBeFocused();
  await expect(page.getByRole('dialog', { name: 'Discard your edit?' })).toHaveCount(1);
}

/** The browser's Forward, held by the page: the router goes there and straight back, which is two moves of the history. */
async function forwardHeld(page: Page): Promise<void> {
  await page.evaluate('window.__moves = 0; window.addEventListener("popstate", () => { window.__moves += 1; }); window.history.forward();');
  await expect.poll(() => page.evaluate<number>('window.__moves')).toBeGreaterThanOrEqual(2);
}

/** Answers 429 to the first `times` writes, then lets them through. */
async function limit(page: Page, times: number, seconds: number): Promise<void> {
  let refused = 0;
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    if (refused >= times || request.method() === 'GET' || request.url().endsWith('/changes/preview')) { await route.fallback(); return; }
    refused += 1;
    await route.fulfill({
      status: 429,
      headers: { 'content-type': 'application/problem+json', 'retry-after': String(seconds) },
      body: JSON.stringify({ type: 'urn:pp:problem:rate_limited', title: 'Too many requests', status: 429, code: 'rate_limited', detail: 'Too many requests.', instance: '/', requestId: 'req_synthetic', retryAfterSeconds: seconds }),
    });
  });
}

test.describe('Cancel and Esc ask before a changed edit is dropped (OWN-D71)', () => {
  test('OWN-D71 [e2e] a milestone dialog: changed, Cancel asks; Keep editing and Esc keep every value, error and the keyboard; Discard closes it and sends nothing', async ({ page, request, entrySite, bearer }) => {
    await write(request, entrySite, bearer, 'post', '/projects', { key: KEY, title: 'Discard Work', startDate: '2026-12-07', sizeDays: 10, lifecycle: 'active' });
    await write(request, entrySite, bearer, 'post', `/projects/${KEY}/milestones`, { name: 'Design agreed', date: '2026-12-11' });
    await write(request, entrySite, bearer, 'post', `/projects/${KEY}/tasks`, { name: 'Build', effortDays: 3 });
    await write(request, entrySite, bearer, 'post', `/projects/${KEY}/waits`, { name: 'Vendor approval', startDate: '2026-12-14', days: 3 });
    await write(request, entrySite, bearer, 'post', `/projects/${KEY}/dependencies`, { type: 'decision', title: 'Budget agreed' });
    await write(request, entrySite, bearer, 'post', '/people', { name: 'Avery Able', kind: 'team', capacity: [{ from: '2026-12-01', percent: 100 }] });
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    const form = page.getByTestId('dialog-milestone-form');
    await open(page, 'Add milestone').click();
    await milestone(page, 'name').fill('QA sign-off');
    await milestone(page, 'date').fill('soon');
    await milestone(page, 'save').click();
    await expect(milestone(page, 'error-date')).toBeVisible();

    await milestone(page, 'cancel').click();
    await asked(page);
    await expect(guard(page)).toContainText('You have an edit that is not saved.');
    await keep(page).click();
    await expect(guard(page)).toBeHidden();
    await expect(form).toBeVisible();
    await expect(milestone(page, 'cancel')).toBeFocused(); // where the keyboard was

    // Esc in a field asks; Esc in the question is Keep editing, back in that field; again and again (the browser lets a page refuse only one Esc in a row)
    await milestone(page, 'date').focus();
    for (let round = 0; round < 4; round += 1) {
      await page.keyboard.press('Escape');
      await asked(page);
      await page.keyboard.press('Escape');
      await expect(guard(page)).toBeHidden();
      await expect(form).toBeVisible();
      await expect(milestone(page, 'date')).toBeFocused();
    }
    await expect(milestone(page, 'name')).toHaveValue('QA sign-off');
    await expect(milestone(page, 'date')).toHaveValue('soon');
    await expect(milestone(page, 'error-date')).toBeVisible();

    await milestone(page, 'cancel').click();
    await discardEdit(page);
    await expect(form).toBeHidden();
    await expect(open(page, 'Add milestone')).toBeFocused();
    expect(sent).toEqual([]);
    await open(page, 'Add milestone').click(); // nothing of the dropped edit is left
    await expect(milestone(page, 'name')).toHaveValue('');
  });

  test('OWN-D71 [e2e] an untouched dialog, one typed back to what it was, and a delete confirmation close at once with Cancel and with Esc', async ({ page, entrySite }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    const ways = { cancel: async (testId: string) => { await page.getByTestId(testId).click(); }, esc: async () => { await page.keyboard.press('Escape'); } };
    for (const leave of [ways.cancel, ways.esc]) {
      for (const [button, form] of [['Add milestone', 'milestoneform'], ['Edit milestone Design agreed', 'milestoneform'], ['Edit task Build', 'taskform'], ['Add person', 'assignmentform'], ['Edit dependency Budget agreed', 'dependencyform'], ['Resolve dependency Budget agreed', 'dependencyform-resolve'], ['Edit wait Vendor approval', 'waitform']] as const) {
        await open(page, button).click();
        await expect(page.getByTestId(`project-${form}`)).toBeVisible();
        await leave(`project-${form}-cancel`);
        await expect(page.getByRole('dialog'), button).toHaveCount(0);
        await expect(open(page, button)).toBeFocused();
      }
      await open(page, 'Edit milestone Design agreed').click();
      await milestone(page, 'name').fill('Design agreed again');
      await milestone(page, 'name').fill('Design agreed');
      await leave('project-milestoneform-cancel');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      for (const [button, form] of [['Delete milestone Design agreed', 'milestoneform'], ['Delete task Build', 'taskform'], ['Delete wait Vendor approval', 'waitform'], ['Delete dependency Budget agreed', 'dependencyform']] as const) {
        await open(page, button).click();
        await expect(page.getByTestId(`project-${form}-delete-cancel`)).toBeFocused();
        await leave(`project-${form}-delete-cancel`);
        await expect(page.getByRole('dialog'), button).toHaveCount(0);
      }
    }
    expect(sent).toEqual([]);
  });

  test('OWN-D71 [e2e] every other entry dialog asks when it was changed: task, person, dependency, resolve and wait', async ({ page, entrySite }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    for (const [button, form, name, text] of [
      ['Edit task Build', 'taskform', 'days', '5'],
      ['Add task', 'taskform', 'description', 'For the help desk.'],
      ['Add person', 'assignmentform', 'role', 'Tester'],
      ['Edit dependency Budget agreed', 'dependencyform', 'title', 'Budget agreed by May'],
      ['Resolve dependency Budget agreed', 'dependencyform-resolve', 'resolvedOn', '12/3/26'],
      ['Add wait', 'waitform', 'name', 'Security review'],
      ['Edit wait Vendor approval', 'waitform', 'days', '8'],
    ] as const) {
      const input = page.getByTestId(`project-${form}-${name}`);
      await open(page, button).click();
      await input.fill(text);
      await page.keyboard.press('Escape');
      await asked(page);
      await keep(page).click();
      await expect(guard(page)).toBeHidden();
      await expect(input, button).toHaveValue(text);
      await expect(input, button).toBeFocused();
      await page.getByTestId(`project-${form}-cancel`).click();
      await discardEdit(page);
      await expect(page.getByRole('dialog'), button).toHaveCount(0);
      await expect(open(page, button)).toBeFocused();
    }
    expect(sent).toEqual([]);
  });

  test('OWN-D71 [e2e] the keyboard alone: Tab to Cancel, Enter asks, Enter keeps editing, and the save then goes through; Tab and Enter in the question discard', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    await open(page, 'Add task').focus();
    await page.keyboard.press('Enter');
    await expect(task(page, 'name')).toBeFocused();
    await page.keyboard.type('Test');
    await press(page, ['Tab', 'Tab', 'Tab', 'Tab', 'Tab']); // Days, Milestone, Jira keys (OWN-D130), Description, Cancel
    await expect(task(page, 'cancel')).toBeFocused();
    await page.keyboard.press('Enter');
    await asked(page);
    await page.keyboard.press('Enter');
    await expect(guard(page)).toBeHidden();
    await expect(task(page, 'name')).toHaveValue('Test');
    await expect(task(page, 'cancel')).toBeFocused();
    await press(page, ['Tab', 'Enter']); // Save
    await expect(page.getByTestId('dialog-task-form')).toBeHidden();
    expect(sent).toHaveLength(1);
    await open(page, 'Edit task Test').focus();
    await page.keyboard.press('Enter');
    await expect(task(page, 'name')).toBeFocused();
    await page.keyboard.type('Not wanted');
    await page.keyboard.press('Escape');
    await asked(page);
    await press(page, ['Tab', 'Enter']);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(open(page, 'Edit task Test')).toBeFocused();
    expect(sent).toHaveLength(1);
    expect((await read<{ name: string }[]>(request, entrySite, bearer, `/projects/${KEY}/tasks`)).map((row) => row.name).sort()).toEqual(['Build', 'Test']);
  });

  test('OWN-D71 [e2e] a field in place: Cancel and Esc ask when its text was changed; Keep editing returns to the field, Discard restores the value; unchanged and typed back it closes at once', async ({ page, entrySite }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    for (const [name, text, stored] of [['startdate', '12/14/26', '12/7/26'], ['title', 'Renamed', 'Discard Work'], ['brief', 'What it is.', '']] as const) {
      const input = field(page, `${name}-input`);
      await field(page, name === 'startdate' ? name : `${name}-display`).click();
      await input.fill(text);
      await field(page, `${name}-cancel`).click();
      await asked(page);
      await page.keyboard.press('Escape');
      await expect(guard(page)).toBeHidden();
      await expect(input).toHaveValue(text);
      await expect(input).toBeFocused();
      await page.keyboard.press('Escape');
      await asked(page);
      await discardEdit(page);
      await expect(input).toHaveCount(0);
      await expect(field(page, name)).toBeFocused();
      for (const typed of [false, true]) {
        for (const esc of [false, true]) {
          await field(page, name === 'startdate' ? name : `${name}-display`).click();
          await expect(input).toHaveValue(stored);
          if (typed) { await input.fill(text); await input.fill(stored); }
          if (esc) await page.keyboard.press('Escape'); else await field(page, `${name}-cancel`).click();
          await expect(input).toHaveCount(0);
          await expect(guard(page)).toBeHidden();
        }
      }
    }
    await expect(page.getByTestId('project-header-title')).toHaveText('Discard Work');
    expect(sent).toEqual([]);
  });

  test('OWN-D71 [e2e] another field opened: a changed field stays open with its text, an untouched one closes; each is left by its own Cancel, and a changed field under an untouched dialog is not asked about', async ({ page, entrySite }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    await field(page, 'startdate').click();
    await field(page, 'title-display').click();
    await expect(field(page, 'startdate-input')).toHaveCount(0); // untouched
    await field(page, 'title-input').fill('Renamed');
    await field(page, 'tags').click();
    await expect(field(page, 'tags-input')).toBeFocused();
    await expect(guard(page)).toBeHidden();
    await expect(field(page, 'title-input')).toHaveValue('Renamed');
    // typed back it does not close under the planner's hands; typed on, it asks
    await field(page, 'title-input').fill('Discard Work');
    await expect(field(page, 'title-input')).toBeFocused();
    await field(page, 'title-input').fill('Renamed again');

    await open(page, 'Add task').click();
    await task(page, 'cancel').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(field(page, 'title-input')).toHaveValue('Renamed again');

    // its save refused (a faked 422) while the other field is open: the keyboard is back in it, with the text and the error
    await page.route('**/api/v1/projects/*', (route) => route.request().method() === 'PATCH' ? route.fulfill(problem(422, 'validation', [{ source: 'body', path: '/title', code: 'project.plan_name_duplicate', message: 'Another plan project has the same plan name.' }])) : route.fallback());
    await field(page, 'title-input').press('Enter');
    await expect(field(page, 'title-error')).toHaveText('Another plan project has the same plan name.');
    await expect(field(page, 'title-input')).toHaveValue('Renamed again');
    await expect(field(page, 'title-input')).toBeFocused();
    expect(sent).toHaveLength(1);

    await field(page, 'title-input').press('Escape');
    await asked(page);
    await discardEdit(page);
    await expect(field(page, 'title-input')).toHaveCount(0);
    await expect(field(page, 'title')).toBeFocused();
    await expect(field(page, 'tags-input')).toBeVisible(); // the other field is as it was
    expect(sent).toHaveLength(1);
  });

  test('OWN-D71 [e2e] the page is left while the question is open: one question, Keep editing stays, Discard leaves; nothing is asked twice', async ({ page, entrySite }) => {
    await visit(page, entrySite, '/projects', 'projects-ready');
    await page.goto(`${entrySite.api.baseUrl}/projects/${KEY}`);
    await expect(page.getByTestId('project-ready')).toBeAttached();
    await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Projects' }).click();
    await expect(page.getByTestId('projects-ready')).toBeAttached();
    await page.goBack();
    await expect(page.getByTestId('project-ready')).toBeAttached();
    const sent = writesOf(page);
    await open(page, 'Add milestone').click();
    await milestone(page, 'name').fill('QA sign-off');
    await milestone(page, 'cancel').click();
    await asked(page);
    await forwardHeld(page);
    await asked(page);
    await keep(page).click();
    await expect(guard(page)).toBeHidden();
    await expect(milestone(page, 'name')).toHaveValue('QA sign-off');
    expect(new URL(page.url()).pathname).toBe(`/projects/${KEY}`);
    await milestone(page, 'cancel').click();
    await asked(page);
    await forwardHeld(page);
    await page.getByTestId('dialog-unsaved-leave').click();
    await expect(page.getByTestId('projects-ready')).toBeAttached();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    // after a Discard on Cancel nothing is held: the page is left at once
    await page.goBack();
    await expect(page.getByTestId('project-ready')).toBeAttached();
    await open(page, 'Add milestone').click();
    await milestone(page, 'name').fill('QA sign-off');
    await milestone(page, 'cancel').click();
    await discardEdit(page);
    await page.goForward();
    await expect(page.getByTestId('projects-ready')).toBeAttached();
    expect(sent).toEqual([]);
  });

  test('OWN-D71 [e2e] while a refused save waits (429) the question stops the wait: nothing is sent behind it, Keep editing says it is not saved, Save sends it again; a save in flight is not asked about', async ({ page, entrySite }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    await limit(page, 1, 2);
    await open(page, 'Add milestone').click();
    await milestone(page, 'name').fill('Waited');
    await milestone(page, 'save').click();
    await expect(milestone(page, 'retrying')).toBeVisible();
    await milestone(page, 'cancel').click();
    await asked(page);
    await expect(milestone(page, 'retrying')).toHaveCount(0); // the wait has ended, not paused
    await keep(page).click();
    await expect(milestone(page, 'error')).toHaveText('Too many requests. Nothing was saved; your input is kept. Wait a moment, then try again.');
    await expect(milestone(page, 'name')).toHaveValue('Waited');
    // sent again by Save, and refused once more for longer than the first wait would have lasted: the stopped one never goes out
    await limit(page, 1, 3);
    await milestone(page, 'save').click();
    await expect(milestone(page, 'retrying')).toBeVisible();
    // in flight (the wait ran out and the save went again by itself): Cancel is off, Esc does nothing and asks nothing (UC-38)
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route('**/api/v1/projects/*/milestones', async (route) => { if (route.request().method() === 'POST') await held; await route.fallback(); });
    await expect(milestone(page, 'cancel')).toBeDisabled();
    await press(page, ['Escape', 'Escape']);
    await expect(guard(page)).toBeHidden();
    await expect(page.getByTestId('dialog-milestone-form')).toBeVisible();
    release();
    await expect(page.getByTestId('dialog-milestone-form')).toBeHidden();
    expect(sent.map((one) => (one.body as { name: string }).name)).toEqual(['Waited', 'Waited', 'Waited']);

    // a field in place, and the page being left, stop the wait the same way
    await limit(page, 1, 2);
    await field(page, 'title-display').click();
    await field(page, 'title-input').fill('Renamed');
    await page.keyboard.press('Enter');
    await expect(field(page, 'title-retrying')).toBeVisible();
    await field(page, 'title-cancel').click();
    await asked(page);
    await expect(field(page, 'title-retrying')).toHaveCount(0);
    await keep(page).click();
    await expect(field(page, 'title-error')).toContainText('Nothing was saved; your input is kept.');
    await expect(field(page, 'title-input')).toHaveValue('Renamed');
    expect(sent).toHaveLength(4);
    await limit(page, 1, 2);
    await field(page, 'title-save').click();
    await expect(field(page, 'title-retrying')).toBeVisible();
    await page.getByTestId('nav-link-roadmap').click();
    await asked(page);
    await expect(field(page, 'title-retrying')).toHaveCount(0);
    await page.getByTestId('dialog-unsaved-leave').click();
    await expect(page.getByTestId('project-page')).toHaveCount(0);
    expect(sent).toHaveLength(5);
  });

  test('OWN-D71 [e2e] the question over a dialog and over a field fits and passes axe at 1440, 900 and 390 px', async ({ page, entrySite }) => {
    for (const width of [1440, 900, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
      for (const over of ['dialog', 'field'] as const) {
        if (over === 'dialog') { await open(page, 'Add task').click(); await task(page, 'name').fill('Not wanted'); } else { await field(page, 'title-display').click(); await field(page, 'title-input').fill('Not wanted'); }
        await page.keyboard.press('Escape');
        await asked(page);
        await expectNoSeriousViolations(page, `the question over a ${over} at ${width} px`);
        const box = await guard(page).boundingBox();
        expect((box?.x ?? -1) >= 0 && (box?.x ?? 0) + (box?.width ?? 0) <= width, `over a ${over} at ${width} px`).toBe(true);
        await discardEdit(page);
        await expect(page.getByRole('dialog')).toHaveCount(0);
      }
    }
  });
});

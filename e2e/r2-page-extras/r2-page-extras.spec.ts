// OWN-D67 (2026-12-22): three additions to the data entry of the project page: an event's finish date edited in place, the question before
// the page is left with an edit that is not saved (UI-173), and the "Choose a date" month grid beside every date field (UI-036). The plan is
// built through the API on a database of its own; the page does every write under test, with real keyboard and pointer input. Today of the
// site is Friday 2026-12-04. Synthetic names only. No native dialog may open: every test fails on one.
import type { Page } from '@playwright/test';
import { entryTest, expect, read, write, visit, writesOf, problem, asRole, expectNoSeriousViolations, discardEdit } from '../support/entry.ts';

const test = entryTest('ex');
test.describe.configure({ mode: 'serial' });

const EVENT = 'extras-event';
const WORK = 'extras-work';
const field = (page: Page, name: string) => page.getByTestId(`project-edit-${name}`);
const input = (page: Page, name: string) => page.getByTestId(`project-edit-${name}-input`);
const cal = (page: Page, of: string, part = '') => page.getByTestId(`${of}-calendar${part === '' ? '' : `-${part}`}`);
const day = (page: Page, of: string, date: string) => page.getByTestId(`${of}-calendar-day-${date}`);
const guard = (page: Page) => page.getByTestId('dialog-unsaved');
const noNativeDialog = (page: Page) => page.on('dialog', () => { throw new Error('a native dialog was opened'); });
/** Whether the page would hold the tab open: a cancelable `beforeunload` is dispatched and its answer read (no real prompt is opened). */
const holdsTheTab = (page: Page) => page.evaluate<boolean>(`(() => { const event = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented; })()`);
const path = (page: Page) => new URL(page.url()).pathname;

interface Project { id: string; version: number; title: string; startDate: string | null; finishDate: string | null }
interface Row { id: string; name: string; date: string | null }

test.describe('Event finish date, unsaved-edit question and calendar (OWN-D67)', () => {
  test('OWN-D67 [e2e] the owner edits an event\'s finish date in place: the start date grammar and read-back, one PATCH of finishDate with If-Match, the milestones stay; a finish before the start is said at once and never sent', async ({ page, request, entrySite, bearer }) => {
    noNativeDialog(page);
    const person = await write<{ id: string }>(request, entrySite, bearer, 'post', '/people', { name: 'Evan Extras', kind: 'team', capacity: [{ from: '2026-12-01', percent: 100 }] });
    const event = await write<Project>(request, entrySite, bearer, 'post', '/projects', { key: EVENT, title: 'Extras Event', type: 'event', startDate: '2026-12-07', finishDate: '2026-12-11', lifecycle: 'active' });
    await write(request, entrySite, bearer, 'post', `/projects/${EVENT}/milestones`, { name: 'Doors open', date: '2026-12-09' });
    await write(request, entrySite, bearer, 'post', '/projects', { key: WORK, title: 'Extras Work', startDate: '2026-12-07', sizeDays: 10, lifecycle: 'active' });
    await write(request, entrySite, bearer, 'post', `/projects/${WORK}/assignments`, { personId: person.id, allocationPercent: 100 });
    await write(request, entrySite, bearer, 'post', `/projects/${WORK}/milestones`, { name: 'Design agreed', date: '2026-12-11' });

    await visit(page, entrySite, `/projects/${EVENT}`, 'project-ready');
    const dates = page.getByTestId('project-header-start');
    await expect(dates).toContainText('12/7/26 to 12/11/26');
    const sent = writesOf(page);

    // opened from the keyboard, a relative entry counted from the stored finish, read back before the save
    await field(page, 'finishdate').focus();
    await page.keyboard.press('Enter');
    await expect(input(page, 'finishdate')).toBeFocused();
    await expect(input(page, 'finishdate')).toHaveValue('12/11/26');
    await expect(input(page, 'finishdate')).toHaveAccessibleName('End date');
    await input(page, 'finishdate').fill('+1w');
    await expect(page.getByTestId('project-edit-finishdate-note')).toContainText('Fri 12/18/26');
    await expect(page.getByTestId('project-edit-finishdate-preview')).toHaveText('End date 12/11/26 → 12/18/26.'); // what the preview machinery says of an event's finish
    await page.keyboard.press('Enter');
    await expect(dates).toContainText('12/7/26 to 12/18/26');
    await expect(field(page, 'finishdate')).toBeFocused();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: 'PATCH', path: `/projects/${event.id}`, body: { finishDate: '2026-12-18' } });
    expect(Object.keys(sent[0]?.body as object)).toEqual(['finishDate']);
    expect(sent[0]?.ifMatch).toMatch(/^"\d+"$/);
    await expect(page.getByTestId('project-milestone-1-date')).toContainText('Wed 12/9/26'); // a finish edit carries nothing

    // the planner shortens the event so that it ends before one of its milestones: the server accepts it and the milestone stays where it is
    await field(page, 'finishdate').click();
    await input(page, 'finishdate').fill('12/8');
    await expect(page.getByTestId('project-edit-finishdate-note')).toContainText('Tue 12/8/26'); // OWN-D67: a day with no year typed over a stored date is the nearest one, not next year
    await input(page, 'finishdate').fill('-10d');
    await expect(page.getByTestId('project-edit-finishdate-note')).toContainText('Tue 12/8/26');
    await page.getByTestId('project-edit-finishdate-save').click();
    await expect(dates).toContainText('12/7/26 to 12/8/26');
    await expect(page.getByTestId('project-milestone-1-date')).toContainText('Wed 12/9/26');
    await expect(page.getByTestId('toast-warning')).toHaveCount(0);
    await expect(page.getByTestId('project-page')).toContainText("outside the project's dates");
    expect(sent.map((one) => one.body)).toEqual([{ finishDate: '2026-12-18' }, { finishDate: '2026-12-08' }]);
    expect((await read<Row[]>(request, entrySite, bearer, `/projects/${EVENT}/milestones`)).map((row) => row.date)).toEqual(['2026-12-09']);

    // before the start, empty and unreadable: said under the field, nothing sent, what was typed is kept
    await field(page, 'finishdate').click();
    const error = page.getByTestId('project-edit-finishdate-error');
    await input(page, 'finishdate').fill('12/6/26');
    await expect(error).toHaveText('End date is before start');
    await expect(error).toHaveAttribute('role', 'alert');
    await page.keyboard.press('Enter');
    await expect(input(page, 'finishdate')).toHaveValue('12/6/26');
    await input(page, 'finishdate').fill('');
    await page.keyboard.press('Enter');
    await expect(error).toHaveText('Required'); // an event keeps its finish, as it keeps its start
    await input(page, 'finishdate').fill('soon');
    await expect(error).toHaveText('Not a date — try +2w, mon, eom or 2/17/27');
    expect(sent).toHaveLength(2);

    // a refusal of the server is written under the field in its words (a faked answer: the page's own check stops the real one first)
    await page.route('**/api/v1/projects/*', (route) => route.request().method() === 'PATCH' ? route.fulfill(problem(422, 'validation', [{ source: 'body', path: '/startDate', code: 'project.dates_inverted', message: 'The start is after the end date.' }])) : route.continue());
    await input(page, 'finishdate').fill('12/10');
    await page.keyboard.press('Enter');
    await expect(error).toHaveText('The start is after the end date.');
    await expect(input(page, 'finishdate')).toHaveValue('12/10');
    await page.unroute('**/api/v1/projects/*');
    await page.keyboard.press('Escape');
    await discardEdit(page); // OWN-D71
    await expect(dates).toContainText('12/7/26 to 12/8/26');
    await expect(field(page, 'finishdate')).toBeFocused();

    // a start move still sends the start only: the server carries the finish and the open milestone by the same working days (UC-24, OWN-D150)
    await field(page, 'startdate').click();
    await input(page, 'startdate').fill('+1w');
    await page.keyboard.press('Enter');
    await expect(dates).toContainText('12/14/26 to 12/15/26');
    await expect(page.getByTestId('project-milestone-1-date')).toContainText('Wed 12/16/26');
    expect(sent.at(-1)?.body).toEqual({ startDate: '2026-12-14' });
    const stored = await read<Project>(request, entrySite, bearer, `/projects/${EVENT}`);
    expect([stored.startDate, stored.finishDate]).toEqual(['2026-12-14', '2026-12-15']);
  });

  test('OWN-D67 [e2e] a work project has no finish field (its End date is calculated and stays text), and a role that may not write reads an event\'s dates as text with no control', async ({ page, entrySite }) => {
    await visit(page, entrySite, `/projects/${WORK}`, 'project-ready');
    await expect(field(page, 'startdate')).toBeVisible();
    await expect(field(page, 'finishdate')).toHaveCount(0);
    await expect(page.getByTestId('project-header-end')).toContainText('12/18/26');
    await expect(page.getByTestId('project-header-end').getByRole('button')).toHaveCount(0);
    await visit(page, entrySite, `/projects/${EVENT}`, 'project-ready');
    await expect(field(page, 'finishdate')).toBeVisible();
    await expectNoSeriousViolations(page, 'an event header with both dates editable');
    for (const role of ['viewer', 'contributor']) {
      await asRole(page, role);
      await visit(page, entrySite, `/projects/${EVENT}`, 'project-ready');
      await expect(page.getByTestId('project-header-start')).toHaveText(/12\/14\/26 to 12\/15\/26/);
      await expect(page.locator('[data-testid^="project-edit-"]')).toHaveCount(0);
      await expect(page.locator('[data-testid$="-calendar"]')).toHaveCount(0);
      await expect(page.getByTestId('project-header').getByRole('button')).toHaveCount(0);
      await page.unroute('**/api/v1/auth/session');
    }
  });

  test('OWN-D67 [e2e] leaving the page with changed text in a field asks first: Keep editing stays with the text and the keyboard in the field, Discard leaves and saves nothing; an unchanged open field never asks', async ({ page, request, entrySite, bearer }) => {
    noNativeDialog(page);
    await visit(page, entrySite, `/projects/${WORK}`, 'project-ready');
    const sent = writesOf(page);
    const crumb = page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Projects' });
    expect(await holdsTheTab(page)).toBe(false);

    // changed text, a link: the question, in the app's own dialog, with the keyboard on Keep editing
    await field(page, 'title-display').click();
    await input(page, 'title').fill('Extras Work Renamed');
    expect(await holdsTheTab(page)).toBe(true); // closing or reloading the tab is held too
    await crumb.click();
    await expect(guard(page)).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'Discard your edit?' })).toContainText('You have an edit that is not saved.');
    await expect(page.getByTestId('dialog-unsaved-keep')).toHaveText('Keep editing');
    await expect(page.getByTestId('dialog-unsaved-keep')).toBeFocused();
    await expect(page.getByTestId('dialog-unsaved-leave')).toHaveText('Discard');
    expect(path(page)).toBe(`/projects/${WORK}`);
    await expectNoSeriousViolations(page, 'the unsaved-edit question');

    // Keep editing: the text is still there, the keyboard is back in the field, and the save goes through
    await page.getByTestId('dialog-unsaved-keep').click();
    await expect(guard(page)).toBeHidden();
    await expect(input(page, 'title')).toHaveValue('Extras Work Renamed');
    await expect(input(page, 'title')).toBeFocused();
    expect(path(page)).toBe(`/projects/${WORK}`);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('project-header-title')).toHaveText('Extras Work Renamed');
    expect(sent.map((one) => one.body)).toEqual([{ title: 'Extras Work Renamed' }]);
    expect(await holdsTheTab(page)).toBe(false); // saved: nothing is held any more

    // Esc on the question is Keep editing; Discard leaves, and nothing was sent
    await field(page, 'title-display').click();
    await input(page, 'title').fill('Thrown away');
    await page.getByTestId('nav-link-roadmap').click();
    await expect(guard(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(guard(page)).toBeHidden();
    await expect(input(page, 'title')).toHaveValue('Thrown away');
    await crumb.click();
    await page.getByTestId('dialog-unsaved-leave').click();
    await expect(page.getByTestId('projects-ready')).toBeAttached();
    expect(path(page)).toBe('/projects');
    expect(sent).toHaveLength(1);
    expect((await read<Project>(request, entrySite, bearer, `/projects/${WORK}`)).title).toBe('Extras Work Renamed');

    // the browser's Back and Forward with changed text ask too; the address stays the project's while the question is open and after Keep editing
    await page.goBack();
    await expect(page.getByTestId('project-ready')).toBeAttached();
    await expect(input(page, 'title')).toHaveCount(0); // the discarded edit is gone
    await field(page, 'tags').click();
    await input(page, 'tags').fill('core');
    await page.evaluate('window.history.forward()'); // a move inside the app, as Back is from a page opened from the list
    await expect(guard(page)).toBeVisible();
    expect(path(page)).toBe(`/projects/${WORK}`);
    await page.getByTestId('dialog-unsaved-keep').click();
    await expect(input(page, 'tags')).toBeFocused();
    expect(path(page)).toBe(`/projects/${WORK}`);
    // text typed back to what the field opened with is no edit; neither is a field opened and left alone
    await input(page, 'tags').fill('');
    expect(await holdsTheTab(page)).toBe(false);
    await page.keyboard.press('Escape');
    await field(page, 'startdate').click();
    await expect(input(page, 'startdate')).toBeVisible();
    await crumb.click();
    await expect(page.getByTestId('projects-ready')).toBeAttached();
    await expect(guard(page)).toBeHidden();
    expect(sent).toHaveLength(1);
  });

  test('OWN-D67 [e2e] an entry dialog with changed values asks before the page is left (the question opens above it and the values stay); an untouched dialog and a saved one never ask', async ({ page, entrySite }) => {
    noNativeDialog(page);
    await visit(page, entrySite, '/projects', 'projects-ready');
    await page.goto(`${entrySite.api.baseUrl}/projects/${WORK}`); // a page to go back to
    await expect(page.getByTestId('project-ready')).toBeAttached();
    await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Projects' }).click();
    await expect(page.getByTestId('projects-ready')).toBeAttached();
    await page.goBack();
    await expect(page.getByTestId('project-ready')).toBeAttached();
    const sent = writesOf(page);
    const form = page.getByTestId('dialog-milestone-form');

    // opened and left alone: Forward leaves at once
    await page.getByRole('button', { name: 'Add milestone' }).click();
    await expect(form).toBeVisible();
    expect(await holdsTheTab(page)).toBe(false);
    await page.goForward();
    await expect(page.getByTestId('projects-ready')).toBeAttached();
    await expect(guard(page)).toBeHidden();
    await page.goBack();
    await expect(page.getByTestId('project-ready')).toBeAttached();

    // a name typed: Forward asks, above the dialog; Keep editing returns to it with the values; the save goes through and nothing is held after it
    await page.getByRole('button', { name: 'Add milestone' }).click();
    await form.getByLabel('Name').fill('QA sign-off');
    await form.getByLabel(/^Date/).fill('+2w');
    expect(await holdsTheTab(page)).toBe(true);
    await page.evaluate('window.history.forward()');
    await expect(guard(page)).toBeVisible();
    await expect(page.getByTestId('dialog-unsaved-keep')).toBeFocused();
    expect(path(page)).toBe(`/projects/${WORK}`);
    await page.getByTestId('dialog-unsaved-keep').click();
    await expect(guard(page)).toBeHidden();
    await expect(form).toBeVisible();
    await expect(form.getByLabel('Name')).toHaveValue('QA sign-off');
    await page.getByTestId('project-milestoneform-save').click();
    await expect(form).toBeHidden();
    await expect(page.getByTestId('project-section-milestones')).toContainText('QA sign-off');
    expect(sent.map((one) => one.body)).toEqual([{ kind: 'milestone', name: 'QA sign-off', date: '2026-12-18', doneWhen: null }]);
    expect(await holdsTheTab(page)).toBe(false);

    // an edit dialog with one value changed: Discard leaves and nothing is sent; the Waits form is held the same way
    await page.getByRole('button', { name: 'Edit milestone QA sign-off' }).click();
    await form.getByLabel('Name').fill('QA sign-off (changed)');
    await page.evaluate('window.history.forward()');
    await expect(guard(page)).toBeVisible();
    await page.getByTestId('dialog-unsaved-leave').click();
    await expect(page.getByTestId('projects-ready')).toBeAttached();
    await page.goBack();
    await expect(page.getByTestId('project-ready')).toBeAttached();
    await expect(form).toBeHidden();
    await expect(page.getByTestId('project-section-milestones')).not.toContainText('(changed)');
    await page.getByRole('button', { name: 'Add wait' }).click();
    expect(await holdsTheTab(page)).toBe(false);
    await page.getByTestId('project-waitform-name').fill('Vendor approval');
    expect(await holdsTheTab(page)).toBe(true);
    await page.getByTestId('project-waitform-cancel').click();
    await discardEdit(page); // OWN-D71
    expect(await holdsTheTab(page)).toBe(false); // dropped: nothing is held any more
    expect(sent).toHaveLength(1);
  });

  test('OWN-D67 [e2e] a date field in place has the "Choose a date" button while it is in edit: the month grid opens on the field\'s day, the keys move it, a chosen day is written into the field and not saved, Esc closes the grid only', async ({ page, entrySite }) => {
    noNativeDialog(page);
    const of = 'project-edit-startdate';
    await visit(page, entrySite, `/projects/${WORK}`, 'project-ready');
    const sent = writesOf(page);
    await expect(cal(page, of)).toHaveCount(0); // at rest the header is as it was
    await field(page, 'startdate').click();
    await expect(input(page, 'startdate')).toHaveValue('12/7/26');
    const button = page.getByRole('button', { name: 'Choose a date' });
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await button.click();

    // the grid: a labelled month, Sunday first, the field's day selected and focused, today marked
    const grid = page.getByRole('grid', { name: 'December 2026' });
    await expect(grid).toBeVisible();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await expect(grid.getByRole('columnheader')).toHaveText(['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']);
    await expect(grid.getByRole('gridcell', { selected: true })).toHaveAccessibleName('Monday, December 7, 2026');
    await expect(day(page, of, '2026-12-07')).toBeFocused();
    await expect(grid.locator('[aria-current="date"]')).toHaveAccessibleName('Friday, December 4, 2026'); // the server's today
    await expect(grid.locator('[aria-selected="true"]')).toHaveCount(1);
    await expectNoSeriousViolations(page, 'the month grid of a field in place');

    // the keys
    for (const [key, focused] of [['ArrowRight', '2026-12-08'], ['ArrowDown', '2026-12-15'], ['ArrowLeft', '2026-12-14'], ['ArrowUp', '2026-12-07'], ['End', '2026-12-12'], ['Home', '2026-12-06']] as const) {
      await page.keyboard.press(key);
      await expect(day(page, of, focused), key).toBeFocused();
    }
    await page.keyboard.press('PageDown');
    await expect(page.getByRole('grid', { name: 'January 2027' })).toBeVisible();
    await expect(day(page, of, '2027-01-06')).toBeFocused();
    await page.keyboard.press('Shift+PageDown');
    await expect(cal(page, of, 'month')).toHaveText('January 2028');
    await page.keyboard.press('Shift+PageUp');
    await page.keyboard.press('PageUp');
    await expect(day(page, of, '2026-12-06')).toBeFocused();

    // Esc closes the grid and returns to the button; the field is still in edit with its text
    await page.keyboard.press('Escape');
    await expect(cal(page, of, 'panel')).toHaveCount(0);
    await expect(button).toBeFocused();
    await expect(input(page, 'startdate')).toHaveValue('12/7/26');

    // Enter chooses: the day is in the field as if typed (M/D/YY, OWN-D92), read back, with the keyboard in the field; nothing is saved by the choice
    await page.keyboard.press('Enter'); // the button, from the keyboard
    await expect(day(page, of, '2026-12-07')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(cal(page, of, 'panel')).toHaveCount(0);
    await expect(input(page, 'startdate')).toHaveValue('12/14/26');
    await expect(input(page, 'startdate')).toBeFocused();
    await expect(page.getByTestId('project-edit-startdate-note')).toContainText('Mon 12/14/26');
    await expect(page.getByTestId('project-edit-startdate-preview')).toContainText('End date 12/18/26 → 12/28/26');
    expect(sent).toEqual([]);

    // a weekend day can be chosen and is flagged as a typed one is; Space chooses too; a press outside closes the grid
    await button.click();
    await page.keyboard.press('End');
    await page.keyboard.press('Space');
    await expect(input(page, 'startdate')).toHaveValue('12/19/26');
    await expect(page.getByTestId('project-edit-startdate-weekend')).toHaveText('Saturday');
    await button.click();
    await expect(cal(page, of, 'panel')).toBeVisible();
    await page.mouse.click(700, 700); // anywhere outside the grid
    await expect(cal(page, of, 'panel')).toHaveCount(0);
    await expect(button).toBeFocused();
    await expect(input(page, 'startdate')).toHaveValue('12/19/26'); // the field is still in edit

    // the month buttons and a pointer choice; typing after a choice still works; Enter in the field saves what the field holds
    await button.click();
    await page.getByRole('button', { name: 'Next month' }).click();
    await expect(cal(page, of, 'month')).toHaveText('January 2027');
    await page.getByRole('button', { name: 'Previous month' }).click();
    await day(page, of, '2026-12-21').click();
    await expect(input(page, 'startdate')).toHaveValue('12/21/26');
    await input(page, 'startdate').fill('+1w');
    await expect(page.getByTestId('project-edit-startdate-note')).toContainText('Mon 12/14/26');
    await button.click();
    await expect(page.getByRole('grid', { name: 'December 2026' }).getByRole('gridcell', { selected: true })).toHaveAccessibleName('Monday, December 14, 2026'); // opens on what the field reads
    await day(page, of, '2026-12-08').click();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('project-header-start')).toContainText('12/8/26');
    expect(sent.map((one) => one.body)).toEqual([{ startDate: '2026-12-08' }]);

    // the footer: Today and the next working day from the server's today; Clear only where the field may be empty
    await field(page, 'startdate').click();
    await button.click();
    await cal(page, of, 'nextworkingday').click();
    await expect(input(page, 'startdate')).toHaveValue('12/7/26');
    await button.click();
    await cal(page, of, 'today').click();
    await expect(input(page, 'startdate')).toHaveValue('12/4/26');
    await button.click();
    await cal(page, of, 'clear').click();
    await expect(input(page, 'startdate')).toHaveValue('');
    await expect(input(page, 'startdate')).toBeFocused();
    await button.click();
    await expect(day(page, of, '2026-12-04')).toBeFocused(); // an empty field opens on today
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape'); // from the button: the field's own Esc is not involved
    await input(page, 'startdate').press('Escape');
    await discardEdit(page); // OWN-D71
    await expect(page.getByTestId('project-header-start')).toContainText('12/8/26');
    expect(sent).toHaveLength(1);

    // an event's dates cannot be empty: no Clear; the finish field has the button too
    await visit(page, entrySite, `/projects/${EVENT}`, 'project-ready');
    await field(page, 'finishdate').click();
    await cal(page, 'project-edit-finishdate').click();
    await expect(page.getByRole('grid', { name: 'December 2026' }).getByRole('gridcell', { selected: true })).toHaveAccessibleName('Tuesday, December 15, 2026');
    await expect(cal(page, 'project-edit-finishdate', 'clear')).toHaveCount(0);
    await day(page, 'project-edit-finishdate', '2026-12-13').click();
    await expect(page.getByTestId('project-edit-finishdate-error')).toHaveText('End date is before start');
    await page.keyboard.press('Escape');
    await discardEdit(page); // OWN-D71
  });

  test('OWN-D67 [e2e] the date fields of the entry dialogs have the button too (milestone and deadline date, needed-by, resolved on): a day is chosen, Esc closes the grid and not the dialog, the save sends the chosen day', async ({ page, request, entrySite, bearer }) => {
    noNativeDialog(page);
    await visit(page, entrySite, `/projects/${WORK}`, 'project-ready');
    const sent = writesOf(page);
    const milestone = page.getByTestId('dialog-milestone-form');
    const mof = 'project-milestoneform-date';

    // Add milestone: the grid opens in the dialog on today (the field is empty); Esc closes the grid only
    await page.getByRole('button', { name: 'Add milestone' }).click();
    await milestone.getByLabel('Name').fill('Rehearsal');
    await milestone.getByRole('button', { name: 'Choose a date' }).click();
    await expect(milestone.getByRole('grid', { name: 'December 2026' })).toBeVisible();
    await expect(day(page, mof, '2026-12-04')).toBeFocused();
    await expect(cal(page, mof, 'clear')).toBeVisible(); // a work project's milestone may have no date
    await page.keyboard.press('Escape');
    await expect(cal(page, mof, 'panel')).toHaveCount(0);
    await expect(milestone).toBeVisible();
    await expect(cal(page, mof)).toBeFocused();
    await expect(milestone.getByLabel('Name')).toHaveValue('Rehearsal');
    // chosen from the keyboard: written into the field, read back, the keyboard in the field; Enter there saves the dialog as before
    await page.keyboard.press('Enter');
    await page.keyboard.press('PageDown');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await expect(milestone.getByLabel(/^Date/)).toHaveValue('1/5/27');
    await expect(milestone.getByLabel(/^Date/)).toBeFocused();
    await expect(page.getByTestId('project-milestoneform-note-date')).toHaveText('Tue 1/5/27');
    await expect(milestone).toBeVisible(); // Enter in the grid chose the day; it did not send the form
    expect(sent).toEqual([]);
    await page.keyboard.press('Enter');
    await expect(milestone).toBeHidden();
    expect(sent.map((one) => one.body)).toEqual([{ kind: 'milestone', name: 'Rehearsal', date: '2027-01-05', doneWhen: null }]);

    // Edit: the grid opens on the stored date; a deadline's date is required, so no Clear
    await page.getByRole('button', { name: 'Edit milestone Rehearsal' }).click();
    await cal(page, mof).click();
    await expect(milestone.getByRole('grid', { name: 'January 2027' }).getByRole('gridcell', { selected: true })).toHaveAccessibleName('Tuesday, January 5, 2027');
    await day(page, mof, '2027-01-08').click();
    await page.getByTestId('project-milestoneform-save').click();
    await expect(milestone).toBeHidden();
    expect(sent.at(-1)?.body).toEqual({ date: '2027-01-08' });
    await page.getByRole('button', { name: 'Add deadline' }).click();
    await cal(page, mof).click();
    await expect(cal(page, mof, 'clear')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(milestone).toBeHidden();

    // a dependency's needed-by date, then Resolve with Today from the footer
    const dependency = page.getByTestId('dialog-dependency-form');
    const nof = 'project-dependencyform-needBy';
    await page.getByRole('button', { name: 'Add dependency' }).click();
    await dependency.getByLabel('Type').selectOption('decision');
    await dependency.getByLabel('Depends on').fill('Budget approved');
    await cal(page, nof).click();
    await day(page, nof, '2026-12-18').click();
    await expect(dependency.getByLabel(/^Needed by/)).toHaveValue('12/18/26');
    await expect(page.getByTestId('project-dependencyform-note-needBy')).toHaveText('Fri 12/18/26');
    await cal(page, nof).click();
    await cal(page, nof, 'clear').click();
    await expect(dependency.getByLabel(/^Needed by/)).toHaveValue('');
    await dependency.getByLabel(/^Needed by/).fill('+2w'); // typing works as before
    await page.getByTestId('project-dependencyform-save').click();
    await expect(dependency).toBeHidden();
    expect(sent.at(-1)?.body).toMatchObject({ title: 'Budget approved', needBy: '2026-12-18' });
    const rof = 'project-dependencyform-resolve-resolvedOn';
    await page.getByRole('button', { name: 'Resolve dependency Budget approved' }).click();
    await cal(page, rof).click();
    await cal(page, rof, 'today').click();
    await expect(page.getByTestId('dialog-dependency-resolve').getByLabel(/^Resolved on/)).toHaveValue('12/4/26');
    await page.getByTestId('project-dependencyform-resolve-save').click();
    await expect(page.getByTestId('dialog-dependency-resolve')).toBeHidden();
    expect(sent.at(-1)?.body).toEqual({ resolvedOn: '2026-12-04' });
    expect((await read<{ resolvedOn: string | null }[]>(request, entrySite, bearer, `/projects/${WORK}/dependencies`)).map((row) => row.resolvedOn)).toEqual(['2026-12-04']);
  });

  test('OWN-D67 [e2e] the month grid passes axe and fits at 1440, 900 and 390 px, in a header field and in a dialog; the Waits form has the same grid (OWN-D92)', async ({ page, entrySite }) => {
    for (const width of [1440, 900, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await visit(page, entrySite, `/projects/${EVENT}`, 'project-ready');
      for (const name of ['startdate', 'finishdate']) {
        await field(page, name).click();
        await cal(page, `project-edit-${name}`).click();
        const panel = cal(page, `project-edit-${name}`, 'panel');
        await expect(panel).toBeVisible();
        await expectNoSeriousViolations(page, `the month grid of ${name} at ${width} px`);
        const box = await panel.boundingBox();
        expect(box?.x ?? -1, `${name} at ${width} px: left edge`).toBeGreaterThanOrEqual(0);
        expect((box?.x ?? 0) + (box?.width ?? 0), `${name} at ${width} px: right edge`).toBeLessThanOrEqual(width);
        expect(await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), `no sideways scroll at ${width} px`).toBe(true);
        await page.keyboard.press('Escape');
        await input(page, name).press('Escape');
      }
      await page.getByRole('button', { name: 'Add milestone' }).click();
      const dialog = page.getByTestId('dialog-milestone-form');
      await cal(page, 'project-milestoneform-date').click();
      await expect(cal(page, 'project-milestoneform-date', 'panel')).toBeVisible();
      await expectNoSeriousViolations(page, `the month grid in the milestone dialog at ${width} px`);
      const outer = await dialog.boundingBox();
      const inner = await cal(page, 'project-milestoneform-date', 'panel').boundingBox();
      expect((outer?.x ?? 0) + (outer?.width ?? 0)).toBeLessThanOrEqual(width);
      expect(inner?.x ?? -1, `the grid over the dialog at ${width} px: left edge`).toBeGreaterThanOrEqual(0); // it floats above the dialog and is not clipped by it
      expect((inner?.x ?? 0) + (inner?.width ?? 0), `the grid over the dialog at ${width} px: right edge`).toBeLessThanOrEqual(width);
      expect((inner?.y ?? 0) + (inner?.height ?? 0), `the grid over the dialog at ${width} px: bottom edge`).toBeLessThanOrEqual(900);
      expect(await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), `no sideways scroll with the dialog at ${width} px`).toBe(true);
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await visit(page, entrySite, `/projects/${WORK}`, 'project-ready');
    await page.getByRole('button', { name: 'Add wait' }).click();
    // OWN-D92: the browser's own date input shows the browser's own form, so the start of a wait is a field like the others
    const wof = 'project-waitform-start';
    await expect(page.getByTestId(wof)).toHaveAttribute('type', 'text');
    await page.getByTestId('dialog-wait-form').getByRole('button', { name: 'Choose a date' }).click();
    await expect(cal(page, wof, 'clear')).toHaveCount(0); // a wait has a start
    await expectNoSeriousViolations(page, 'the month grid in the wait dialog');
    await day(page, wof, '2026-12-14').click();
    await expect(page.getByTestId(wof)).toHaveValue('12/14/26');
    await expect(page.getByTestId(wof)).toBeFocused();
    await expect(page.getByTestId('project-waitform-note-start')).toHaveText('Mon 12/14/26');
  });
});

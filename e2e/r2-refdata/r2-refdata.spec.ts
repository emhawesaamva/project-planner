// OWN-D111 (2026-12-26, R2-REFDATA): the Settings screen (app problems P10 and P11) and the outcome edit on Goals. The records are made through the
// API on a database of its own; the page does every write under test. Today of the site is Friday 2026-12-04. Synthetic names only.
import type { Page } from '@playwright/test';
import { asRole, discardEdit, entryTest, expect, expectNoSeriousViolations, problem, read, visit, write, writesOf } from '../support/entry.ts';
import { CORPUS, armXss, expectInert } from '../support/screens.ts';

const test = entryTest('rd');
test.describe.configure({ mode: 'serial' });

interface Named { id: string; key: string; name: string; version: number }
interface Goal extends Named { outcome: string; color: string; sortOrder: number; archived: boolean }
interface Window extends Named { kind: string; start: string; finish: string; scope: string; projectIds: string[]; description: string | null; blocksMilestones: boolean }
const SECTIONS = ['general', 'goals', 'projects', 'groups', 'events', 'trash'] as const;
const toast = (page: Page) => page.getByTestId('toast-settings');
const closed = async (page: Page, id: string) => { await expect(page.getByTestId(id)).toBeHidden(); };
/** The focus is inside the page's own content, not lost to the document. */
const focusKept = (page: Page) => expect.poll(() => page.evaluate("document.activeElement !== null && document.activeElement !== document.body")).toBe(true);

let used: Goal; // the goal and the group a project uses
let team: Named;
let project: Named;

test.beforeAll(async ({ request, entrySite, bearer }) => {
  const add = <T = Named>(path: string, body: Record<string, unknown>) => write<T>(request, entrySite, bearer, 'post', path, body);
  used = await add<Goal>('/goals', { name: 'Reliable systems', color: '#2a78d6', outcome: 'Fewer **outages**.' });
  await add('/goals', { name: 'Happy members', color: '#eb6834', outcome: '' });
  await add('/goals', { name: 'Clean data', color: '#1baf7a', outcome: '' });
  team = await add('/groups', { name: 'Platform' });
  project = await add('/projects', { key: 'refdata-host', title: 'Refdata Host', startDate: '2026-12-07', sizeDays: 12, lifecycle: 'active', goalIds: [used.id], groupId: team.id });
  const person = await add('/people', { name: 'Robin Ready', kind: 'team', capacity: [{ from: '2026-12-01', percent: 100 }] });
  await add('/projects/refdata-host/assignments', { personId: person.id, allocationPercent: 100 });
  await add('/projects/refdata-host/milestones', { name: 'Go-live', date: '2026-12-22' });
});

test.describe('Settings (OWN-D111)', () => {
  test('OWN-D111 [e2e] Settings is the last entry of the rail and under More on a phone; it opens General, lists six sections and links to Workload and Team', async ({ page, entrySite }) => {
    await visit(page, entrySite, '/goals', 'goals-ready');
    await expect(page.getByTestId('nav-rail').locator('a').last()).toHaveAttribute('data-testid', 'nav-link-settings');
    await page.getByTestId('nav-link-settings').click();
    await expect(page.getByRole('heading', { level: 1, name: 'Settings: General' })).toBeFocused();
    expect(new URL(page.url()).pathname).toBe('/settings/general');
    await expect(page.getByTestId('nav-link-settings')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('settings-nav').getByRole('link')).toHaveText(['General', 'Goals', 'Projects', 'Groups', 'Calendar windows', 'Trash', 'System']);
    await expect(page.getByTestId('settings-people').getByRole('link')).toHaveText(['Workload', 'Team']);
    await page.getByTestId('settings-link-goals').click();
    await expect(page.getByRole('heading', { level: 1, name: 'Settings: Goals' })).toBeFocused();
    await expect(page.getByTestId('settings-link-goals')).toHaveAttribute('aria-current', 'page');
    await page.setViewportSize({ width: 390, height: 800 });
    await expect(page.getByTestId('nav-link-settings')).toBeHidden();
    await page.getByTestId('nav-button-more').click();
    await page.getByRole('group', { name: 'More pages' }).getByRole('link', { name: 'Settings', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Settings: General' })).toBeVisible();
  });

  test('OWN-D111 [e2e] General: the installation name reaches the header at once; a change is previewed, then sent with If-Match and the hash of a dry run of the same change; no reason is asked', async ({ page, entrySite }) => {
    await visit(page, entrySite, '/settings/general', 'settings-ready');
    const previews: string[] = [];
    page.on('request', (request) => { if (request.url().endsWith('/changes/preview')) previews.push(request.postData() ?? ''); });
    const sent = writesOf(page);
    await expect(page.getByTestId('settings-edit-name')).toHaveText('Not set');
    await page.getByTestId('settings-edit-name').click();
    await page.getByTestId('settings-edit-name-input').fill('Example Team');
    await page.getByTestId('settings-edit-name-save').click();
    await expect(page.getByTestId('settings-edit-name')).toHaveText('Example Team');
    await expect(page.getByTestId('shell-installation')).toContainText('Example Team');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: 'PATCH', path: '/settings', body: { installationName: 'Example Team', previewHash: expect.stringMatching(/^ph_/) } });
    expect(JSON.stringify(sent[0]?.body)).not.toContain('reason');
    const version = Number(sent[0]?.ifMatch?.replaceAll('"', ''));
    expect(JSON.parse(previews.at(-1) ?? '{}')).toEqual({ operations: [{ op: 'update', entity: 'settings', id: 'settings', expectedVersion: version, data: { installationName: 'Example Team' } }] });

    // a size bound: the project that changes size is named before the save
    await page.getByTestId('settings-edit-size-s').click();
    await page.getByTestId('settings-edit-size-s-input').fill('10');
    await expect(page.getByTestId('settings-edit-size-s-preview')).toHaveText('refdata-host S → M. No End date moves.');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('settings-edit-size-s')).toHaveText('up to 10 days');
    // a load limit is typed as a percentage
    await page.getByTestId('settings-edit-load-1').click();
    await page.getByTestId('settings-edit-load-1-input').fill('60%');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('settings-edit-load-1')).toHaveText('60%');
    expect(sent.at(-1)?.body).toMatchObject({ loadBands: [0.6, 0.9, 1.1, 1.3, 1.5] });
    // a choice
    await page.getByTestId('settings-edit-fiscal').click();
    await page.getByTestId('settings-edit-fiscal-input').selectOption('7');
    await page.getByTestId('settings-edit-fiscal-save').click();
    await expect(page.getByTestId('settings-edit-fiscal')).toHaveText('July');
    await expect(page.getByTestId('settings-section-calendar')).toContainText('Q1 Jul to Sep');
    // the settings nothing reads are not there
    await expect(page.getByTestId('settings-section-page')).not.toContainText(/stale|horizon/i);
  });

  test('OWN-D111 [e2e] a changed load limit reaches the Workload page: the legend, the colour of a cell and its accessible name follow it', async ({ page, request, entrySite, bearer }) => {
    // an event carries its allocation on every one of its days: the figure of a full month is exact
    const add = <T = Named>(path: string, body: Record<string, unknown>) => write<T>(request, entrySite, bearer, 'post', path, body);
    await add('/projects', { key: 'refdata-event', title: 'Refdata Event', type: 'event', startDate: '2027-01-01', finishDate: '2027-01-31', lifecycle: 'active' });
    const person = await add('/people', { name: 'Lena Limit', kind: 'team', capacity: [{ from: '2026-12-01', percent: 100 }] });
    await add('/projects/refdata-event/assignments', { personId: person.id, allocationPercent: 80 });
    const legend = page.getByTestId('load-legend').locator('li');
    const cell = page.getByTestId(`load-cell-${person.id}-2027-01`);
    const { loadBands } = await read<{ loadBands: number[] }>(request, entrySite, bearer, '/settings');
    const [a, , c, d, e] = loadBands.map((limit) => Math.round(limit * 100)); // the test before this one may have changed the first
    await visit(page, entrySite, '/workload', 'load-ready');
    await expect(legend).toHaveText([`Under ${a}%`, `${a}–90%`, `90–${c}%`, `${c}–${d}%`, `${d}–${e}%`, `Over ${e}%`]);
    await expect(cell).toHaveAttribute('data-band', 'under');
    await expect(cell).toHaveCSS('background-color', 'rgb(158, 197, 244)');
    await expect(cell).toHaveAccessibleName(`Lena Limit, Jan 27: 80% allocated, ${a}% to 90%`);

    await page.getByTestId('nav-link-settings').click();
    await page.getByTestId('settings-edit-load-2').click();
    await page.getByTestId('settings-edit-load-2-input').fill('78');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('settings-edit-load-2')).toHaveText('78%');
    await page.getByTestId('nav-link-workload').click(); // inside the app: no reload of the page
    await expect(legend).toHaveText([`Under ${a}%`, `${a}–78%`, `78–${c}%`, `${c}–${d}%`, `${d}–${e}%`, `Over ${e}%`]);
    await expect(cell).toHaveAttribute('data-band', 'full');
    await expect(cell).toHaveCSS('background-color', 'rgb(157, 208, 167)');
    await expect(cell).toHaveAccessibleName(`Lena Limit, Jan 27: 80% allocated, 78% to ${c}%`);
  });

  test('OWN-D111 [e2e] General: a refused save keeps what was typed; leaving with it asks first', async ({ page, entrySite }) => {
    await visit(page, entrySite, '/settings/general', 'settings-ready');
    await page.route('**/api/v1/settings', (route) => (route.request().method() === 'PATCH' ? route.fulfill(problem(422, 'validation', [{ source: 'body', path: '/hoursPerDay', code: 'settings.invalid', message: 'The hours are not accepted.' }])) : route.continue()));
    await page.getByTestId('settings-edit-hours').click();
    await page.getByTestId('settings-edit-hours-input').fill('8');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('settings-edit-hours-error')).toHaveText('The hours are not accepted.');
    await expect(page.getByTestId('settings-edit-hours-input')).toHaveValue('8');
    await page.getByTestId('settings-link-goals').click();
    await expect(page.getByTestId('dialog-unsaved')).toBeVisible();
    await page.getByTestId('dialog-unsaved-keep').click();
    await expect(page.getByTestId('settings-edit-hours-input')).toBeFocused();
    await page.getByTestId('settings-link-goals').click();
    await discardEdit(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Settings: Goals' })).toBeVisible();
  });

  test('OWN-D111 [e2e] Goals: the colour picker offers seven named colours and a custom one with a contrast check, and opens on the next unused colour; a goal is added (P02/AC-19 entry clause)', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, '/settings/goals', 'settings-ready');
    const sent = writesOf(page);
    await page.getByTestId('settings-goal-add').click();
    const dialog = page.getByTestId('dialog-settings-goal');
    await expect(dialog.getByRole('group', { name: 'Colour' }).getByRole('radio')).toHaveCount(8);
    await expect(dialog.getByRole('radio', { name: 'Yellow' })).toBeChecked(); // the first three are taken
    await expectNoSeriousViolations(page, 'the Add goal dialog');
    await page.getByTestId('settings-goalform-save').click();
    await expect(page.getByTestId('settings-goalform-error-name')).toHaveText('Enter a name.');
    await page.getByTestId('settings-goalform-name').fill('clean DATA');
    await page.getByTestId('settings-goalform-save').click();
    await expect(page.getByTestId('settings-goalform-error-name')).toHaveText('This name is already used.'); // the server's refusal, at the field
    await page.getByTestId('settings-goalform-name').fill('Faster delivery');
    await page.getByTestId('settings-goalform-outcome').fill('Half the lead time.');
    await dialog.getByRole('radio', { name: 'Custom' }).check();
    await page.getByTestId('settings-goalform-color-value').fill('#ffff00');
    await expect(page.getByTestId('settings-goalform-color-contrast')).toContainText('Below 3:1');
    await page.getByTestId('settings-goalform-color-value').fill('#zz');
    await page.getByTestId('settings-goalform-save').click();
    await expect(page.getByTestId('settings-goalform-error-color')).toBeVisible();
    await expect(page.getByTestId('settings-goalform-color-value')).toBeFocused();
    await page.getByTestId('settings-goalform-color-value').fill('#334455');
    await page.getByTestId('settings-goalform-save').click();
    await closed(page, 'dialog-settings-goal');
    await expect(toast(page)).toContainText('Goal "Faster delivery" added.');
    await expect(page.getByTestId('settings-goal-add')).toBeFocused();
    const made = (await read<Goal[]>(request, entrySite, bearer, '/goals')).find((goal) => goal.name === 'Faster delivery');
    expect(made).toMatchObject({ outcome: 'Half the lead time.', sortOrder: 3 });
    expect(made?.color.toLowerCase()).toBe('#334455');
    expect(sent.filter((one) => one.path === '/goals')).toHaveLength(2); // the refused name and the goal

    // the colour of a goal that exists
    await page.getByTestId(`settings-goal-${made?.id}-colour`).click();
    await page.getByTestId('dialog-settings-goal').getByRole('radio', { name: 'Purple' }).check();
    await page.getByTestId('settings-goalform-save').click();
    await closed(page, 'dialog-settings-goal');
    await expect(page.getByTestId(`settings-goal-${made?.id}-colour`)).toContainText('Purple');
    await expect(page.getByTestId(`settings-goal-${made?.id}-colour`)).toBeFocused();
    expect(sent.at(-1)).toMatchObject({ method: 'PATCH', path: `/goals/${made?.id}`, ifMatch: '"1"' });
  });

  test('OWN-D111 [e2e] Goals: outcome and order in place; a goal a project uses is not deleted, the project is named and Archive is offered; an unused one is deleted', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, '/settings/goals', 'settings-ready');
    const list = () => read<Goal[]>(request, entrySite, bearer, '/goals');
    const clean = (await list()).find((goal) => goal.name === 'Clean data') as Goal;
    await page.getByTestId(`settings-goal-${clean.id}-outcome-display`).click();
    await page.getByTestId(`settings-goal-${clean.id}-outcome-input`).fill('No *duplicates*.');
    await page.getByTestId(`settings-goal-${clean.id}-outcome-save`).click();
    await expect(page.getByTestId(`settings-goal-${clean.id}-outcome-text`).locator('em')).toHaveText('duplicates');
    await page.getByTestId(`settings-goal-${clean.id}-order`).click();
    await page.getByTestId(`settings-goal-${clean.id}-order-input`).fill('9');
    await expect(page.getByTestId(`settings-goal-${clean.id}-order-error`)).toHaveText('The order is a whole number from 1 to 4.');
    await page.getByTestId(`settings-goal-${clean.id}-order-input`).fill('1');
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-testid="settings-goals-table"] tbody tr').first()).toContainText('Clean data');
    expect((await list()).map((goal) => goal.name)).toEqual(['Clean data', 'Reliable systems', 'Happy members', 'Faster delivery']);

    await page.getByTestId(`settings-goal-${used.id}-delete`).click();
    await expect(page.getByTestId('settings-delete-cancel')).toBeFocused();
    await page.getByTestId('settings-delete-confirm').click();
    await expect(page.getByTestId('settings-delete-used')).toContainText('1 project uses this goal: refdata-host. It was not deleted.');
    await expect(page.getByTestId('settings-delete-confirm')).toHaveText('Archive goal');
    await expectNoSeriousViolations(page, 'the refused delete');
    // an Archive that fails stays an Archive: the next press must never be a delete (OWN-D134)
    const sent = writesOf(page);
    for (const [status, code, said] of [[500, 'internal', 'Try again.'], [409, 'version_conflict', 'Archive again to archive it as it is now']] as const) {
      await page.route(`**/api/v1/goals/${used.id}`, (route) => (route.request().method() === 'PATCH' ? route.fulfill(problem(status, code)) : route.continue()));
      await page.getByTestId('settings-delete-confirm').click();
      await expect(page.getByTestId('settings-delete-error')).toContainText(said);
      await expect(page.getByTestId('settings-delete-confirm')).toHaveText('Archive goal');
      await expect(page.getByTestId('settings-delete-confirm')).toBeEnabled();
      await page.unroute(`**/api/v1/goals/${used.id}`);
    }
    expect(sent.map((one) => [one.method, one.body])).toEqual([['PATCH', { archived: true }], ['PATCH', { archived: true }]]);
    await page.getByTestId('settings-delete-confirm').click();
    await closed(page, 'dialog-settings-delete');
    await expect(page.getByTestId(`settings-goal-${used.id}`)).toContainText('Archived');
    await page.getByTestId(`settings-goal-${used.id}-archive`).click(); // Unarchive
    await expect(page.getByTestId(`settings-goal-${used.id}`)).not.toContainText('Archived');

    const faster = (await list()).find((goal) => goal.name === 'Faster delivery') as Goal;
    await page.getByTestId(`settings-goal-${faster.id}-delete`).click();
    await page.getByTestId('settings-delete-confirm').click();
    await closed(page, 'dialog-settings-delete');
    await expect(page.getByTestId(`settings-goal-${faster.id}`)).toHaveCount(0);
    await expect(page.getByTestId('settings-goal-add')).toBeFocused(); // the row that opened it is gone
    expect((await list()).some((goal) => goal.id === faster.id)).toBe(false);
  });

  test('OWN-D111 [e2e] Groups: add, rename, describe, archive and delete; a group in use names its project', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, '/settings/groups', 'settings-ready');
    await page.getByTestId('settings-group-add').click();
    await page.getByTestId('settings-groupform-name').fill('Finance');
    await page.getByTestId('settings-groupform-description').fill('Billing work');
    await page.keyboard.press('Enter');
    await closed(page, 'dialog-settings-group');
    const group = (await read<(Named & { description: string | null })[]>(request, entrySite, bearer, '/groups')).find((one) => one.name === 'Finance') as Named;
    const id = `settings-group-${group.id}`;
    await expect(page.getByTestId(`${id}-description`)).toHaveText('Billing work');
    await page.getByTestId(`${id}-name`).click();
    await page.getByTestId(`${id}-name-input`).fill('platform');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId(`${id}-name-error`)).toHaveText('This name is already used.');
    await page.getByTestId(`${id}-name-input`).fill('Money');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId(`${id}-name`)).toHaveText('Money');
    await page.getByTestId(`${id}-description`).click();
    await page.getByTestId(`${id}-description-input`).fill('');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId(`${id}-description`)).toHaveText('None');
    expect(await read(request, entrySite, bearer, `/groups/${group.id}`)).toMatchObject({ name: 'Money', description: null });
    await page.getByTestId(`${id}-delete`).click();
    await page.getByTestId('settings-delete-confirm').click();
    await expect(page.getByTestId(id)).toHaveCount(0);
    await page.getByTestId(`settings-group-${team.id}-delete`).click();
    await page.getByTestId('settings-delete-confirm').click();
    await expect(page.getByTestId('settings-delete-used')).toContainText('1 project uses this group: refdata-host.');
    await page.getByTestId('settings-delete-cancel').click();
    await expect(page.getByTestId(`settings-group-${team.id}-delete`)).toBeFocused();
  });

  test('OWN-D111 [e2e] Calendar windows: add with the notes it makes said first, edit only what changed, answer a conflict by saving again, delete; no End date moves', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, '/settings/events', 'settings-ready');
    const end = async () => (await read<{ finishChanges?: unknown; schedule?: { finish: string } }>(request, entrySite, bearer, '/plan/projects/refdata-host')).schedule?.finish;
    const before = await end();
    const sent = writesOf(page);
    await expect(page.getByTestId('state-empty-settings')).toBeVisible();
    await page.getByTestId('settings-window-add').click();
    const form = (name: string) => page.getByTestId(`settings-windowform-${name}`);
    await form('name').fill('Year-end freeze');
    await form('start').fill('12/21/26');
    await form('finish').fill('12/20/26');
    await form('save').click();
    await expect(form('error-finish')).toHaveText('The last day is before the first day.');
    await form('finish').fill('1/1/27');
    await expect(form('note-finish')).toContainText("Holiday (New Year's Day)");
    await expect(form('preview')).toContainText('New schedule note:');
    await expect(form('preview')).toContainText('No End date moves.');
    await form('kind').selectOption('cycle');
    await expect(form('warns')).toHaveValue('no'); // the type brings its default
    await form('kind').selectOption('freeze');
    await expect(form('warns')).toHaveValue('yes');
    await expectNoSeriousViolations(page, 'the calendar window dialog');
    await form('save').click();
    await closed(page, 'dialog-settings-window');
    const made = (await read<Window[]>(request, entrySite, bearer, '/events'))[0] as Window;
    expect(made).toMatchObject({ name: 'Year-end freeze', kind: 'freeze', start: '2026-12-21', finish: '2027-01-01', scope: 'all', projectIds: [], description: null, blocksMilestones: true });
    await expect(page.getByTestId(`settings-window-${made.id}-dates`)).toHaveText('12/21/26 to 1/1/27');
    expect(await end()).toBe(before);

    // an edit for selected projects, while someone else changes the same window
    await page.getByTestId(`settings-window-${made.id}-edit`).click();
    await form('scope').selectOption('projects');
    await form('save').click();
    await expect(form('error-projectIds')).toHaveText('Choose at least one project.');
    await form('projectIds').getByRole('checkbox', { name: 'Refdata Host' }).check();
    await write(request, entrySite, bearer, 'patch', `/events/${made.id}`, { description: 'Theirs' }, made.version);
    await form('save').click();
    await expect(form('error')).toHaveText('Someone changed this since you opened it. Save again to keep your values, or Cancel to see theirs.');
    await expect(form('projectIds').getByRole('checkbox', { name: 'Refdata Host' })).toBeChecked();
    await form('save').click();
    await closed(page, 'dialog-settings-window');
    expect(sent.at(-1)).toMatchObject({ method: 'PATCH', ifMatch: `"${made.version + 1}"`, body: { scope: 'projects', projectIds: [project.id] } });
    expect(await read(request, entrySite, bearer, `/events/${made.id}`)).toMatchObject({ scope: 'projects', projectIds: [project.id], description: 'Theirs' }); // their field is untouched
    await expect(page.getByTestId(`settings-window-${made.id}`)).toContainText('Refdata Host');

    await page.getByTestId(`settings-window-${made.id}-delete`).click();
    await expect(page.getByTestId('settings-delete-preview')).toHaveText('2 schedule notes go away. No End date moves.'); // the milestone's and the End date's
    await page.getByTestId('settings-delete-confirm').click();
    await closed(page, 'dialog-settings-delete');
    await expect(page.getByTestId('state-empty-settings')).toBeVisible();
    await focusKept(page);
  });

  test('OWN-D111 [e2e] the holidays of OWN-D99 are listed as built in, with no control', async ({ page, entrySite }) => {
    await visit(page, entrySite, '/settings/events', 'settings-ready');
    const section = page.getByTestId('settings-section-holidays');
    await expect(section.getByRole('heading', { name: 'Built-in holidays' })).toBeVisible();
    await expect(section.getByRole('listitem')).toHaveCount(25); // twelve a year; 1/1/28 is a Saturday, so it is observed on 12/31/27 as well
    await expect(section).toContainText('Fri 12/25/26 Christmas Day');
    await expect(section.locator('button, input, a')).toHaveCount(0);
  });

  test('OWN-D111 [e2e] Trash lists deleted projects, closed ones too, and people; Restore puts one back', async ({ page, request, entrySite, bearer }) => {
    const headers = (version: number) => ({ authorization: `Bearer ${bearer}`, 'if-match': `"${version}"` });
    const reason = encodeURIComponent('OWN-D111 e2e (synthetic)');
    const gone = await write<Named>(request, entrySite, bearer, 'post', '/projects', { key: 'refdata-gone', title: 'Refdata Gone', lifecycle: 'active' });
    const done = await write<Named>(request, entrySite, bearer, 'post', '/projects', { key: 'refdata-done', title: 'Refdata Done', startDate: '2026-11-02', sizeDays: 2, lifecycle: 'complete', closure: { date: '2026-11-20' } });
    const person = await write<Named>(request, entrySite, bearer, 'post', '/people', { name: 'Lee Left', kind: 'team' });
    for (const [path, record] of [['projects', gone], ['projects', done], ['people', person]] as const) expect((await request.delete(`${entrySite.api.baseUrl}/api/v1/${path}/${record.id}?reason=${reason}`, { headers: headers(record.version) })).status()).toBe(200);
    await visit(page, entrySite, '/settings/trash', 'settings-ready');
    await expect(page.getByTestId('settings-trash-table').locator('tbody tr')).toHaveCount(3);
    await expect(page.getByTestId('settings-section-page').getByRole('button', { name: /^Delete permanently: / })).toHaveCount(3); // owner 2026-12-30: e2e/own-trash-permanent
    for (const record of [gone, person]) {
      await page.getByTestId(`settings-trash-${record.id}-restore`).click();
      await expect(page.getByTestId(`settings-trash-${record.id}`)).toHaveCount(0);
      await focusKept(page);
    }
    await expect(toast(page).last()).toContainText('Person "Lee Left" restored.');
    expect((await read<Named>(request, entrySite, bearer, '/projects/refdata-gone')).key).toBe('refdata-gone');
    expect((await read<Named>(request, entrySite, bearer, `/people/${person.id}`)).name).toBe('Lee Left');
  });

  test('OWN-D111 [e2e] Goals screen: the owner edits an outcome in place and the card shows it (P06/AC-17 entry clause)', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, '/goals', 'goals-ready');
    const sent = writesOf(page);
    await page.getByTestId(`goals-edit-${used.id}-display`).click();
    await expect(page.getByTestId(`goals-edit-${used.id}-input`)).toHaveValue('Fewer **outages**.');
    await page.getByTestId(`goals-edit-${used.id}-input`).fill('No **surprises**.');
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(page.getByTestId(`goals-outcome-${used.id}`).locator('strong')).toHaveText('surprises');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: 'PATCH', path: `/goals/${used.id}`, body: { outcome: 'No **surprises**.' } });
    expect((await read<Goal>(request, entrySite, bearer, `/goals/${used.id}`)).outcome).toBe('No **surprises**.');
    await page.getByTestId(`goals-edit-${used.id}-display`).click();
    await page.getByTestId(`goals-edit-${used.id}-input`).fill('changed');
    await page.keyboard.press('Escape');
    await discardEdit(page);
    await expect(page.getByTestId(`goals-edit-${used.id}`)).toBeFocused();
    await expectNoSeriousViolations(page, 'Goals with the outcome edit');
  });

  test('OWN-D111 [e2e] a viewer reads every section and the Goals screen with no control; a planner edits goals, groups and windows but not General, and cannot restore', async ({ page, entrySite, browser }) => {
    await asRole(page, 'viewer');
    for (const section of SECTIONS) {
      await visit(page, entrySite, `/settings/${section}`, 'settings-ready');
      await expect(page.getByTestId('settings-section-page').locator('button, input, select, textarea'), section).toHaveCount(0);
    }
    await visit(page, entrySite, '/settings/general', 'settings-ready');
    await expect(page.getByTestId('settings-value-name')).toHaveText('Example Team');
    await expect(page.getByTestId('settings-note-readonly')).toBeVisible();
    await visit(page, entrySite, '/goals', 'goals-ready');
    await expect(page.getByTestId('goals-grid').locator('button')).toHaveCount(0);

    const context = await browser.newContext();
    try {
      const planner = await context.newPage();
      await asRole(planner, 'planner');
      for (const [section, add] of [['goals', 'goal'], ['groups', 'group'], ['events', 'window']] as const) {
        await visit(planner, entrySite, `/settings/${section}`, 'settings-ready');
        await expect(planner.getByTestId(`settings-${add}-add`)).toBeVisible();
      }
      for (const section of ['general', 'projects', 'trash']) {
        await visit(planner, entrySite, `/settings/${section}`, 'settings-ready');
        await expect(planner.getByTestId('settings-section-page').locator('button, input, select, textarea'), section).toHaveCount(0);
      }
    } finally {
      await context.close();
    }
  });

  test('OWN-D111 [e2e] every section passes axe and keeps the page inside the window at 1440, 900 and 390 px, with a field open and with a dialog open', async ({ page, entrySite }) => {
    for (const [width, height] of [[1440, 900], [900, 800], [390, 800]] as const) {
      await page.setViewportSize({ width, height });
      for (const section of SECTIONS) {
        await visit(page, entrySite, `/settings/${section}`, 'settings-ready');
        const where = `${section} at ${width}px`;
        if (section === 'general') await page.getByTestId('settings-edit-size-m').click();
        if (section === 'goals') await page.getByTestId(`settings-goal-${used.id}-name`).click();
        await expectNoSeriousViolations(page, where);
        expect(await page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth'), where).toBeLessThanOrEqual(0);
        if (section === 'events') {
          await page.getByTestId('settings-window-add').click();
          await expect(page.getByTestId('dialog-settings-window')).toBeVisible();
          await expectNoSeriousViolations(page, `${where}, dialog`);
          await page.keyboard.press('Escape'); // unchanged: closes at once
          await closed(page, 'dialog-settings-window');
          await expect(page.getByTestId('settings-window-add')).toBeFocused();
        }
      }
    }
  });

  test('OWN-D111 [e2e] the XSS corpus in goal, group and calendar window text is inert text in Settings (P02/AC-13, the group and window descriptions)', async ({ page, request, entrySite, bearer }) => {
    const text = CORPUS.join(' ');
    const add = (path: string, body: Record<string, unknown>) => write<Named>(request, entrySite, bearer, 'post', path, body);
    await add('/goals', { name: CORPUS[0], color: '#e87ba4', outcome: text });
    await add('/groups', { name: CORPUS[1], description: text });
    await add('/events', { name: CORPUS[2], kind: 'other', start: '2027-02-01', finish: '2027-02-02', scope: 'all', description: text });
    const dialogs = await armXss(page);
    for (const [section, shown] of [['goals', CORPUS[0]], ['groups', CORPUS[1]], ['events', CORPUS[2]]] as const) {
      await visit(page, entrySite, `/settings/${section}`, 'settings-ready');
      await expect(page.getByTestId('settings-section-page')).toContainText(shown ?? '');
      await expectInert(page, 'settings-section-page', dialogs);
    }
  });
});

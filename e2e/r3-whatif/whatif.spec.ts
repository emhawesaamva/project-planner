// R3-WHATIF (OWN-D138, OWN-D144): the start-date What if screen. The plan is built through the API; the page does every write under test. Today of the site is
// Friday 2026-12-04. Alpha and Beta share Avery at 70 % each and do not overlap, so nobody is over 110 % until Beta starts in Alpha's months. Synthetic names only.
import type { APIRequestContext, Page } from '@playwright/test';
import { apiRequests, asRole, entryTest, expect, expectNoSeriousViolations, problem, read, visit, write, writesOf } from '../support/entry.ts';
import type { Site } from '../support/entry.ts';

const test = entryTest('wi');
test.describe.configure({ mode: 'serial' }); // one plan, built once

interface Doc { id: string; version: number; key: string; startDate: string | null; finishDate: string | null; needBy: string | null }
interface PlanRow { key: string; startDate: string | null; schedule: { finish: string | null } }
interface Preview { impact: { finishChanges: { projectKey: string; before: string; after: string }[]; load: { changedCells: { personId: string; ym: string; before: number; after: number; overBefore: boolean; overAfter: boolean }[] } } }
let avery: Doc;
let blake: Doc;
let morgan: Doc;

const md = (day: string): string => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}/${day.slice(2, 4)}`;
const starts = async (request: APIRequestContext, site: Site, bearer: string): Promise<Record<string, string | null>> => Object.fromEntries((await read<PlanRow[]>(request, site, bearer, '/plan/projects')).map((row) => [row.key, row.startDate]));
const field = (page: Page, key: string) => page.getByTestId(`whatif-start-${key}`);
const settled = (page: Page) => expect(page.getByTestId('whatif-result')).toHaveAttribute('data-state', 'ready');
const open = (page: Page, site: Site, query = '') => visit(page, site, `/what-if${query}`, 'whatif-ready');
async function choose(page: Page, key: string, text: string): Promise<void> {
  await field(page, key).fill(text);
  await field(page, key).press('Enter');
}
/** The last answer of the server's preview, as the page received it. */
function previews(page: Page): Preview[] {
  const seen: Preview[] = [];
  page.on('response', (response) => { if (new URL(response.url()).pathname === '/api/v1/changes/preview' && response.ok()) void response.json().then((body: { data: Preview }) => seen.push(body.data)).catch(() => undefined); });
  return seen;
}

test.beforeAll(async ({ playwright, entrySite, bearer }) => {
  const request = await playwright.request.newContext();
  const add = <T = Doc>(path: string, body: Record<string, unknown>) => write<T>(request, entrySite, bearer, 'post', path, body);
  const capacity = [{ from: '2026-01-01', percent: 100 }];
  avery = await add('/people', { name: 'Avery Sample', kind: 'team', capacity });
  blake = await add('/people', { name: 'Blake Sample', kind: 'team', capacity });
  morgan = await add('/people', { name: 'Morgan Sample', kind: 'project-manager', capacity });
  const group = await add('/groups', { name: 'Platform' });
  await add('/projects', { key: 'alpha-move', title: 'Alpha Move', startDate: '2027-01-04', sizeDays: 28, lifecycle: 'active', groupId: group.id });
  const beta = await add('/projects', { key: 'beta-move', title: 'Beta Move', startDate: '2027-05-03', sizeDays: 28, lifecycle: 'active', groupId: group.id });
  await add('/projects', { key: 'gamma-waits', title: 'Gamma Waits', startDate: '2027-01-04', sizeDays: 10, lifecycle: 'active' });
  await add('/projects', { key: 'delta-unsized', title: 'Delta Unsized', startDate: '2027-02-01', lifecycle: 'active' });
  await add('/projects', { key: 'epsilon-event', title: 'Epsilon Event', type: 'event', startDate: '2027-03-01', finishDate: '2027-03-03', lifecycle: 'active' });
  const closed = await add('/projects', { key: 'zeta-closed', title: 'Zeta Closed', startDate: '2027-01-04', lifecycle: 'active' });
  await write(request, entrySite, bearer, 'post', '/projects/zeta-closed/cancel', { date: '2026-12-04', outcome: 'Not needed.' }, closed.version);
  for (const key of ['alpha-move', 'beta-move']) for (const person of [avery, morgan]) await add(`/projects/${key}/assignments`, { personId: person.id, allocationPercent: 70 });
  await add('/projects/gamma-waits/assignments', { personId: blake.id, allocationPercent: 50 });
  const milestone = await add('/projects/beta-move/milestones', { name: 'Handed over', date: '2027-05-17' });
  await add('/projects/gamma-waits/dependencies', { type: 'project', title: 'The hand-over', target: { projectId: beta.id, milestoneId: milestone.id } });
  await add('/projects/beta-move/dependencies', { type: 'decision', title: 'The sign-off', milestoneId: milestone.id, needBy: '2027-05-17' });
  await request.dispose();
});

test.describe('What if', () => {
  test('OWN-D144-AC-03 [e2e] two starts changed: each End date and the load by month stand beside those of the plan, as the server gave them; over-allocation is said by month and a project manager never is; a project that waits keeps its End date; nothing is written; a reload keeps the changes and no other screen shows them; Reset puts one back', async ({ page, request, entrySite, bearer }) => {
    const answers = previews(page);
    await open(page, entrySite);
    const sent = writesOf(page);
    await expect(page.getByTestId('nav-link-what-if')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('whatif-left-out')).toHaveText('Not listed, because a closed project does not move: Zeta Closed.');
    await expect(page.getByTestId('whatif-row-zeta-closed')).toHaveCount(0);
    await expect(page.getByTestId('whatif-banner')).toHaveCount(0);
    // owner 2026-12-29: everyone is listed from the start; with the box cleared only the people whose load changes are
    await expect(page.getByTestId('whatif-input-everyone')).toBeChecked();
    await expect(page.getByTestId(`whatif-load-row-${blake.id}`)).toBeVisible();
    await page.getByTestId('whatif-input-everyone').uncheck();
    await expect(page.getByTestId('whatif-load-none')).toHaveText('Change a start date to compare the load.');
    await page.getByTestId('whatif-input-everyone').check();

    await field(page, 'alpha-move').fill('1/16/27'); // a Saturday, read back as on the project page
    await expect(page.getByTestId('whatif-note-alpha-move')).toContainText('Sat 1/16/27');
    await expect(page.getByTestId('whatif-warning-alpha-move')).toHaveText('Saturday');
    await choose(page, 'alpha-move', '+1w');
    await expect(field(page, 'alpha-move')).toHaveValue('1/11/27');
    await choose(page, 'beta-move', '1/4/27');
    await settled(page);
    await expect(page.getByTestId('whatif-banner-count')).toHaveText('2 what-if changes not saved.');
    await expect(page.getByTestId('whatif-changed-alpha-move')).toBeVisible();

    const impact = (answers.at(-1) as Preview).impact;
    expect(impact.finishChanges.map((change) => change.projectKey).sort()).toEqual(['alpha-move', 'beta-move']);
    for (const change of impact.finishChanges) {
      await expect(page.getByTestId(`whatif-end-${change.projectKey}`)).toHaveText(md(change.before));
      await expect(page.getByTestId(`whatif-newend-${change.projectKey}`)).toHaveText(md(change.after));
    }
    await expect(page.getByTestId('whatif-difference-alpha-move')).toHaveText(/^\d+ working days? later$/);
    await expect(page.getByTestId('whatif-difference-beta-move')).toHaveText(/^\d+ working days earlier$/);
    // BR-FINISH-12: an End date comes from the project's own work, so the one that waits for Beta keeps its own
    await expect(page.getByTestId('whatif-difference-gamma-waits')).toHaveText('No change');
    await expect(page.getByTestId('whatif-newend-delta-unsized')).toContainText('No schedule');
    await expect(page.getByTestId('whatif-difference-delta-unsized')).toHaveText('No change');

    const effects = page.getByTestId('whatif-effects');
    await expect(effects).toContainText('2 projects move.');
    await expect(effects).toContainText('2 End dates change: 1 later, 1 earlier.');
    await expect(effects).toContainText('1 milestone moves with them.');
    await expect(effects).toContainText("1 needed-by date set to a milestone's date follows it."); // Beta's own dependency
    await expect(effects).toContainText('1 person would be over 110% in Jan 2027.');
    const cells = impact.load.changedCells;
    const january = cells.find((cell) => cell.personId === avery.id && cell.ym === '2027-01');
    expect(january).toMatchObject({ overBefore: false, overAfter: true });
    await expect(page.getByTestId(`whatif-cell-${avery.id}-2027-01`)).toContainText(`${Math.round(january?.before ?? 0)}% → ${Math.round(january?.after ?? 0)}%`);
    await expect(page.getByTestId(`whatif-cell-${avery.id}-2027-01`)).toContainText('now over');
    await expect(page.getByTestId(`whatif-cell-${morgan.id}-2027-01`)).toContainText('→');
    await expect(page.getByTestId(`whatif-cell-${morgan.id}-2027-01`)).not.toContainText('over');
    await expect(page.getByTestId('whatif-over-2027-01')).toHaveText('0 → 1');
    await expect(page.getByTestId(`whatif-load-row-${blake.id}`)).toBeVisible();
    await page.getByTestId('whatif-input-everyone').uncheck();
    await expect(page.getByTestId(`whatif-load-row-${blake.id}`)).toHaveCount(0); // his load does not change
    await expect(page.getByTestId(`whatif-load-row-${avery.id}`)).toBeVisible();
    await page.getByTestId('whatif-input-everyone').check();

    // owner 2026-12-29: a cell opens the drawer of the People screen: the month's figure now and with the what-if starts, and the projects behind it; nothing can be changed there
    const cell = page.getByTestId(`whatif-cell-${avery.id}-2027-01`);
    await cell.click();
    const drawer = page.getByTestId('load-popover');
    await expect(drawer).toHaveAttribute('data-person', avery.id);
    await expect(drawer).toHaveAttribute('data-month', '2027-01');
    await expect(cell).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByTestId('load-popover-after')).toHaveText(`→ ${Math.round(january?.after ?? 0)}% with the what-if starts`);
    // owner 2026-12-30: the list is the month with the what-if starts, so it adds up to the what-if figure; what the starts change on a line is said there
    await expect(page.getByTestId('load-popover-note')).toHaveCount(0);
    await expect(page.getByTestId('load-popover-whatif')).toHaveText('The work and the projects below are with the what-if starts.');
    await expect(drawer.getByRole('list', { name: 'Contributions' }).getByRole('listitem')).toHaveCount(2);
    await expect(page.getByTestId('load-popover-changed-beta-move')).toHaveText('New this month with the what-if starts');
    await expect(page.getByTestId('load-popover-changed-alpha-move')).toHaveText(/^Changed by the what-if starts: \d+%, \d+ working days now$/);
    const parts = await drawer.locator('[data-testid^="load-popover-share-"]').allTextContents();
    expect(parts).toHaveLength(2);
    expect(parts.reduce((sum, text) => sum + Number.parseInt(text, 10), 0)).toBe(Math.round(january?.after ?? 0));
    await expect(drawer.getByRole('textbox')).toHaveCount(0);
    await expect(drawer.getByRole('button')).toHaveCount(1); // Close: no allocation is edited here
    await page.keyboard.press('Escape');
    await expect(drawer).toHaveCount(0);
    await expect(cell).toBeFocused();
    // a month that Beta leaves: it is said apart and is no part of the sum
    await page.getByTestId(`whatif-cell-${avery.id}-2027-05`).click();
    await expect(page.getByTestId('load-popover-after')).toHaveText('→ 0% with the what-if starts');
    await expect(page.getByTestId('load-popover-left-beta-move')).toContainText('Beta Move');
    await expect(page.getByTestId('load-popover-whatif')).toHaveText('No projects this month with the what-if starts.');
    await page.keyboard.press('Escape');
    await cell.focus();
    await page.keyboard.press('ArrowDown'); // the grid of the People screen: arrows move, Enter opens
    await page.keyboard.press('Enter');
    await expect(drawer).toBeVisible();
    await expect(drawer).not.toHaveAttribute('data-person', avery.id);
    await page.getByTestId('load-popover-close').click();
    await expect(drawer).toHaveCount(0);

    expect(sent).toEqual([]);
    expect(await starts(request, entrySite, bearer)).toMatchObject({ 'alpha-move': '2027-01-04', 'beta-move': '2027-05-03' });

    await page.reload();
    await expect(page.getByTestId('whatif-ready')).toBeAttached();
    await expect(field(page, 'beta-move')).toHaveValue('1/4/27');
    await settled(page);
    await page.getByTestId('nav-link-projects').click(); // leaving asks nothing, and only this screen knows of the changes
    await expect(page.getByTestId('projects-ready')).toBeAttached();
    await expect(page.getByTestId('dialog-unsaved')).toBeHidden();
    await visit(page, entrySite, '/projects?view=table', 'projects-ready');
    await expect(page.getByTestId('projects-cell-beta-move-start')).toContainText('5/3/27');
    await page.getByTestId('nav-link-what-if').click();
    await settled(page);

    await page.getByTestId('whatif-reset-beta-move').click();
    await expect(field(page, 'beta-move')).toHaveValue('5/3/27');
    await expect(field(page, 'beta-move')).toBeFocused();
    await expect(page.getByTestId('whatif-banner-count')).toHaveText('1 what-if change not saved.');
    await settled(page);
    await expect(page.getByTestId('whatif-difference-beta-move')).toHaveText('No change');
    await expect(effects).toContainText('No one becomes over-allocated');
  });

  test('OWN-D144-AC-04 [e2e] Apply all writes every start as one change set, clears the draft and shows the saved plan; an event moves whole; one Undo puts every start back', async ({ page, request, entrySite, bearer }) => {
    await open(page, entrySite);
    const sent = writesOf(page);
    await choose(page, 'alpha-move', '1/11/27');
    await choose(page, 'beta-move', '2/1/27');
    await choose(page, 'epsilon-event', '3/8/27');
    await settled(page);
    const after = await page.getByTestId('whatif-newend-beta-move').textContent();
    await expect(page.getByTestId('whatif-newend-epsilon-event')).toHaveText('3/10/27');
    let asked = 0;
    page.on('request', (one) => { if (new URL(one.url()).pathname === '/api/v1/changes/preview') asked += 1; });
    await page.getByTestId('whatif-button-apply').click();
    await expect(page.getByTestId('toast-whatif')).toContainText('Start date of 3 projects changed.');
    await expect(page.getByTestId('whatif-banner')).toHaveCount(0);
    await expect(page.getByTestId('whatif-now-beta-move')).toHaveText('2/1/27');
    await expect(page.getByTestId('whatif-end-beta-move')).toHaveText(after ?? '');
    expect(asked, 'the starts just saved are not asked about again: the answer would be a 409').toBe(0);
    expect(sent.map((one) => [one.method, one.path])).toEqual([['POST', '/changes']]);
    expect((sent[0]?.body as { operations: { data: unknown }[] }).operations.map((operation) => operation.data)).toEqual(expect.arrayContaining([{ startDate: '2027-01-11' }, { startDate: '2027-02-01' }, { startDate: '2027-03-08' }]));
    expect(await page.evaluate("window.sessionStorage.getItem('pp.whatif')")).toBeNull();
    expect((await read<Doc>(request, entrySite, bearer, '/projects/epsilon-event')).finishDate).toBe('2027-03-10');

    await expect(page.getByTestId('toast-button-undo')).toHaveCount(1);
    await page.getByTestId('toast-button-undo').click();
    await expect(page.getByTestId('toast-undone')).toBeVisible();
    expect(await starts(request, entrySite, bearer)).toMatchObject({ 'alpha-move': '2027-01-04', 'beta-move': '2027-05-03', 'epsilon-event': '2027-03-01' });
    await expect(page.getByTestId('whatif-now-beta-move')).toHaveText('5/3/27');
  });

  test('OWN-D144-AC-05 [e2e] Discard asks first and writes nothing; signing out drops the changes', async ({ page, entrySite }) => {
    await open(page, entrySite);
    const sent = writesOf(page);
    await choose(page, 'alpha-move', '1/11/27');
    await page.getByTestId('whatif-button-discard').click();
    await expect(page.getByTestId('dialog-whatif-discard')).toContainText('The what-if start of 1 project is dropped.');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('whatif-button-discard')).toBeFocused();
    await expect(field(page, 'alpha-move')).toHaveValue('1/11/27');
    await page.getByTestId('whatif-button-discard').click();
    await page.getByTestId('whatif-discard-confirm').click();
    await expect(page.getByTestId('whatif-banner')).toHaveCount(0);
    await expect(field(page, 'alpha-move')).toHaveValue('1/4/27');
    expect(sent).toEqual([]);

    await choose(page, 'alpha-move', '1/11/27');
    await expect(page.getByTestId('whatif-banner')).toBeVisible();
    await page.getByTestId('shell-user-menu').click();
    await page.getByTestId('shell-button-signout').click();
    await expect(page.getByTestId('nav-rail')).toHaveCount(0);
    expect(await page.evaluate("window.sessionStorage.getItem('pp.whatif')")).toBeNull();
  });

  test('OWN-D144-AC-06 [e2e] a start changed by someone else meanwhile: Apply saves nothing, the row says it and offers both starts, and the effect is worked out again; another change to the project alone is no conflict', async ({ page, request, entrySite, bearer }) => {
    const patch = async (key: string, body: Record<string, unknown>) => write(request, entrySite, bearer, 'patch', `/projects/${key}`, body, (await read<Doc>(request, entrySite, bearer, `/projects/${key}`)).version);
    await open(page, entrySite);
    const sent = writesOf(page);
    await choose(page, 'alpha-move', '1/11/27');
    await choose(page, 'beta-move', '2/1/27');
    await settled(page);
    await patch('alpha-move', { startDate: '2027-01-19' });
    await patch('beta-move', { startDate: '2027-04-05' });
    await page.getByTestId('whatif-button-apply').click();
    await expect(page.getByTestId('whatif-apply-error')).toContainText('Nothing was saved.');
    await expect(page.getByTestId('whatif-conflict-alpha-move')).toContainText('It is now 1/19/27.');
    await expect(page.getByTestId('whatif-conflict-beta-move')).toContainText('It is now 4/5/27.');
    expect(await starts(request, entrySite, bearer)).toMatchObject({ 'alpha-move': '2027-01-19', 'beta-move': '2027-04-05' }); // nothing half-saved
    await expect(page.getByTestId('whatif-button-apply')).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByTestId('whatif-why')).toContainText('Decide first');
    await page.getByTestId('whatif-use-alpha-move').click();
    await expect(field(page, 'alpha-move')).toHaveValue('1/19/27');
    await page.getByTestId('whatif-keep-beta-move').click();
    await expect(field(page, 'beta-move')).toHaveValue('2/1/27');
    await expect(page.getByTestId('whatif-conflict-beta-move')).toHaveCount(0);
    await settled(page);

    await patch('beta-move', { summary: 'Another field.' }); // a new version, the same start
    await page.getByTestId('whatif-button-apply').click();
    await expect(page.getByTestId('whatif-apply-error')).toContainText('check the result, then apply again');
    await expect(page.getByTestId('whatif-conflict-beta-move')).toHaveCount(0);
    await settled(page);
    await page.getByTestId('whatif-button-apply').click();
    await expect(page.getByTestId('toast-whatif')).toContainText('Start date of 1 project changed.');
    expect(sent.map((one) => one.path)).toEqual(['/changes', '/changes', '/changes']);
    expect(await starts(request, entrySite, bearer)).toMatchObject({ 'alpha-move': '2027-01-19', 'beta-move': '2027-02-01' });
    await patch('alpha-move', { startDate: '2027-01-04' });
    await patch('beta-move', { startDate: '2027-05-03' });
  });

  test('OWN-D144-AC-07 [e2e] while the effect is worked out the last one stays and Apply is off; a preview that fails says so and is asked again on request, one refused for too many requests is asked again by itself (OWN-D161); text that is no date is refused in the words of the Start editor', async ({ page, entrySite }) => {
    await open(page, entrySite);
    await choose(page, 'alpha-move', '1/11/27');
    await settled(page);
    const first = await page.getByTestId('whatif-newend-alpha-move').textContent();
    let go: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { go = resolve; });
    await page.route('**/api/v1/changes/preview*', async (route) => { await held; await route.continue(); });
    await choose(page, 'alpha-move', '2/1/27');
    await expect(page.getByTestId('whatif-calculating')).toHaveText('Calculating…');
    await expect(page.getByTestId('whatif-newend-alpha-move')).toHaveText(first ?? '');
    await expect(page.getByTestId('whatif-button-apply')).toHaveAttribute('aria-disabled', 'true');
    go();
    await settled(page);
    await expect(page.getByTestId('whatif-newend-alpha-move')).not.toHaveText(first ?? '');
    await page.unroute('**/api/v1/changes/preview*');

    await page.route('**/api/v1/changes/preview*', (route) => route.abort());
    await choose(page, 'alpha-move', '2/8/27');
    await expect(page.getByTestId('whatif-failed')).toContainText('could not be worked out');
    await expect(page.getByTestId('whatif-newend-alpha-move')).toHaveText('—'); // never an End date of another start
    await expect(page.getByTestId('whatif-button-apply')).toHaveAttribute('aria-disabled', 'true');
    await page.unroute('**/api/v1/changes/preview*');
    await page.getByTestId('whatif-button-retry').click();
    await settled(page);

    await page.route('**/api/v1/changes/preview*', (route) => route.fulfill({ ...problem(429, 'rate_limited'), headers: { 'retry-after': '1' } }));
    await choose(page, 'alpha-move', '2/16/27');
    await expect(page.getByTestId('whatif-limited')).toHaveText('Too many requests in the last minute. This is asked again by itself, within a minute. Nothing can be applied until it is answered.');
    await expect(page.getByTestId('whatif-button-apply')).toHaveAttribute('aria-disabled', 'true');
    await page.unroute('**/api/v1/changes/preview*');
    await settled(page); // OWN-D161: by itself, without a press

    // OWN-D163: work that ends later under an End date that stays is one more line of the result (the server's rule is proved in apps/api; here its answer is given)
    await page.route('**/api/v1/changes/preview*', async (route) => {
      const answer = await route.fetch();
      const body = (await answer.json()) as { data: { impact: { workEndChanges: object[]; waitingChanges: object[] } } };
      body.data.impact.waitingChanges = ['One', 'Two', 'Three', 'Four'].map((name) => ({ dependencyId: `dep_${name}`, projectId: `prj_${name}`, projectKey: name, projectName: `Waits ${name}`, waitsOn: 'Alpha Move', dateBefore: '2027-02-12', dateAfter: '2027-02-19', needBy: null }));
      body.data.impact.workEndChanges = [{ projectId: 'prj_synthetic', projectKey: 'other-work', before: '2027-02-12', after: '2027-02-19', endDate: '2027-02-24', workingDaysLeft: 3 }];
      await route.fulfill({ response: answer, json: body });
    });
    await choose(page, 'alpha-move', '2/17/27');
    await settled(page);
    await expect(page.getByTestId('whatif-effects')).toContainText('other-work: the work ends 2/12/27 → 2/19/27, with 3 working days left before the End date moves.');
    const waiting = page.getByTestId('whatif-dependents');
    await expect(waiting).toContainText('"Waits Three" waits on Alpha Move, 2/12/27 → 2/19/27.');
    await expect(waiting).not.toContainText('Waits Four');
    await waiting.getByRole('button', { name: 'Show 1 more' }).click();
    await expect(waiting).toContainText('"Waits Four" waits on Alpha Move');
    await page.unroute('**/api/v1/changes/preview*');

    await choose(page, 'alpha-move', 'soon');
    await expect(page.getByTestId('whatif-error-alpha-move')).toContainText('Not a date');
    await expect(page.getByTestId('whatif-button-apply')).toHaveAttribute('aria-disabled', 'true');
    await field(page, 'alpha-move').press('Escape');
    await expect(field(page, 'alpha-move')).toHaveValue('2/17/27');
    await choose(page, 'alpha-move', '');
    await expect(page.getByTestId('whatif-error-alpha-move')).toContainText('use Reset');
    await page.getByTestId('whatif-reset-alpha-move').click();
    await expect(field(page, 'alpha-move')).toHaveValue('1/4/27');
    await expect(page.getByTestId('whatif-banner')).toHaveCount(0);
  });

  test('OWN-D144-AC-08 [e2e] keyboard only: change a start, take the working day offered for a holiday, apply, and undo with the shortcut', async ({ page, request, entrySite, bearer }) => {
    await open(page, entrySite);
    await field(page, 'alpha-move').focus();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('1/18/27'); // a holiday
    await expect(page.getByTestId('whatif-warning-alpha-move')).toContainText('Holiday');
    await page.keyboard.press('Alt+ArrowDown');
    await expect(field(page, 'alpha-move')).toHaveValue('1/15/27');
    await settled(page);
    for (let step = 0; step < 40; step += 1) {
      await page.keyboard.press('Shift+Tab');
      if (await page.evaluate("document.activeElement?.getAttribute('data-testid')") === 'whatif-button-apply') break;
    }
    await expect(page.getByTestId('whatif-button-apply')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('toast-whatif')).toBeVisible();
    await expect(page.getByTestId('whatif-banner')).toHaveCount(0);
    expect(await starts(request, entrySite, bearer)).toMatchObject({ 'alpha-move': '2027-01-15' });
    await page.keyboard.press('ControlOrMeta+z');
    await expect(page.getByTestId('toast-undone')).toBeVisible();
    expect(await starts(request, entrySite, bearer)).toMatchObject({ 'alpha-move': '2027-01-04' });
  });

  test('OWN-D144-AC-09 [e2e] the filter hides rows and never a change: a hidden one is counted and applied with the others; filtered-empty, error with Retry and empty states', async ({ page, request, entrySite, bearer }) => {
    await open(page, entrySite);
    await choose(page, 'gamma-waits', '1/11/27');
    await settled(page);
    await page.getByTestId('filter-button-group').click();
    await page.getByRole('checkbox', { name: 'Platform' }).click();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('whatif-row-gamma-waits')).toHaveCount(0);
    await expect(page.getByTestId('whatif-row-alpha-move')).toBeVisible();
    await expect(page.getByTestId('whatif-banner-count')).toContainText('1 what-if change not saved. 1 is hidden by the filter.');
    await expect(page.getByTestId('whatif-effects')).toContainText('1 project moves.');
    await page.getByTestId('whatif-button-apply').click();
    await expect(page.getByTestId('toast-whatif')).toBeVisible();
    expect(await starts(request, entrySite, bearer)).toMatchObject({ 'gamma-waits': '2027-01-11' });
    await page.getByTestId('toast-button-undo').click();
    await expect(page.getByTestId('toast-undone')).toBeVisible();
    await page.getByTestId('filter-input-q').fill('nothing is called this');
    await expect(page.getByTestId('state-filtered-empty-whatif')).toBeVisible();
    await page.getByTestId('filter-button-clear').click();
    await expect(page.getByTestId('whatif-row-gamma-waits')).toBeVisible();

    await choose(page, 'gamma-waits', '1/11/27');
    await expect(page.getByTestId('whatif-banner')).toBeVisible();
    await page.route('**/api/v1/plan/projects*', (route) => route.fulfill(problem(500, 'internal')));
    await page.reload();
    await expect(page.getByTestId('state-error-whatif')).toBeVisible();
    await page.unroute('**/api/v1/plan/projects*');
    await page.getByTestId('state-error-whatif').getByRole('button').first().click();
    await expect(page.getByTestId('whatif-ready')).toBeAttached();
    await expect(field(page, 'gamma-waits')).toHaveValue('1/11/27');
    await page.route('**/api/v1/plan/projects*', async (route) => { const response = await route.fetch(); await route.fulfill({ response, json: { ...(await response.json()) as object, data: [] } }); });
    await page.reload();
    await expect(page.getByTestId('state-empty-whatif')).toBeVisible();
    await expect(page.getByTestId('whatif-banner-count')).toContainText('1 project you changed here is no longer in the plan and left out.');
  });

  test('OWN-D172-AC-06 [e2e] the answer to Apply all is lost and the page reads the plan again: Apply stays on, asks for no other preview and sends the same key, hash and operations; one change set, its toast has Undo', async ({ page, request, entrySite, bearer }) => {
    const version = async (key: string) => (await read<Doc>(request, entrySite, bearer, `/projects/${key}`)).version;
    const before = await version('beta-move');
    await open(page, entrySite);
    await choose(page, 'alpha-move', '1/11/27');
    await choose(page, 'beta-move', '5/10/27');
    await settled(page);
    let asked = 0;
    page.on('request', (one) => { if (new URL(one.url()).pathname === '/api/v1/changes/preview') asked += 1; });
    const tries: { key: string | undefined; body: string | null; status: number }[] = [];
    await page.route((url) => url.pathname === '/api/v1/changes', async (route) => {
      if (route.request().method() !== 'POST') { await route.fallback(); return; }
      const answer = await route.fetch();
      tries.push({ key: route.request().headers()['idempotency-key'], body: route.request().postData(), status: answer.status() });
      if (tries.length === 1) await route.abort('connectionreset'); else await route.fulfill({ response: answer });
    });
    const apply = page.getByTestId('whatif-button-apply');
    await apply.click();
    await expect(page.getByTestId('whatif-apply-error')).toContainText('it is not known whether this was saved');
    await expect(page.getByTestId('whatif-banner-count')).toHaveText('It is not known whether 2 what-if changes were saved.');
    await page.evaluate("document.dispatchEvent(new Event('visibilitychange'))"); // as on a return to the tab: the page looks for changes and reads itself again
    await expect(page.getByTestId('whatif-now-beta-move')).toHaveText('5/10/27');
    await expect(page.getByTestId('whatif-banner-count')).toHaveText('It is not known whether 2 what-if changes were saved. The plan has these starts now. Apply all again sends the same change, and it is saved only once.');
    await expect(page.getByTestId('whatif-difference-beta-move')).toHaveText('No change'); // it is in the plan by now
    await expect(page.getByTestId('whatif-effects')).toHaveCount(0);
    await expectNoSeriousViolations(page, 'What if after a lost answer');
    await expect(apply).not.toHaveAttribute('aria-disabled', 'true');
    await apply.click();
    await expect(page.getByTestId('toast-whatif')).toContainText('Start date of 2 projects changed.');
    await expect(page.getByTestId('whatif-banner')).toHaveCount(0);
    expect(tries).toHaveLength(2);
    expect(tries[0]?.status).toBeLessThan(300);
    expect(tries[0]?.key).toMatch(/^web-/);
    expect(tries[0]?.body).toContain('previewHash');
    expect(tries[1]).toEqual(tries[0]);
    expect(asked).toBe(0);
    expect(await version('beta-move')).toBe(before + 1);
    await page.getByTestId('toast-button-undo').click();
    await expect(page.getByTestId('toast-undone')).toBeVisible();
    expect(await starts(request, entrySite, bearer)).toMatchObject({ 'alpha-move': '2027-01-04', 'beta-move': '2027-05-03' });
  });

  test('OWN-D172-AC-06 [e2e] a change that never reached the server: a second try that is refused saves nothing and asks for a new preview; another start after a lost answer is a new question; Discard says that it takes back nothing that was saved', async ({ page, request, entrySite, bearer }) => {
    const unreachable = () => page.route((url) => url.pathname === '/api/v1/changes', (route) => (route.request().method() === 'POST' ? route.abort('connectionrefused') : route.fallback()));
    const apply = page.getByTestId('whatif-button-apply');
    const unknown = page.getByTestId('whatif-banner-count').getByText('It is not known whether');
    await open(page, entrySite);
    await choose(page, 'alpha-move', '1/11/27');
    await settled(page);
    await unreachable();
    await apply.click();
    await expect(unknown).toBeVisible();
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    const now = await read<Doc>(request, entrySite, bearer, '/projects/alpha-move');
    await write(request, entrySite, bearer, 'patch', '/projects/alpha-move', { summary: 'Changed elsewhere.' }, now.version);
    const again = page.waitForRequest('**/api/v1/changes/preview*');
    await apply.click();
    await again;
    await expect(page.getByTestId('whatif-apply-error')).toContainText('Nothing was saved.');
    await expect(page.getByTestId('whatif-banner-count')).toHaveText('1 what-if change not saved.');
    expect((await starts(request, entrySite, bearer))['alpha-move']).toBe('2027-01-04');
    await settled(page);

    await unreachable();
    await apply.click();
    await expect(unknown).toBeVisible();
    const other = page.waitForRequest('**/api/v1/changes/preview*');
    await choose(page, 'alpha-move', '1/12/27');
    await other;
    await expect(page.getByTestId('whatif-banner-count')).toHaveText('1 what-if change not saved.');
    await settled(page);
    await apply.click();
    await expect(unknown).toBeVisible();
    await page.getByTestId('whatif-button-discard').click();
    await expect(page.getByTestId('dialog-whatif-discard')).toContainText('It is not known whether the last Apply all was saved. Discard does not take back what was saved.');
    await page.getByTestId('whatif-discard-confirm').click();
    await expect(page.getByTestId('whatif-banner')).toHaveCount(0);
  });

  test('OWN-D173-AC-04, OWN-D173-AC-05 [e2e] after a lost answer to Apply all, another dialog opened and cancelled does not make it a new change; when a project it moves has left the plan, nothing is said of the starts in the plan', async ({ page, request, entrySite, bearer }) => {
    const add = (key: string) => write<Doc>(request, entrySite, bearer, 'post', '/projects', { key, title: key, startDate: '2027-01-04', sizeDays: 5, lifecycle: 'active' });
    await add('lost-one');
    await add('lost-two');
    const apply = page.getByTestId('whatif-button-apply');
    const banner = page.getByTestId('whatif-banner-count');
    const keys: (string | undefined)[] = [];
    const loseFirst = () => page.route((url) => url.pathname === '/api/v1/changes', async (route) => {
      if (route.request().method() !== 'POST') { await route.fallback(); return; }
      const answer = await route.fetch();
      keys.push(route.request().headers()['idempotency-key']);
      if (keys.length === 1) await route.abort('connectionreset'); else await route.fulfill({ response: answer });
    });
    await open(page, entrySite);
    await choose(page, 'lost-one', '1/11/27');
    await settled(page);
    await loseFirst();
    await apply.click();
    await expect(banner).toContainText('It is not known whether');
    await page.getByTestId('shell-button-add').click();
    await page.getByTestId('shell-add-kind-project').click();
    await page.getByTestId('project-newform-cancel').click();
    await apply.click();
    await expect(page.getByTestId('toast-whatif')).toContainText('Start date of 1 project changed.');
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
    await page.unrouteAll({ behavior: 'ignoreErrors' });

    keys.length = 0;
    await open(page, entrySite);
    await choose(page, 'lost-one', '1/19/27');
    await choose(page, 'lost-two', '1/19/27');
    await settled(page);
    await loseFirst();
    await apply.click();
    await expect(banner).toContainText('It is not known whether');
    const close = async (key: string) => write(request, entrySite, bearer, 'post', `/projects/${key}/cancel`, { date: '2026-12-04', outcome: 'Not needed.' }, (await read<Doc>(request, entrySite, bearer, `/projects/${key}`)).version);
    await close('lost-two');
    await page.evaluate("document.dispatchEvent(new Event('visibilitychange'))");
    await expect(banner).toHaveText('It is not known whether 2 what-if changes were saved. 1 project you changed here is no longer in the plan.');
    await page.getByTestId('whatif-button-discard').click();
    await page.getByTestId('whatif-discard-confirm').click();
    await close('lost-one');
  });

  test('OWN-D172-AC-02 [e2e] a start after the only person has left takes the schedule away while a milestone holds the day: the table and the summary both say that there is no End date any more, and the summary says it once', async ({ page, request, entrySite, bearer }) => {
    const add = <T = Doc>(path: string, body: Record<string, unknown>) => write<T>(request, entrySite, bearer, 'post', path, body);
    const leaver = await add('/people', { name: 'Lee Leaver', kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }, { from: '2027-03-01', percent: 0 }] });
    await add('/projects', { key: 'eta-held', title: 'Eta Held', startDate: '2027-01-04', sizeDays: 5, lifecycle: 'active' });
    await add('/projects/eta-held/assignments', { personId: leaver.id, allocationPercent: 100 });
    await add('/projects/eta-held/milestones', { name: 'Reviewed', date: '2027-05-03', status: 'done' }); // done, so it does not move with the start
    await open(page, entrySite);
    const seen = previews(page);
    await choose(page, 'eta-held', '4/5/27');
    await settled(page);
    expect(seen.at(-1)?.impact.finishChanges.find((change) => change.projectKey === 'eta-held')).toMatchObject({ before: '2027-05-03', after: '2027-05-03', hadSchedule: true, hasSchedule: false });
    await expect(page.getByTestId('whatif-newend-eta-held')).toHaveText('No schedule');
    await expect(page.getByTestId('whatif-difference-eta-held')).toHaveText('No End date any more');
    await expect(page.getByTestId('whatif-effects')).toContainText('1 End date changes: 1 without an End date any more.');
    await expect(page.getByTestId('whatif-effects')).not.toContainText('No End date changes.');
    await expect(page.getByTestId('whatif-effects')).not.toContainText('no longer has an end');
    await page.getByTestId('whatif-button-discard').click();
    await page.getByTestId('whatif-discard-confirm').click();
    await write(request, entrySite, bearer, 'post', '/projects/eta-held/cancel', { date: '2026-12-04', outcome: 'Not needed.' }, (await read<Doc>(request, entrySite, bearer, '/projects/eta-held')).version);
  });

  test('OWN-D144-AC-10 [e2e] a viewer and a contributor have no entry, and the address reads nothing of the plan for them; axe, and no sideways scroll of the page, at 1440, 900 and 390 px with changes on screen', async ({ page, entrySite, browser }) => {
    for (const [width, height] of [[1440, 900], [900, 800], [390, 800]] as const) {
      await page.setViewportSize({ width, height });
      await open(page, entrySite);
      await choose(page, 'beta-move', '1/4/27');
      await settled(page);
      await expect(page.getByTestId('whatif-load-table')).toBeVisible();
      await expectNoSeriousViolations(page, `What if at ${width}px`);
      expect(await page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth'), `${width}`).toBeLessThanOrEqual(0);
    }
    await page.getByTestId('nav-button-more').click();
    await expect(page.getByRole('group', { name: 'More pages' }).getByRole('link')).toHaveText(['What if', 'Quarters', 'Team', 'Settings']);

    for (const role of ['viewer', 'contributor']) {
      const context = await browser.newContext(); // a tab that is not signed in
      const other = await context.newPage();
      await asRole(other, role);
      const asked = apiRequests(other);
      await visit(other, entrySite, '/what-if', 'whatif-section-closed');
      await expect(other.getByTestId('whatif-section-closed')).toContainText('Only the owner and a planner');
      await expect(other.getByTestId('nav-link-roadmap')).toBeVisible();
      await expect(other.getByTestId('nav-link-what-if')).toHaveCount(0);
      expect(asked.filter((one) => /changes\/preview|plan\/projects|plan\/load/.test(one))).toEqual([]);
      await context.close();
    }
  });
});

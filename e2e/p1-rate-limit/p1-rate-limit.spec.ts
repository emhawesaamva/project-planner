// P1 (OWN-D68): nothing the planner typed is lost when the server answers 429 "Too many requests". The plan is built through the API on a database
// of its own; the page does every write under test. The 429 is faked with `page.route` (the refused request never reaches the server, as with the
// real limit, which is counted before the body is read). Today of the site is Friday 2026-12-04. Synthetic names only.
import type { Page, Route } from '@playwright/test';
import { entryTest, expect, read, write, visit, writesOf, apiRequests, expectNoSeriousViolations, discardEdit } from '../support/entry.ts';

const test = entryTest('rl');
test.describe.configure({ mode: 'default' }); // one after the other, each on its own project

let KEY = ''; // each test has a project of its own
let count = 0;
interface Project { id: string; version: number; title: string; startDate: string | null; health: string }
interface Task { id: string; name: string; status: string; effortDays: number | null }
interface Assignment { id: string; personId: string; allocationPercent: number | null; role: string | null }
type Read = [Parameters<typeof read>[0], Parameters<typeof read>[1], string];
const projectOf = (...[request, site, bearer]: Read) => read<Project>(request, site, bearer, `/projects/${KEY}`);
const tasksOf = (...[request, site, bearer]: Read) => read<Task[]>(request, site, bearer, `/projects/${KEY}/tasks`);
const assignmentsOf = (...[request, site, bearer]: Read) => read<Assignment[]>(request, site, bearer, `/projects/${KEY}/assignments`);
const start = (page: Page, suffix = '') => page.getByTestId(`project-edit-startdate${suffix}`);

/** A project of ten days with one person (Avery) and the tasks named; Devon is there to be added. */
async function plan(request: Read[0], site: Read[1], bearer: string, tasks: string[] = []): Promise<void> {
  count += 1;
  KEY = `entry-limit-${count}`;
  const people = await read<{ id: string; name: string }[]>(request, site, bearer, '/people');
  const ids = new Map(people.map((person) => [person.name, person.id] as const));
  for (const name of ['Avery Able', 'Devon Dale']) if (!ids.has(name)) ids.set(name, (await write(request, site, bearer, 'post', '/people', { name, kind: 'team', capacity: [{ from: '2026-12-01', percent: 100 }] })).id);
  await write(request, site, bearer, 'post', '/projects', { key: KEY, title: `Entry Limit ${count}`, startDate: '2026-12-07', sizeDays: 10, lifecycle: 'active' });
  await write(request, site, bearer, 'post', `/projects/${KEY}/assignments`, { personId: ids.get('Avery Able') ?? '', allocationPercent: 100 });
  for (const name of tasks) await write(request, site, bearer, 'post', `/projects/${KEY}/tasks`, { name });
}

const refuse = (route: Route, seconds: number) => route.fulfill({
  status: 429,
  headers: { 'content-type': 'application/problem+json', 'retry-after': String(seconds) },
  body: JSON.stringify({ type: 'urn:pp:problem:rate_limited', title: 'Too many requests', status: 429, code: 'rate_limited', detail: 'Too many requests.', instance: '/', requestId: 'req_synthetic', retryAfterSeconds: seconds }),
});

/** Answers 429 to the first `times` requests that match, then lets them through. Returns how many were refused so far. */
async function limit(page: Page, match: (method: string, path: string) => boolean, times: number, seconds: number): Promise<() => number> {
  let refused = 0;
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    if (refused < times && match(request.method(), new URL(request.url()).pathname.replace('/api/v1', ''))) { refused += 1; await refuse(route, seconds); return; }
    await route.fallback();
  });
  return () => refused;
}
const isWrite = (method: string, path: string) => method !== 'GET' && path !== '/changes/preview';

test.describe('Too many requests (P1, OWN-D68)', () => {
  test('P1 [e2e] a task: a 429 on the save keeps the dialog and every value, says when it tries again, and the save then succeeds once', async ({ page, request, entrySite, bearer }) => {
    await plan(request, entrySite, bearer);
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    const refused = await limit(page, isWrite, 2, 2);
    await page.getByTestId('project-task-add').click();
    const field = (name: string) => page.getByTestId(`project-taskform-${name}`);
    await field('name').fill('Build');
    await field('days').fill('3');
    await field('description').fill('For the help desk.');
    await field('save').click();
    await expect(field('retrying')).toContainText(/Too many requests\. Trying again in [12] s\./);
    await expect(field('name')).toHaveValue('Build');
    await expect(field('days')).toHaveValue('3');
    await expect(field('description')).toHaveValue('For the help desk.');
    await expect(page.getByTestId('toast-rate-limited')).toHaveCount(0); // the form says it: a toast under the dialog could not be used
    await expectNoSeriousViolations(page, 'the task dialog while it waits');
    await expect(page.getByTestId('dialog-task-form')).toBeHidden();
    await expect(page.getByTestId('toast-task')).toContainText('Task "Build" added.');
    expect(refused()).toBe(2);
    expect(sent).toHaveLength(3); // two refused, one accepted
    expect((await tasksOf(request, entrySite, bearer)).map((task) => [task.name, task.effortDays])).toEqual([['Build', 3]]);
  });

  test('P1 [e2e] a person: a 429 on the save keeps the person, the allocation and the role, and the save then succeeds', async ({ page, request, entrySite, bearer }) => {
    await plan(request, entrySite, bearer);
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await limit(page, isWrite, 1, 2);
    await page.getByTestId('project-assignment-add').click();
    const field = (name: string) => page.getByTestId(`project-assignmentform-${name}`);
    await field('personId').selectOption({ label: 'Devon Dale' });
    await field('allocation').fill('20%');
    await field('role').fill('Tester');
    await field('save').click();
    await expect(field('retrying')).toBeVisible();
    await expect(field('personId').locator('option:checked')).toHaveText('Devon Dale');
    await expect(field('allocation')).toHaveValue('20%');
    await expect(field('role')).toHaveValue('Tester');
    await expect(page.getByTestId('dialog-assignment-form')).toBeHidden();
    expect((await assignmentsOf(request, entrySite, bearer)).filter((row) => row.role === 'Tester').map((row) => row.allocationPercent)).toEqual([20]);
  });

  test('P1 [e2e] the start date: a 429 on the save keeps the field open with the typed date, and the save then succeeds', async ({ page, request, entrySite, bearer }) => {
    await plan(request, entrySite, bearer);
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await limit(page, isWrite, 1, 2);
    await start(page).click();
    await start(page, '-input').fill('12/14/26');
    await page.keyboard.press('Enter');
    await expect(start(page, '-retrying')).toContainText('Too many requests. Trying again in');
    await expect(start(page, '-input')).toHaveValue('12/14/26');
    await expect(start(page)).toContainText('12/14/26');
    await expect(start(page)).toBeFocused();
    expect((await projectOf(request, entrySite, bearer)).startDate).toBe('2026-12-14');
  });

  test('P1 [e2e] the next field opened and saved while the start date waits: neither edit is lost and no conflict with the planner\'s own save', async ({ page, request, entrySite, bearer }) => {
    await plan(request, entrySite, bearer);
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await limit(page, (method, path) => isWrite(method, path), 1, 3);
    await start(page).click();
    await start(page, '-input').fill('12/21/26');
    await page.keyboard.press('Enter');
    await page.getByTestId('project-edit-title-display').click(); // straight on to the next field
    await expect(start(page, '-retrying')).toBeVisible();
    await expect(start(page, '-input')).toHaveValue('12/21/26');
    await expect(page.getByTestId('project-edit-title-input')).toBeFocused(); // the waiting field does not take the keyboard
    await page.getByTestId('project-edit-title-input').fill('Entry Limit Renamed');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('project-header-title')).toHaveText('Entry Limit Renamed');
    await expect(start(page)).toContainText('12/21/26');
    await expect(page.getByTestId('project-edit-title-conflict')).toHaveCount(0);
    expect(await projectOf(request, entrySite, bearer)).toMatchObject({ title: 'Entry Limit Renamed', startDate: '2026-12-21' });
  });

  test('P1 [e2e] the project changes while the start date waits (the Plan brief saved here, another change made elsewhere): no conflict, every value is stored', async ({ page, request, entrySite, bearer }) => {
    await plan(request, entrySite, bearer);
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await limit(page, isWrite, 1, 3);
    await start(page).click();
    await start(page, '-input').fill('12/21/26');
    await page.keyboard.press('Enter');
    await expect(start(page, '-retrying')).toBeVisible();
    await page.getByTestId('project-edit-brief-display').click();
    await page.getByTestId('project-edit-brief-input').fill('What it is.');
    await page.getByTestId('project-edit-brief-input').press('Control+Enter'); // the same record: it waits its turn
    await expect(page.getByTestId('project-brief-text')).toContainText('What it is.');
    await expect(start(page)).toContainText('12/21/26');
    await expect(start(page, '-conflict')).toHaveCount(0);
    await expect(page.getByTestId('project-edit-brief-conflict')).toHaveCount(0);
    expect(await projectOf(request, entrySite, bearer)).toMatchObject({ startDate: '2026-12-21', brief: 'What it is.' });
    // a change made elsewhere during the wait, once this page has read it (here: with the save of a task)
    await limit(page, (method) => method === 'PATCH', 1, 4);
    await start(page).click();
    await start(page, '-input').fill('12/28/26');
    await page.keyboard.press('Enter');
    await expect(start(page, '-retrying')).toBeVisible();
    await write(request, entrySite, bearer, 'patch', `/projects/${KEY}`, { health: 'at-risk' }, (await projectOf(request, entrySite, bearer)).version);
    await page.getByTestId('project-task-add').click();
    await page.getByTestId('project-taskform-name').fill('Build');
    await page.getByTestId('project-taskform-save').click();
    await expect(page.getByTestId('project-header-health')).toContainText('At risk');
    await expect(start(page)).toContainText('12/28/26');
    await expect(start(page, '-conflict')).toHaveCount(0);
    expect(await projectOf(request, entrySite, bearer)).toMatchObject({ startDate: '2026-12-28', health: 'at-risk' });
  });

  test('P1 [e2e] a longer limit than the page waits for: the form stays open with the message and Save works later; typing during a wait stops it and keeps the newer text', async ({ page, request, entrySite, bearer }) => {
    await plan(request, entrySite, bearer);
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    await limit(page, isWrite, 1, 600);
    await page.getByTestId('project-task-add').click();
    const field = (name: string) => page.getByTestId(`project-taskform-${name}`);
    await field('name').fill('Test');
    await field('save').click();
    await expect(field('error')).toHaveText('Too many requests. Nothing was saved; your input is kept. Wait a moment, then try again.');
    await expect(field('name')).toHaveValue('Test');
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await limit(page, isWrite, 1, 30);
    await field('save').click();
    await expect(field('retrying')).toBeVisible();
    await field('name').fill('Test the build');
    await expect(field('retrying')).toHaveCount(0);
    await expect(field('error')).toContainText('your input is kept');
    await field('save').click();
    await expect(page.getByTestId('dialog-task-form')).toBeHidden();
    expect(sent.map((w) => (w.body as { name: string }).name)).toEqual(['Test', 'Test', 'Test the build']);
    expect((await tasksOf(request, entrySite, bearer)).map((task) => task.name)).toEqual(['Test the build']);
  });

  test('P1 [e2e] Cancel during the wait drops the save: nothing is written afterwards', async ({ page, request, entrySite, bearer }) => {
    await plan(request, entrySite, bearer);
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    await limit(page, isWrite, 1, 2);
    await page.getByTestId('project-task-add').click();
    await page.getByTestId('project-taskform-name').fill('Not wanted');
    await page.getByTestId('project-taskform-save').click();
    await expect(page.getByTestId('project-taskform-retrying')).toBeVisible();
    await page.getByTestId('project-taskform-cancel').click();
    await discardEdit(page); // OWN-D71
    await expect(page.getByTestId('dialog-task-form')).toBeHidden();
    await page.getByTestId('project-task-add').click();
    await page.getByTestId('project-taskform-name').fill('Wanted');
    await limit(page, isWrite, 1, 3); // this save waits longer than the one that was dropped
    await page.getByTestId('project-taskform-save').click();
    await expect(page.getByTestId('dialog-task-form')).toBeHidden();
    expect(sent.map((w) => (w.body as { name: string }).name)).toEqual(['Not wanted', 'Wanted', 'Wanted']);
    expect((await tasksOf(request, entrySite, bearer)).map((task) => task.name)).not.toContain('Not wanted');
  });

  test('P1 [e2e] two statuses chosen quickly: the second waits its turn behind a 429 and both are saved', async ({ page, request, entrySite, bearer }) => {
    await plan(request, entrySite, bearer, ['Build', 'Test']);
    const [build, other] = await tasksOf(request, entrySite, bearer);
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await limit(page, isWrite, 1, 2);
    for (const task of [build, other]) {
      await page.getByTestId(`project-task-status-${task?.id ?? ''}`).click();
      await page.getByTestId(`project-task-status-${task?.id ?? ''}-option-in-progress`).click();
    }
    await expect(page.getByTestId('project-tasks-status-error')).toContainText('Too many requests. Trying again in');
    await expect(page.getByTestId(`project-task-status-${build?.id ?? ''}`)).toContainText('In progress');
    await expect(page.getByTestId(`project-task-status-${other?.id ?? ''}`)).toContainText('In progress');
    await expect(page.getByTestId('project-tasks-status-error')).toHaveCount(0);
    expect((await tasksOf(request, entrySite, bearer)).map((task) => task.status)).toEqual(['in-progress', 'in-progress']);
  });

  test('P1 [e2e] a 429 on the re-read after an accepted save: the dialog closes, the start date field shows the new date and not the old one, and the page catches up', async ({ page, request, entrySite, bearer }) => {
    await plan(request, entrySite, bearer);
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    let on = true;
    let refused = 0;
    await page.route('**/api/v1/projects/**', async (route) => { if (on && route.request().method() === 'GET') { refused += 1; await refuse(route, 1); } else await route.fallback(); });
    await page.getByTestId('project-task-add').click();
    await page.getByTestId('project-taskform-name').fill('Hand over');
    await page.getByTestId('project-taskform-save').click();
    await expect(page.getByTestId('dialog-task-form')).toBeHidden({ timeout: 2_000 }); // it does not hold the planner until the page has caught up
    await expect(page.getByTestId('toast-task')).toHaveText(/Task "Hand over" added\..*It is saved\. The page shows the change when it can be read again\./); // or it would be entered again
    await expect(page.getByTestId('toast-rate-limited')).toBeVisible();
    await start(page).click();
    await start(page, '-input').fill('1/4/27');
    await page.keyboard.press('Enter');
    await expect(start(page, '-saving')).toContainText('1/4/27');
    const before = refused;
    await expect.poll(() => refused).toBeGreaterThan(before + 1); // the read is asked for again by itself and refused again
    await expect(start(page, '-saving')).toContainText('1/4/27'); // never the old date
    on = false;
    await expect(start(page)).toContainText('1/4/27');
    await expect(page.getByTestId('project-section-tasks')).toContainText('Hand over');
  });

  test('P1 [e2e] Retry now, answered 429 again: an open field stays open with its text and the page is not replaced by an error', async ({ page, request, entrySite, bearer }) => {
    test.setTimeout(90_000);
    await plan(request, entrySite, bearer);
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const refused = await limit(page, (method) => method === 'GET', 60, 1);
    await page.getByTestId('project-task-add').click();
    await page.getByTestId('project-taskform-name').fill('Close');
    await page.getByTestId('project-taskform-save').click(); // accepted; its re-read meets the limit
    await expect(page.getByTestId('dialog-task-form')).toBeHidden();
    await start(page).click();
    await start(page, '-input').fill('1/11/27');
    const retry = page.getByTestId('toast-button-retry');
    await expect(retry).toBeEnabled();
    const seen = apiRequests(page);
    const before = refused();
    await retry.click();
    await expect.poll(refused).toBeGreaterThan(before + 8); // the reads of the page are refused again, more than once
    expect(seen).not.toContain('GET /api/v1/auth/session');
    await expect(start(page, '-input')).toHaveValue('1/11/27');
    await expect(page.getByTestId('project-page')).toBeVisible();
  });

  test('P1 [e2e] what one saved field costs: the write, and only the reads a change of this project can alter', async ({ page, request, entrySite, bearer }) => {
    await plan(request, entrySite, bearer);
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await page.waitForLoadState('networkidle');
    const seen = apiRequests(page);
    await page.getByTestId('project-task-add').click();
    await page.getByTestId('project-taskform-name').fill('Review');
    await page.getByTestId('project-taskform-save').click();
    await expect(page.getByTestId('dialog-task-form')).toBeHidden();
    const cost = seen.filter((line) => !line.endsWith('/changes/feed') && !line.endsWith('/changes/preview')).map((line) => line.replace(/(prj|proj)_[A-Za-z0-9]+/, 'ID').replace('/api/v1', ''));
    test.info().annotations.push({ type: 'requests', description: seen.join(', ') });
    expect(cost.sort()).toEqual(['GET /plan/dependency-tracker', `GET /plan/projects/${KEY}`, `GET /plan/sizing/${KEY}`, `GET /projects/${KEY}`, 'POST /projects/ID/tasks']);
  });
});

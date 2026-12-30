// R3-FLUENT (OWN-D138, OWN-D140): the rules of the three dialogs that the P9 criteria (e2e/p09-fluent) do not cover: the Roadmap, closing a project, the
// preview that must be there before a shift, refusals, the keyboard, the roles and axe. The plan is built through the API; the page does every write under
// test. Today of the site is Friday 2026-12-04. Synthetic names only.
import type { APIRequestContext, Page } from '@playwright/test';
import { MongoClient } from 'mongodb';
import { MONGO_URI } from '../support/api-process.ts';
import { asRole, discardEdit, entryTest, expect, expectNoSeriousViolations, read, visit, write, writesOf } from '../support/entry.ts';
import type { Site } from '../support/entry.ts';

const test = entryTest('fl');
test.describe.configure({ mode: 'serial' });

const PAGE = '/projects/fluent-main';
interface Doc { id: string; version: number; name: string; date: string | null; status: string; startDate: string; lifecycle: string; resolvedOn: string | null }
let build: Doc; // calculated: no date, one task of 3 days
let agreed: Doc; // dated, nothing waits on it

const post = <T = Doc>(request: APIRequestContext, site: Site, bearer: string, path: string, body: Record<string, unknown>) => write<T>(request, site, bearer, 'post', path, body);
const undo = async (page: Page): Promise<void> => {
  await page.getByTestId('toast-button-undo').last().click();
  await expect(page.getByTestId('toast-undone').last()).toBeVisible();
};

test.beforeAll(async ({ playwright, entrySite, bearer }) => {
  const request = await playwright.request.newContext();
  const add = <T = Doc>(path: string, body: Record<string, unknown>) => post<T>(request, entrySite, bearer, path, body);
  const person = await add('/people', { name: 'Flo Fluent', kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }] });
  const main = await add('/projects', { key: 'fluent-main', title: 'Fluent Main', startDate: '2026-12-07', lifecycle: 'active' });
  await add('/projects', { key: 'fluent-other', title: 'Fluent Other', startDate: '2026-12-07', lifecycle: 'active' });
  await add(`${PAGE}/assignments`, { personId: person.id, allocationPercent: 100 });
  agreed = await add(`${PAGE}/milestones`, { name: 'Agreed', date: '2026-12-23' });
  build = await add(`${PAGE}/milestones`, { name: 'Built' });
  await add(`${PAGE}/tasks`, { name: 'Build it', milestoneId: build.id, effortDays: 3 });
  await add(`${PAGE}/waits`, { name: 'Year end', startDate: '2026-12-28', days: 2 });
  await add('/projects/fluent-other/dependencies', { type: 'project', title: 'The build is there', target: { projectId: main.id, milestoneId: build.id } });
  await request.dispose();
});

test.describe('Mark done with follow-ups', () => {
  test('OWN-D140 [e2e] Roadmap, by keyboard: the dependency of another project that names the milestone is listed with its project; the calculated date stays the one shown although the task is done with it; the focus returns to the mark; one Undo', async ({ page, request, entrySite, bearer }) => {
    const get = <T = Doc>(path: string) => read<T>(request, entrySite, bearer, path);
    await visit(page, entrySite, '/roadmap?open=fluent-main', 'roadmap-ready');
    const sent = writesOf(page);
    const mark = page.getByTestId(`roadmap-milestone-${build.id}`);
    await expect(mark).toHaveAttribute('data-date', '2026-12-09');
    await mark.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowUp'); // the last item
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Mark milestone done' });
    await expect(dialog).toContainText('Built is marked done. Its date is set to 12/9/26, the calculated one.');
    const dependency = dialog.getByRole('checkbox', { name: 'The build is there (Fluent Other)' });
    await expect(dependency).toBeChecked();
    await expect(dependency).toBeFocused();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Space'); // the task
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('button', { name: 'Mark done' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(mark).toHaveAttribute('data-state', 'done');
    await expect(mark).toHaveAttribute('data-date', '2026-12-09');
    await expect(mark).toBeFocused();
    await expect(page.getByTestId('toast-milestone-done')).toContainText('Milestone "Built" marked done. Its date is set to 12/9/26. 1 dependency resolved, 1 task marked done.');
    expect(sent.map((one) => one.path)).toEqual(['/changes']);
    expect((await get<Doc[]>('/projects/fluent-other/dependencies'))[0]).toMatchObject({ status: 'resolved', resolvedOn: '2026-12-04' });
    await undo(page);
    await expect(mark).not.toHaveAttribute('data-state', 'done');
    expect(await get(`/milestones/${build.id}`)).toMatchObject({ status: 'upcoming', date: null });
    expect((await get<Doc[]>('/projects/fluent-other/dependencies'))[0]).toMatchObject({ status: 'open', resolvedOn: null });
  });

  test('OWN-D140 [e2e] with nothing waiting it is one click as before; when the follow-ups cannot be read nothing is saved and it is said; Cancel writes nothing and gives the focus back', async ({ page, entrySite }) => {
    await visit(page, entrySite, PAGE, 'project-ready');
    const sent = writesOf(page);
    const choose = async (id: string, name: string) => { await page.getByTestId(`project-milestone-status-${id}`).click(); await page.getByRole('menuitemradio', { name }).click(); };
    await choose(agreed.id, 'Done');
    await expect(page.getByTestId('toast-saved')).toContainText('Milestone "Agreed" marked done.');
    expect(sent.map((one) => one.path)).toEqual([`/milestones/${agreed.id}/status`]);
    await expect(page.getByTestId('dialog-followups')).toHaveCount(0);
    await undo(page);
    sent.length = 0;

    await page.route('**/api/v1/tasks?*', (route) => route.abort());
    await choose(build.id, 'Done');
    await expect(page.getByTestId('project-milestones-status-error')).toContainText("Can't reach the server. Nothing was saved");
    await page.unroute('**/api/v1/tasks?*');

    await choose(build.id, 'Done');
    await expect(page.getByTestId('dialog-followups')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('dialog-followups')).toHaveCount(0);
    await expect(page.getByTestId(`project-milestone-status-${build.id}`)).toBeFocused();
    await choose(build.id, 'Done');
    await page.getByRole('checkbox', { name: 'Build it' }).check();
    await page.keyboard.press('Escape');
    await discardEdit(page); // a changed list asks first (OWN-D71)
    expect(sent).toEqual([]);
  });

  test('OWN-D140 [e2e] completing a project lists what waits on it, ticked, and its open tasks: one change set and one Undo; deferring or cancelling it lists them with nothing ticked and says that it will not deliver (OWN-D142)', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, PAGE, 'project-ready');
    const sent = writesOf(page);
    const open = async (status: string) => { await page.getByTestId('project-header-lifecycle-pill').click(); await page.getByTestId(`project-status-choose-${status}`).click(); await expect(page.getByTestId('project-statusform')).toBeVisible(); };
    const dependency = page.getByRole('checkbox', { name: 'The build is there (Fluent Other)' });
    const task = page.getByRole('checkbox', { name: 'Build it' });
    await open('cancelled');
    await expect(dependency).not.toBeChecked();
    await expect(task).not.toBeChecked();
    await page.getByTestId('project-statusform-cancel').click(); // nothing was changed: it does not ask
    await expect(page.getByTestId('project-statusform')).toHaveCount(0);
    await open('deferred');
    await expect(dependency).not.toBeChecked();
    await expect(task).not.toBeChecked();
    await expect(page.getByTestId('project-statusform')).toContainText('It will not deliver what they wait for. Tick only what is settled all the same.');
    await expect(page.getByTestId('project-statusform-effect')).toContainText('End date:');
    await expect(page.getByTestId('project-statusform-effect')).toContainText('1 open dependency of another project waits on this project');
    await dependency.check();
    await expect(page.getByTestId('project-statusform-effect')).not.toContainText('waits on this project'); // the dry run counts what is ticked
    await page.getByTestId('project-statusform-cancel').click();
    await discardEdit(page);

    await open('complete');
    await page.getByTestId('project-statusform-date').fill('12/18/26'); // it starts on 12/7/26
    await expect(dependency).toBeChecked();
    await expect(task).not.toBeChecked();
    await expect(page.getByTestId('project-statusform-effect')).toContainText('1 task not done');
    await task.check();
    await expect(page.getByTestId('project-statusform-effect')).not.toContainText('task not done');
    await page.getByTestId('project-statusform-save').click();
    await expect(page.getByTestId('toast-project-status')).toContainText('Fluent Main is now Complete. 1 dependency resolved, 1 task marked done.');
    expect(sent.map((one) => one.path)).toEqual(['/changes']);
    const now = async () => [(await read<Doc>(request, entrySite, bearer, PAGE)).lifecycle, (await read<Doc[]>(request, entrySite, bearer, `${PAGE}/tasks`))[0]?.status, (await read<Doc[]>(request, entrySite, bearer, '/projects/fluent-other/dependencies'))[0]?.status];
    expect(await now()).toEqual(['complete', 'done', 'resolved']);
    await expect(page.getByTestId('project-button-shift')).toHaveCount(0); // a closed project has no Shift
    await expect(page.getByTestId('project-button-duplicate')).toBeVisible();
    await undo(page);
    expect(await now()).toEqual(['active', 'not-started', 'open']);
  });
});

test.describe('Shift dates', () => {
  test('OWN-D140 [e2e] one project, by keyboard, over Christmas and New Year; Move dates is off until the server has answered, also with Enter; an answer that failed can be asked again; the milestone before the day is not carried', async ({ page, request, entrySite, bearer }) => {
    const get = <T = Doc>(path: string) => read<T>(request, entrySite, bearer, path);
    await visit(page, entrySite, PAGE, 'project-ready');
    const sent = writesOf(page);
    const opener = page.getByTestId('project-button-shift');
    await opener.focus();
    await page.keyboard.press('Enter');
    const from = page.getByTestId('project-shiftform-from');
    const save = page.getByTestId('project-shiftform-save');
    await expect(from).toBeFocused();
    await expect(from).toHaveValue('12/4/26');
    await save.click();
    await expect(page.getByTestId('project-shiftform-error-days')).toHaveText('Enter a whole number of working days from 1 to 1305.');

    await page.route('**/api/v1/changes/preview', (route) => route.abort());
    await from.fill('12/23/26');
    await page.getByTestId('project-shiftform-days').fill('2');
    await expect(page.getByTestId('project-shift-moves')).toContainText('Milestone "Agreed"');
    await expect(save).toBeDisabled();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('project-shift-result')).toContainText('Nothing can be moved until it is.');
    await expect(save).toBeDisabled();
    expect(sent).toEqual([]);
    await page.unroute('**/api/v1/changes/preview');
    await page.getByTestId('project-shift-retry').click();
    await expect(page.getByTestId('project-shift-result')).toHaveAttribute('data-state', 'ready');
    await expect(page.getByTestId('project-shift-result')).toContainText(/End date/);
    // Wed 12/23 + 2: Thu 12/24, then Mon 12/28 (Fri 12/25 is a holiday); Mon 12/28 + 2: Wed 12/30
    await expect(page.getByTestId('project-shift-moves').getByRole('listitem')).toHaveText(['Milestone "Agreed": 12/23/26 → Mon 12/28/26', 'Wait "Year end": 12/28/26 → Wed 12/30/26']);
    await page.getByTestId('project-shiftform-days').press('Enter');
    await expect(page.getByTestId('toast-shift')).toContainText('2 dates moved 2 working days later.');
    await expect(opener).toBeFocused();
    expect(sent.map((one) => one.path)).toEqual(['/changes']);
    expect((await get(`/milestones/${agreed.id}`)).date).toBe('2026-12-28');
    expect((await get<Doc[]>(`${PAGE}/waits`))[0]?.startDate).toBe('2026-12-30');
    expect((await get(PAGE)).startDate).toBe('2026-12-07');
    await undo(page);
    expect((await get(`/milestones/${agreed.id}`)).date).toBe('2026-12-23');
  });

  test('OWN-D140 [e2e] a change made meanwhile is not passed over: nothing is moved, the list is read again and the next confirm moves what is there now; a project without dates after the day says so', async ({ page, request, entrySite, bearer }) => {
    const get = <T = Doc>(path: string) => read<T>(request, entrySite, bearer, path);
    await visit(page, entrySite, PAGE, 'project-ready');
    await page.getByTestId('project-button-shift').click();
    await page.getByTestId('project-shiftform-from').fill('12/10/26');
    await page.getByTestId('project-shiftform-days').fill('1');
    await page.getByTestId('project-shiftform-direction').selectOption('earlier');
    await expect(page.getByTestId('project-shift-result')).toHaveAttribute('data-state', 'ready');
    await write(request, entrySite, bearer, 'patch', `/milestones/${agreed.id}`, { date: '2026-12-22' }, (await get(`/milestones/${agreed.id}`)).version);
    await page.getByTestId('project-shiftform-save').click();
    await expect(page.getByTestId('project-shiftform-error')).toContainText('Someone changed this since you opened it.');
    await expect(page.getByTestId('project-shift-moves')).toContainText('12/22/26');
    await expect(page.getByTestId('project-shift-result')).toHaveAttribute('data-state', 'ready');
    await page.getByTestId('project-shiftform-save').click();
    await expect(page.getByTestId('toast-shift')).toContainText('1 working day earlier.');
    expect((await get(`/milestones/${agreed.id}`)).date).toBe('2026-12-21');

    await page.getByTestId('project-button-shift').click();
    await page.getByTestId('project-shiftform-from').fill('1/4/28');
    await page.getByTestId('project-shiftform-days').fill('1');
    await page.getByTestId('project-shiftform-save').click();
    await expect(page.getByTestId('project-shiftform-error-from')).toHaveText('Nothing that can move is dated on or after 1/4/28.');
  });
});

test.describe('Duplicate', () => {
  test('OWN-D140 [e2e] the key follows the title until it is typed; a title or key that is taken is said at its field and nothing can be saved', async ({ page, entrySite }) => {
    await visit(page, entrySite, PAGE, 'project-ready');
    const sent = writesOf(page);
    await page.getByTestId('project-button-duplicate').click();
    const [title, key, save] = ['title', 'key', 'save'].map((name) => page.getByTestId(`project-copyform-${name}`)) as [ReturnType<Page['getByTestId']>, ReturnType<Page['getByTestId']>, ReturnType<Page['getByTestId']>];
    await title.fill('Fluent Second');
    await expect(key).toHaveValue('fluent-second');
    await key.fill('fluent-other');
    await expect(page.getByTestId('project-copyform-error-key')).toContainText('already used');
    await expect(save).toBeDisabled();
    await key.fill('fluent-second');
    await title.fill('Fluent Other');
    await expect(key).toHaveValue('fluent-second');
    await expect(page.getByTestId('project-copyform-error-title')).toBeVisible();
    await expect(save).toBeDisabled();
    await title.fill('Fluent Second');
    await expect(save).toBeEnabled();
    await title.press('Enter');
    await expect(page).toHaveURL(/\/projects\/fluent-second$/);
    // the calculated milestone is calculated in the copy too
    await expect(page.getByTestId('project-milestone-2-calculated')).toBeVisible();
    expect(sent.map((one) => one.path)).toEqual(['/changes']);
  });

  test('OWN-D176-AC-06 [e2e] a project with texts from before the text rule is duplicated: the copy has the words without the characters that nobody sees, the original keeps its own', async ({ page, request, entrySite, bearer }) => {
    const main = await post(request, entrySite, bearer, '/projects', { key: 'fluent-old', title: 'Fluent Old', summary: 'One line', startDate: '2026-12-07', lifecycle: 'active' });
    const task = await post(request, entrySite, bearer, '/projects/fluent-old/tasks', { name: 'Write it', effortDays: 2, description: 'How' });
    const old = { title: '\u202eFluent Old\u202c\u0085', summary: 'One\u0085 line', task: '\u2067Write it\u2069', description: 'How\u009b' };
    const client = await new MongoClient(MONGO_URI, { serverSelectionTimeoutMS: 5_000 }).connect(); // no request can store such a text any more
    try {
      const db = client.db(entrySite.api.dbName);
      await db.collection('projects').updateOne({ _id: main.id as never }, { $set: { title: old.title, summary: old.summary } });
      await db.collection('tasks').updateOne({ _id: task.id as never }, { $set: { name: old.task, description: old.description } });
    } finally { await client.close(); }
    const texts = async (path: string) => {
      const p = await read<{ title: string; summary: string; tasks: { name: string; description: string }[] }>(request, entrySite, bearer, `${path}?expand=tasks`);
      return { title: p.title, summary: p.summary, task: p.tasks[0]?.name, description: p.tasks[0]?.description };
    };
    await visit(page, entrySite, '/projects/fluent-old', 'project-ready');
    await page.getByTestId('project-button-duplicate').click();
    await expect(page.getByTestId('project-copyform-title')).toHaveValue('Fluent Old (copy)');
    // owner 2026-12-30: said before the save
    await expect(page.getByTestId('project-copyform-cut')).toHaveText('Hidden characters that cannot be saved are left out of the title of the project, the summary of the project, the name of task "Write it" and the description of task "Write it". Every character you can see stays.');
    await expect(page.getByTestId('project-copyform-save')).toBeEnabled();
    await page.getByTestId('project-copyform-save').click();
    await expect(page).toHaveURL(/\/projects\/fluent-old-copy$/);
    expect(await texts('/projects/fluent-old-copy')).toEqual({ title: 'Fluent Old (copy)', summary: 'One line', task: 'Write it', description: 'How' });
    expect(await texts('/projects/fluent-old')).toEqual(old);
  });
});

test.describe('Roles and accessibility', () => {
  test('OWN-D140 [e2e] a viewer and a contributor see none of the controls and ask nothing', async ({ page, entrySite }) => {
    for (const role of ['viewer', 'contributor']) {
      await page.unroute('**/api/v1/auth/session');
      await asRole(page, role);
      await visit(page, entrySite, PAGE, 'project-ready');
      const sent = writesOf(page);
      for (const id of ['project-button-shift', 'project-button-duplicate', `project-milestone-status-${build.id}`]) await expect(page.getByTestId(id), `${role} ${id}`).toHaveCount(0);
      await visit(page, entrySite, '/projects?view=table', 'projects-ready');
      await expect(page.getByTestId('projects-select-all')).toHaveCount(0);
      await expect(page.getByTestId('projects-bulkbar-shift')).toHaveCount(0);
      await visit(page, entrySite, '/roadmap?open=fluent-main', 'roadmap-ready');
      await page.getByTestId(`roadmap-milestone-${build.id}`).focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('menuitem')).toHaveText(['Open']);
      expect(sent).toEqual([]);
    }
  });

  test('OWN-D140 [e2e] axe and no sideways scroll at 1440, 900 and 390 px with each dialog open', async ({ page, entrySite }) => {
    for (const [width, height] of [[1440, 900], [900, 800], [390, 800]] as const) {
      await page.setViewportSize({ width, height });
      await visit(page, entrySite, PAGE, 'project-ready');
      const check = async (what: string) => {
        await expectNoSeriousViolations(page, `${what} at ${width} px`);
        expect(await page.evaluate('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), `${what} at ${width} px`).toBe(true);
        expect(await page.locator('dialog[open]').evaluate((el) => el.scrollWidth <= el.clientWidth), `${what} inside, at ${width} px`).toBe(true);
      };
      await page.getByTestId('project-button-shift').click();
      await page.getByTestId('project-shiftform-days').fill('5');
      await expect(page.getByTestId('project-shift-result')).toHaveAttribute('data-state', 'ready');
      await check('Shift dates');
      await page.getByTestId('project-shiftform-cancel').click();
      await discardEdit(page);
      await page.getByTestId('project-button-duplicate').click();
      await expect(page.getByTestId('project-copyform-result')).not.toBeEmpty();
      await check('Duplicate');
      await page.getByTestId('project-copyform-cancel').click();
      await page.getByTestId(`project-milestone-status-${build.id}`).click();
      await page.getByRole('menuitemradio', { name: 'Done' }).click();
      await expect(page.getByTestId('dialog-followups')).toBeVisible();
      await check('Mark milestone done');
      await page.getByTestId('project-followups-cancel').click();
    }
  });

  test('OWN-D140 [e2e] Projects table: a selection of two is shifted as one change set and one Undo, a closed one is named as left alone, and the selection is cleared', async ({ page, request, entrySite, bearer }) => {
    await write(request, entrySite, bearer, 'patch', '/projects/fluent-second', { lifecycle: 'cancelled', closure: { date: '2026-12-04' } }, (await read<Doc>(request, entrySite, bearer, '/projects/fluent-second')).version);
    await visit(page, entrySite, '/projects?view=table&closed=1', 'projects-ready');
    const sent = writesOf(page);
    for (const key of ['fluent-main', 'fluent-other', 'fluent-second']) await page.getByTestId(`projects-select-${key}`).check();
    await page.getByTestId('projects-bulkbar-shift').click();
    await expect(page.getByTestId('project-shift-closed')).toHaveText('Closed, so not moved: Fluent Second.');
    await page.getByTestId('project-shiftform-days').fill('1');
    await expect(page.getByTestId('project-shift-result')).toHaveAttribute('data-state', 'ready');
    await page.getByTestId('project-shiftform-save').click();
    await expect(page.getByTestId('toast-shift')).toBeVisible();
    await expect(page.getByTestId('projects-bulkbar')).toHaveCount(0);
    expect(sent.map((one) => one.path)).toEqual(['/changes']);
    const starts = async () => [(await read<Doc>(request, entrySite, bearer, PAGE)).startDate, (await read<Doc>(request, entrySite, bearer, `/projects/fluent-other`)).startDate, (await read<Doc>(request, entrySite, bearer, '/projects/fluent-second')).startDate];
    expect(await starts()).toEqual(['2026-12-08', '2026-12-08', '2026-12-07']);
    await undo(page);
    expect(await starts()).toEqual(['2026-12-07', '2026-12-07', '2026-12-07']);
  });

  test('OWN-D140 [e2e] a dependency of a deleted project is not listed and stops nothing: the milestone it named is marked done with its task alone', async ({ page, request, entrySite, bearer }) => {
    const gone = await read<Doc>(request, entrySite, bearer, '/projects/fluent-other');
    const answer = await request.delete(`${entrySite.api.baseUrl}/api/v1/projects/${gone.id}?reason=Synthetic%20clean-up`, { headers: { authorization: `Bearer ${bearer}`, 'if-match': `"${gone.version}"` } });
    expect(answer.status()).toBe(200);
    await visit(page, entrySite, PAGE, 'project-ready');
    await page.getByTestId(`project-milestone-status-${build.id}`).click();
    await page.getByRole('menuitemradio', { name: 'Done' }).click();
    await expect(page.getByTestId('dialog-followups').getByRole('checkbox')).toHaveCount(1);
    await page.getByRole('checkbox', { name: 'Build it' }).check();
    await page.getByTestId('project-followups-save').click();
    await expect(page.getByTestId('toast-milestone-done')).toContainText('1 task marked done.');
  });
});

test.describe('What the preview says of an End date (OWN-D174)', () => {
  test('OWN-D174-AC-02 [e2e] Shift dates: a project whose only person has left by the new start loses its End date, and that is said once', async ({ page, request, entrySite, bearer }) => {
    const person = await post(request, entrySite, bearer, '/people', { name: 'Gil Gone', kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }, { from: '2027-02-01', percent: 0 }] });
    await post(request, entrySite, bearer, '/projects', { key: 'fluent-gone', title: 'Fluent Gone', startDate: '2027-01-04', sizeDays: 5, lifecycle: 'active' });
    await post(request, entrySite, bearer, '/projects/fluent-gone/assignments', { personId: person.id, allocationPercent: 100 });
    // done, so it stays where it is and holds the day on both sides
    await post(request, entrySite, bearer, '/projects/fluent-gone/milestones', { name: 'Signed', date: '2027-03-01', status: 'done' });
    await visit(page, entrySite, '/projects/fluent-gone', 'project-ready');
    await page.getByTestId('project-button-shift').click();
    await page.getByTestId('project-shiftform-days').fill('30');
    const result = page.getByTestId('project-shift-result');
    await expect(result).toHaveAttribute('data-state', 'ready');
    await expect(result.getByRole('listitem')).toHaveText(['Fluent Gone would have no End date any more (3/1/27 now).']);
  });

  test('OWN-D174-AC-07 [e2e] Shift dates: a project whose work ends beyond the planning horizon from its new start on is told that, and not "none"', async ({ page, request, entrySite, bearer }) => {
    const person = await post(request, entrySite, bearer, '/people', { name: 'Ida Less', kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }, { from: '2027-02-01', percent: 1 }] });
    await post(request, entrySite, bearer, '/projects', { key: 'fluent-less', title: 'Fluent Less', startDate: '2027-01-04', sizeDays: 15, lifecycle: 'active' });
    await post(request, entrySite, bearer, '/projects/fluent-less/assignments', { personId: person.id, allocationPercent: 100 });
    await visit(page, entrySite, '/projects/fluent-less', 'project-ready');
    await page.getByTestId('project-button-shift').click();
    await page.getByTestId('project-shiftform-days').fill('30');
    const result = page.getByTestId('project-shift-result');
    await expect(result).toHaveAttribute('data-state', 'ready');
    await expect(result.getByRole('listitem')).toHaveText(['End date of Fluent Less: 1/25/27 → beyond the planning horizon: at this rate its work does not end within five years.']);
  });

  test('OWN-D174-AC-04 [e2e] Duplicate: the copy has all the work ahead, so at this rate it ends beyond the planning horizon, and the dialog says that', async ({ page, request, entrySite, bearer }) => {
    const person = await post(request, entrySite, bearer, '/people', { name: 'Hal Horizon', kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }] });
    await post(request, entrySite, bearer, '/projects', { key: 'fluent-long', title: 'Fluent Long', startDate: '2026-12-07', sizeDays: 100, remainingDays: 1, lifecycle: 'active' });
    await post(request, entrySite, bearer, '/projects/fluent-long/assignments', { personId: person.id, allocationPercent: 5 });
    await visit(page, entrySite, '/projects/fluent-long', 'project-ready');
    await page.getByTestId('project-button-duplicate').click();
    const result = page.getByTestId('project-copyform-result');
    await expect(result).toContainText("The copy's End date is beyond the planning horizon: at this rate its work does not end within five years.");
    await expect(result).not.toContainText('no End date yet');
    await page.getByTestId('project-copyform-save').click();
    await expect(page).toHaveURL(/\/projects\/fluent-long-copy$/);
    const sizing = await read<{ schedule: { state: string; finish: string | null } }>(request, entrySite, bearer, '/plan/sizing/fluent-long-copy');
    expect(sizing.schedule).toMatchObject({ state: 'beyond-horizon', finish: null });
  });
});

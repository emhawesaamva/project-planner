// OWN-D171: the server saves and its answer is lost. Every form that adds one record says that it is not known whether it was saved, and Add again gives the
// answer that was lost: one record, one toast with Undo. The plan is built through the API; the page does every write under test. Today of the site is Friday
// 2026-12-04. Synthetic names only.
import type { Page } from '@playwright/test';
import { entryTest, expect, expectNoSeriousViolations, read, visit, write } from '../support/entry.ts';

const test = entryTest('lr');

interface Doc { id: string; version: number; name?: string; title?: string; sizeDays?: number | null; date?: string | null; plannedDate?: string | null }
interface Try { key: string | undefined; ifMatch: string | undefined; body: string | null; status: number }
const KEY = 'lost-main';
const PAGE = `/projects/${KEY}`;
const UNKNOWN = "Can't reach the server, so it is not known whether this was saved. Your input is kept. Check the connection, then try again without changing anything: it is saved only once.";

/** The first POST (or `method`) to `path` is saved by the server and its answer never arrives. Keeps what every try carried and what the server answered. */
async function loseFirst(page: Page, path: string, method = 'POST'): Promise<Try[]> {
  const tries: Try[] = [];
  await page.route((url) => url.pathname === `/api/v1${path}`, async (route) => {
    if (route.request().method() !== method) { await route.fallback(); return; }
    const answer = await route.fetch();
    tries.push({ key: route.request().headers()['idempotency-key'], ifMatch: route.request().headers()['if-match'], body: route.request().postData(), status: answer.status() });
    if (tries.length === 1) await route.abort('connectionreset');
    else await route.fulfill({ response: answer });
  });
  return tries;
}
/** The same request twice, both accepted. */
function expectSame(tries: Try[]): void {
  expect(tries).toHaveLength(2);
  expect(tries[0]?.status).toBeLessThan(300);
  expect(tries[0]?.key).toMatch(/^web-[0-9a-f]{32}$/);
  expect(tries[1]).toEqual(tries[0]);
}
/** The page looks for changes at once, as on a return to the tab, and reads itself again. */
const lookForChanges = async (page: Page): Promise<void> => { await page.evaluate("document.dispatchEvent(new Event('visibilitychange'))"); };

test.beforeAll(async ({ playwright, entrySite, bearer }) => {
  const request = await playwright.request.newContext();
  const have = await request.get(`${entrySite.api.baseUrl}/api/v1${PAGE}`, { headers: { authorization: `Bearer ${bearer}` } });
  if (have.status() !== 200) {
    const add = (path: string, body: Record<string, unknown>) => write<Doc>(request, entrySite, bearer, 'post', path, body);
    const person = await add('/people', { name: 'Lou Loser', kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }] });
    await add('/people', { name: 'Kim Keeper', kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }] });
    for (const [key, title] of [[KEY, 'Lost Main'], ['lost-finish', 'Lost Finish'], ['lost-pin', 'Lost Pin']] as const) {
      await add('/projects', { key, title, startDate: '2027-02-01', lifecycle: 'active', ...(key === 'lost-pin' ? {} : { sizeDays: 10 }) });
      await add(`/projects/${key}/assignments`, { personId: person.id, allocationPercent: 50 });
    }
    await add(`${PAGE}/milestones`, { name: 'First', date: '2027-02-10' });
    const pinned = await add('/projects/lost-pin/milestones', { name: 'Built' });
    await add('/projects/lost-pin/tasks', { name: 'Build', effortDays: 5, milestoneId: pinned.id });
  }
  await request.dispose();
});

test('OWN-D171-AC-01 [e2e] the project page: a task, a deadline, a wait, a person and a dependency whose answer was lost are each there once after Add again, with the same key and body, and the toast has Undo', async ({ page, request, entrySite, bearer }) => {
  const forms: { add: string; form: string; list: string; toast: string; fill: Record<string, string>; choose?: Record<string, string> }[] = [
    { add: 'project-task-add', form: 'project-taskform', list: 'tasks', toast: 'toast-task', fill: { name: 'Lost task', days: '2' } },
    { add: 'project-deadline-add', form: 'project-milestoneform', list: 'milestones', toast: 'toast-milestone', fill: { name: 'Lost deadline', date: '3/31/27' }, choose: { deadlineType: 'hard' } },
    { add: 'project-wait-add', form: 'project-waitform', list: 'waits', toast: 'toast-wait', fill: { name: 'Lost wait', start: '2/8/27', days: '2' } },
    { add: 'project-assignment-add', form: 'project-assignmentform', list: 'assignments', toast: 'toast-assignment', fill: { allocation: '20' }, choose: { personId: 'Kim Keeper' } },
    { add: 'project-dependency-add', form: 'project-dependencyform', list: 'dependencies', toast: 'toast-dependency', fill: { title: 'Lost dependency' } },
  ];
  await visit(page, entrySite, PAGE, 'project-ready');
  for (const { add, form, list, toast, fill, choose = {} } of forms) {
    const rows = () => read<Doc[]>(request, entrySite, bearer, list === 'milestones' ? `${PAGE}/${list}?kind=milestone,deadline` : `${PAGE}/${list}`);
    const before = (await rows()).length;
    const tries = await loseFirst(page, `/projects/${(await read<Doc>(request, entrySite, bearer, PAGE)).id}/${list}`);
    await page.getByTestId(add).click();
    for (const [name, value] of Object.entries(choose)) {
      const select = page.getByTestId(`${form}-${name}`);
      await select.selectOption(name === 'personId' ? { label: value } : value);
    }
    for (const [name, value] of Object.entries(fill)) await page.getByTestId(`${form}-${name}`).fill(value);
    await page.getByTestId(`${form}-save`).click();
    await expect(page.getByTestId(`${form}-error`), form).toHaveText(UNKNOWN);
    expect(await rows(), form).toHaveLength(before + 1); // the server has it
    // the page reads itself again meanwhile: what is sent stays the same
    const reread = page.waitForResponse((response) => response.request().method() === 'GET' && response.url().includes(`/api/v1/projects/${KEY}`));
    await lookForChanges(page);
    await reread;
    await page.getByTestId(`${form}-save`).click();
    await expect(page.getByTestId(toast), form).toBeVisible();
    if (list === 'assignments') await expect(page.getByTestId(toast)).toContainText('Kim Keeper added to the project.');
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    expectSame(tries);
    expect(await rows(), form).toHaveLength(before + 1);
    await page.getByTestId(toast).getByRole('button', { name: /^Undo/ }).click();
    await expect.poll(async () => (await rows()).length, form).toBe(before);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await visit(page, entrySite, PAGE, 'project-ready');
  }
});

test('OWN-D171-AC-02 [e2e] refused, corrected and sent again: a new key; lost, changed and saved, then the first one added later: a record of its own', async ({ page, request, entrySite, bearer }) => {
  const tasks = async () => (await read<Doc[]>(request, entrySite, bearer, `${PAGE}/tasks`)).map((task) => task.name);
  const { id } = await read<Doc>(request, entrySite, bearer, PAGE);
  const keys: (string | undefined)[] = [];
  let first = true;
  await visit(page, entrySite, PAGE, 'project-ready');
  await page.route(`**/api/v1/projects/${id}/tasks`, async (route) => {
    if (route.request().method() !== 'POST') { await route.fallback(); return; }
    keys.push(route.request().headers()['idempotency-key']);
    if (!first) { await route.continue(); return; }
    first = false;
    await route.fulfill({ status: 422, contentType: 'application/problem+json', body: JSON.stringify({ type: 'about:blank', title: 'Refused', status: 422, code: 'validation', detail: 'Refused.', errors: [{ source: 'body', path: '/name', code: 'value.too_long', message: 'Too long.' }] }) });
  });
  const name = page.getByTestId('project-taskform-name');
  const save = page.getByTestId('project-taskform-save');
  await page.getByTestId('project-task-add').click();
  await name.fill('Refused');
  await save.click();
  await expect(page.getByTestId('project-taskform-error-name')).toBeVisible();
  await name.fill('Corrected');
  await save.click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  expect(new Set(keys).size).toBe(2);
  await page.unrouteAll({ behavior: 'ignoreErrors' });

  const tries = await loseFirst(page, `/projects/${id}/tasks`);
  await page.getByTestId('project-task-add').click();
  await name.fill('Twin');
  await save.click();
  await expect(page.getByTestId('project-taskform-error')).toHaveText(UNKNOWN);
  await name.fill('Other');
  await save.click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await page.getByTestId('project-task-add').click();
  await name.fill('Twin'); // meant this time
  await save.click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  expect(new Set(tries.map((one) => one.key)).size).toBe(3);
  expect(await tasks()).toEqual(['Corrected', 'Twin', 'Other', 'Twin']);
});

test('OWN-D171-AC-03 [e2e] quick add: a milestone whose answer was lost is counted by the page before Add is pressed again, and is still added once, at its number', async ({ page, request, entrySite, bearer }) => {
  const { id } = await read<Doc>(request, entrySite, bearer, PAGE);
  const names = async () => (await read<Doc[]>(request, entrySite, bearer, `${PAGE}/milestones`)).map((one) => one.name);
  await visit(page, entrySite, PAGE, 'project-ready');
  const tries = await loseFirst(page, `/projects/${id}/milestones`);
  await page.getByTestId('shell-button-add').click();
  await page.getByTestId('shell-add-kind-milestone').click();
  await page.getByTestId('shell-add-continue').click();
  await page.getByTestId('project-milestoneform-name').fill('Lost gate');
  await expect(page.getByTestId('project-milestoneform-number')).toHaveValue('2');
  await page.getByTestId('project-milestoneform-save').click();
  await expect(page.getByTestId('project-milestoneform-error')).toHaveText(UNKNOWN);
  await lookForChanges(page);
  await expect(page.getByTestId('project-milestone-2-name')).toHaveText('Lost gate'); // the page behind the form has it
  await expect(page.getByTestId('project-milestoneform-number')).toHaveValue('2');
  await page.getByTestId('project-milestoneform-save').click();
  await expect(page.getByTestId('toast-milestone')).toContainText('Milestone "Lost gate" added.');
  expectSame(tries);
  expect(await names()).toEqual(['First', 'Lost gate']);
});

test('OWN-D171-AC-01 [e2e] Team and Settings: a person, a goal, a group and a calendar window whose answer was lost are each there once after Add again', async ({ page, request, entrySite, bearer }) => {
  const forms = [
    { at: '/team', ready: 'team-table', add: 'team-button-add', form: 'person-addform', path: '/people', toast: 'toast-person', fill: { name: 'Lost Person' } },
    { at: '/settings/goals', ready: 'settings-ready', add: 'settings-goal-add', form: 'settings-goalform', path: '/goals', toast: 'toast-settings', fill: { name: 'Lost goal' } },
    { at: '/settings/groups', ready: 'settings-ready', add: 'settings-group-add', form: 'settings-groupform', path: '/groups', toast: 'toast-settings', fill: { name: 'Lost group' } },
    { at: '/settings/events', ready: 'settings-ready', add: 'settings-window-add', form: 'settings-windowform', path: '/events', toast: 'toast-settings', fill: { name: 'Lost window', start: '12/21/26', finish: '1/1/27' } },
  ];
  for (const { at, ready, add, form, path, toast, fill } of forms) {
    await visit(page, entrySite, at, ready);
    const before = (await read<Doc[]>(request, entrySite, bearer, path)).length;
    const tries = await loseFirst(page, path);
    await page.getByTestId(add).click();
    for (const [name, value] of Object.entries(fill)) await page.getByTestId(`${form}-${name}`).fill(value);
    await page.getByTestId(`${form}-save`).click();
    await expect(page.getByTestId(`${form}-error`), form).toHaveText(UNKNOWN);
    await page.getByTestId(`${form}-save`).click();
    await expect(page.getByTestId(toast), form).toBeVisible();
    expectSame(tries);
    expect(await read<Doc[]>(request, entrySite, bearer, path), form).toHaveLength(before + 1);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  }
});

test('OWN-D171-AC-04, OWN-D173-AC-01 [e2e] an undo and a redo whose answer was lost do not say that nothing was changed; asked for again they get the answer that was lost: each is done once, and the toast and the keys go on from it', async ({ page, request, entrySite, bearer }) => {
  await visit(page, entrySite, PAGE, 'project-ready');
  await page.getByTestId('project-task-add').click();
  await page.getByTestId('project-taskform-name').fill('Undone once');
  await page.getByTestId('project-taskform-save').click();
  await expect(page.getByTestId('toast-task')).toBeVisible();
  const there = async () => (await read<Doc[]>(request, entrySite, bearer, `${PAGE}/tasks`)).filter((task) => task.name === 'Undone once').length;
  const changes = async () => (await read<Doc[]>(request, entrySite, bearer, '/changes?limit=100')).length;
  const before = await changes();
  for (const { kind, done, count } of [{ kind: 'undo', done: 'undone', count: 0 }, { kind: 'redo', done: 'redone', count: 1 }] as const) {
    const tries: Try[] = [];
    await page.route(`**/api/v1/changes/*/${kind}`, async (route) => {
      const answer = await route.fetch();
      tries.push({ key: route.request().headers()['idempotency-key'], ifMatch: route.request().headers()['if-match'], body: route.request().postData(), status: answer.status() });
      if (tries.length === 1) await route.abort('connectionreset'); else await route.fulfill({ response: answer });
    });
    await page.getByTestId(`toast-button-${kind}`).click();
    const lost = page.getByTestId(`toast-${kind}-blocked`);
    await expect(lost).toContainText(`it is not known whether this was ${done}`);
    await expect(lost).not.toContainText('Nothing was changed');
    expect(await there()).toBe(count); // the server has done it
    await page.getByTestId(`toast-button-${kind}`).click();
    await expect(page.getByTestId(`toast-${done}`)).toContainText('Task "Undone once" added.');
    await expect(lost).toHaveCount(0);
    expectSame(tries);
    expect(await there()).toBe(count);
  }
  expect(await changes()).toBe(before + 2);
  await page.keyboard.press('ControlOrMeta+z'); // the redo, by the change set its lost answer named
  await expect(page.getByTestId('toast-undone')).toBeVisible();
  expect(await there()).toBe(0);
});

test('OWN-D173-AC-09 [e2e] one record changed or deleted, and the answer lost: a dialog, a field edited in place, a status chosen, a delete, a setting, the order of the goals and Restore each send the same again and get the answer that was lost; one change set each, with its Undo, and nobody else is blamed', async ({ page, request, entrySite, bearer }) => {
  const add = (path: string, body: Record<string, unknown>) => write<Doc>(request, entrySite, bearer, 'post', path, body);
  const project = await add('/projects', { key: 'lost-edit', title: 'Lost Edit', startDate: '2027-02-01', lifecycle: 'active' });
  const task = await add('/projects/lost-edit/tasks', { name: 'Edited', effortDays: 2 });
  const quick = await add('/projects/lost-edit/tasks', { name: 'Quick' }); // no days: its status moves no End date
  for (const name of ['Order one', 'Order two']) await add('/goals', { name, outcome: '', color: '#2a6fdb', archived: false });
  const goal = (await read<Doc[]>(request, entrySite, bearer, '/goals')).at(-1) as Doc;
  const gone = await add('/projects', { key: 'lost-gone', title: 'Lost Gone' });
  const removed = await request.delete(`${entrySite.api.baseUrl}/api/v1/projects/lost-gone?reason=Synthetic`, { headers: { authorization: `Bearer ${bearer}`, 'if-match': `"${gone.version}"` } });
  expect(removed.ok()).toBe(true);
  const [taskform, removal, title, name, order] = ['project-taskform', 'project-taskform-delete', 'project-edit-title', 'settings-edit-name', `settings-goal-${goal.id}-order`];
  const press = (id: string) => () => page.getByTestId(id).click();
  const type = (id: string, text: string) => async () => { await page.getByTestId(id).press('Enter'); await page.getByTestId(`${id}-input`).fill(text); }; // the title is opened by its heading or by the keyboard
  const enter = (id: string) => () => page.getByTestId(`${id}-input`).press('Enter');
  const done = (id: string) => async () => { await page.getByTestId(`project-task-status-${id}`).click(); await page.getByTestId(`project-task-status-${id}-option-done`).click(); };
  const [plan, general] = [['/projects/lost-edit', 'project-ready'], ['/settings/general', 'settings-ready']] as const;
  const cases: { what: string; at: readonly [string, string]; method: string; path: string; open?: () => Promise<void>; send: () => Promise<void>; error: string; toast: string; reread?: boolean }[] = [
    { what: 'dialog', at: plan, method: 'PATCH', path: `/tasks/${task.id}`, open: async () => { await press(`project-task-edit-${task.id}`)(); await page.getByTestId(`${taskform}-name`).fill('Edited once'); }, send: press(`${taskform}-save`), error: `${taskform}-error`, toast: 'Task "Edited once" saved.', reread: true },
    { what: 'field', at: plan, method: 'PATCH', path: `/projects/${project.id}`, open: type(title, 'Lost Edit Once'), send: enter(title), error: `${title}-error`, toast: 'Title saved.' },
    { what: 'status', at: plan, method: 'POST', path: `/tasks/${quick.id}/status`, send: done(quick.id), error: 'project-tasks-status-error', toast: 'Quick' },
    { what: 'status that moves the End date', at: plan, method: 'POST', path: `/tasks/${task.id}/status`, open: done(task.id), send: press('project-taskstatus-save'), error: 'project-taskstatus-error', toast: 'Edited once' }, // owner 2026-12-30: the dialog
    { what: 'delete', at: plan, method: 'DELETE', path: `/tasks/${task.id}`, open: press(`project-task-delete-${task.id}`), send: press(`${removal}-confirm`), error: `${removal}-error`, toast: 'Task "Edited once" deleted.', reread: true },
    { what: 'setting', at: general, method: 'PATCH', path: '/settings', open: type(name, 'Lost Installation'), send: enter(name), error: `${name}-error`, toast: 'Lost Installation' },
    { what: 'order', at: ['/settings/goals', 'settings-ready'], method: 'POST', path: '/goals/reorder', open: type(order, '1'), send: enter(order), error: `${order}-error`, toast: 'Order of Order' },
    { what: 'restore', at: ['/settings/trash', 'settings-ready'], method: 'POST', path: `/projects/${gone.id}/restore`, send: press(`settings-trash-${gone.id}-restore`), error: 'settings-error-quick', toast: 'Project "Lost Gone" restored.' },
  ];
  const changes = async () => (await read<Doc[]>(request, entrySite, bearer, '/changes?limit=100')).length;
  for (const { what, at, method, path, open, send, error, toast, reread } of cases) {
    await visit(page, entrySite, ...at);
    const before = await changes();
    const tries = await loseFirst(page, path, method);
    await open?.();
    await send();
    await expect(page.getByTestId(error), what).toContainText(what === 'delete' ? 'then try again: it is deleted only once.' : 'try again without changing anything: it is saved only once.');
    expect(await changes(), what).toBe(before + 1); // the server has it
    if (reread) {
      const again = page.waitForResponse((response) => response.request().method() === 'GET' && response.url().includes('/api/v1/projects/lost-edit'));
      await lookForChanges(page);
      await again;
    }
    await send();
    const said = page.locator('[data-testid^="toast-"]').filter({ hasText: toast }).first();
    await expect(said, what).toBeVisible();
    await expect(page.getByRole('button', { name: /^Undo:/ }).first(), what).toBeVisible();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await expect(page.getByText('Someone changed this')).toHaveCount(0);
    expectSame(tries);
    expect(await changes(), what).toBe(before + 1);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  }
  expect((await read<Doc[]>(request, entrySite, bearer, '/goals')).at(0)?.name).toBe(goal.name);
});

test('OWN-D173-AC-10 [e2e] the page is left while a task is being added and the answer is then lost; the task is deleted; the same task added later is really added', async ({ page, request, entrySite, bearer }) => {
  await write(request, entrySite, bearer, 'post', '/projects', { key: 'lost-left', title: 'Lost Left', startDate: '2027-02-01', lifecycle: 'active' });
  const tasks = () => read<Doc[]>(request, entrySite, bearer, '/projects/lost-left/tasks');
  const project = await read<Doc>(request, entrySite, bearer, '/projects/lost-left');
  const keys: (string | undefined)[] = [];
  let lose = (): void => undefined;
  const told = new Promise<void>((resolve) => { lose = resolve; });
  await page.route(`**/api/v1/projects/${project.id}/tasks`, async (route) => {
    if (route.request().method() !== 'POST') { await route.fallback(); return; }
    keys.push(route.request().headers()['idempotency-key']);
    const answer = await route.fetch();
    if (keys.length > 1) { await route.fulfill({ response: answer }); return; }
    await told;
    await route.abort('connectionreset');
  });
  const add = async () => {
    await page.getByTestId('project-task-add').click();
    await page.getByTestId('project-taskform-name').fill('Same task');
    await page.getByTestId('project-taskform-save').click();
  };
  await visit(page, entrySite, '/projects', 'projects-ready');
  await page.evaluate("history.pushState({}, '', '/projects/lost-left'); dispatchEvent(new PopStateEvent('popstate'))"); // inside the app: the page is not loaded again
  await expect(page.getByTestId('project-ready')).toBeAttached();
  await add();
  await expect.poll(async () => (await tasks()).length).toBe(1);
  await page.goBack();
  await expect(page.getByTestId('projects-ready')).toBeAttached();
  const failed = page.waitForEvent('requestfailed', (one) => one.method() === 'POST' && one.url().endsWith('/tasks'));
  lose();
  await failed;
  const [made] = await tasks();
  const removed = await request.delete(`${entrySite.api.baseUrl}/api/v1/tasks/${made?.id ?? ''}?reason=Synthetic`, { headers: { authorization: `Bearer ${bearer}`, 'if-match': `"${made?.version ?? 0}"` } });
  expect(removed.ok()).toBe(true);
  await page.goForward();
  await expect(page.getByTestId('project-ready')).toBeAttached();
  await add();
  await expect(page.getByTestId('toast-task')).toContainText('Same task');
  expect((await tasks()).map((task) => task.name)).toEqual(['Same task']);
  expect(new Set(keys).size).toBe(2);
});

test('OWN-D173-AC-09 [e2e] a Restore whose answer was lost and that was undone since: Restore again restores the project, and does not give the old answer', async ({ page, request, entrySite, bearer }) => {
  const headers = { authorization: `Bearer ${bearer}` };
  const api = `${entrySite.api.baseUrl}/api/v1`;
  const project = await write<Doc>(request, entrySite, bearer, 'post', '/projects', { key: 'lost-back', title: 'Lost Back' });
  expect((await request.delete(`${api}/projects/lost-back?reason=Synthetic`, { headers: { ...headers, 'if-match': `"${project.version}"` } })).ok()).toBe(true);
  const found = async () => (await request.get(`${api}/projects/lost-back`, { headers })).status();
  await visit(page, entrySite, '/settings/trash', 'settings-ready');
  const button = page.getByTestId(`settings-trash-${project.id}-restore`);
  const tries: Try[] = [];
  let changeSetId = '';
  await page.route(`**/api/v1/projects/${project.id}/restore`, async (route) => {
    const answer = await route.fetch();
    tries.push({ key: route.request().headers()['idempotency-key'], ifMatch: undefined, body: null, status: answer.status() });
    if (tries.length > 1) { await route.fulfill({ response: answer }); return; }
    changeSetId = ((await answer.json()) as { changeSetId: string }).changeSetId;
    await route.abort('connectionreset');
  });
  await button.click();
  await expect(page.getByTestId('settings-error-quick')).toContainText('it is not known whether this was saved');
  expect(await found()).toBe(200);
  await write(request, entrySite, bearer, 'post', `/changes/${changeSetId}/undo`, {});
  expect(await found()).toBe(404);
  const reread = page.waitForResponse((response) => response.url().includes('/api/v1/projects?') && response.url().includes('includeDeleted'));
  await lookForChanges(page);
  await (await reread).finished();
  await page.evaluate('new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn)))'); // the answer is in, the list has still to be drawn from it
  await button.click();
  await expect(page.getByTestId('toast-settings')).toContainText('Project "Lost Back" restored.');
  expect(await found()).toBe(200);
  expect(new Set(tries.map((one) => one.key)).size).toBe(2);
});

test('OWN-D173-AC-07 [e2e] an undo that a rule of the plan refuses says the rule, not that the project was changed after it', async ({ page, request, entrySite, bearer }) => {
  await write(request, entrySite, bearer, 'post', '/projects', { key: 'lost-rule', title: 'Lost Rule', startDate: '2027-02-01', sizeDays: 5, lifecycle: 'active' });
  await visit(page, entrySite, '/projects/lost-rule', 'project-ready');
  for (const name of ['First', 'Second']) {
    await page.getByTestId('project-task-add').click();
    await page.getByTestId('project-taskform-name').fill(name);
    await page.getByTestId('project-taskform-days').fill('2');
    await page.getByTestId('project-taskform-save').click();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
  }
  await page.getByRole('button', { name: /^Undo: Task "First"/ }).click();
  const refused = page.getByTestId('toast-undo-blocked');
  await expect(refused).toContainText('comes from the task days (2 days)');
  await expect(refused).not.toContainText('was changed after');
});

test('OWN-D173-AC-02 [e2e] a bulk edit whose answer was lost: Save again sends the same key and body, also when the page was read again meanwhile; one change set with its Undo. One that never arrived and is overtaken is refused with the name of the project', async ({ page, request, entrySite, bearer }) => {
  const projects = async () => (await read<(Doc & { key: string; health: string })[]>(request, entrySite, bearer, '/projects')).filter((one) => ['lost-pin', 'lost-finish'].includes(one.key));
  const open = async (health: string) => {
    await visit(page, entrySite, '/projects?view=table', 'projects-ready');
    for (const key of ['lost-pin', 'lost-finish']) await page.getByTestId(`projects-select-${key}`).check();
    await page.getByTestId('projects-bulkbar-edit').click();
    await page.getByTestId('projects-bulkform-health').selectOption(health);
    await page.getByTestId('projects-bulkform-reason').fill('Synthetic reason.');
  };
  const save = page.getByTestId('projects-bulkform-save');
  const error = page.getByTestId('projects-bulkform-error');
  const toast = page.getByTestId('toast-projects-bulk');
  const before = await projects();
  await open('at-risk');
  const tries = await loseFirst(page, '/changes');
  await save.click();
  await expect(error).toHaveText(UNKNOWN);
  const reread = page.waitForResponse((response) => response.request().method() === 'GET' && new URL(response.url()).pathname === '/api/v1/plan/projects');
  await lookForChanges(page);
  await reread;
  await save.click();
  await expect(toast).toContainText('2 projects changed.');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  expectSame(tries);
  expect((await projects()).map((one) => [one.health, one.version])).toEqual(before.map((one) => ['at-risk', one.version + 1]));
  await toast.getByRole('button', { name: /^Undo/ }).click();
  await expect.poll(async () => (await projects()).map((one) => one.health)).toEqual(before.map((one) => one.health));
  await page.unrouteAll({ behavior: 'ignoreErrors' });

  await open('off-track');
  await page.route('**/api/v1/changes', (route) => route.abort('connectionrefused'));
  await save.click();
  await expect(error).toHaveText(UNKNOWN);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  const now = await read<Doc>(request, entrySite, bearer, '/projects/lost-pin');
  await write(request, entrySite, bearer, 'patch', '/projects/lost-pin', { summary: 'Changed elsewhere.' }, now.version);
  await save.click();
  await expect(error).toContainText('Someone changed "Lost Pin" since this list was read. Nothing was saved');
  expect((await projects()).map((one) => one.health)).toEqual(before.map((one) => one.health));
  await save.click();
  await expect(toast).toContainText('2 projects changed.');
});

test('OWN-D171-AC-05 [e2e] a pin whose answer was lost: the page leaves it open and shows the pinned date it has read; one that never reached the server is offered again and is pinned', async ({ page, request, entrySite, bearer }) => {
  const built = async () => (await read<Doc[]>(request, entrySite, bearer, '/projects/lost-pin/milestones'))[0]?.date ?? null;
  await visit(page, entrySite, '/projects/lost-pin', 'project-ready');
  const pin = page.getByTestId('project-milestones-move-all');
  const error = page.getByTestId('project-milestones-move-error');
  await page.route('**/api/v1/changes', (route) => route.abort('connectionrefused'));
  await pin.click();
  await expect(error).toHaveText("Can't reach the server, so it is not known whether this was pinned. Check the connection, then try again if the page still offers it: it is pinned only once.");
  expect(await built()).toBeNull();
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  const tries = await loseFirst(page, '/changes');
  await expect(pin).toBeEnabled();
  await pin.click();
  await expect(pin).toHaveCount(0); // the page was read again: it is pinned
  await expect(error).toContainText('it is not known whether this was pinned');
  expect(await built()).not.toBeNull();
  expect(tries).toHaveLength(1);
});

for (const kind of ['scope', 'start'] as const) {
  test(`OWN-D171-AC-06 [e2e] Finish by, ${kind}: after a lost answer Apply stays on, asks for no other preview and sends the same key, hash and operations; one change set, its toast has Undo`, async ({ page, request, entrySite, bearer }) => {
    const project = () => read<Doc & { startDate: string }>(request, entrySite, bearer, '/projects/lost-finish');
    const before = await project();
    await visit(page, entrySite, '/projects/lost-finish', 'project-ready');
    await page.getByRole('button', { name: 'Finish by…' }).click();
    await page.getByTestId('project-finishby-date').fill('2/19/27');
    await page.getByRole('button', { name: 'Work it out' }).click();
    await page.getByTestId(`project-finishby-${kind}-apply`).click();
    const apply = page.getByTestId(`project-finishby-step-${kind}-save`);
    await expect(apply).toBeEnabled();
    let previews = 0;
    page.on('request', (sent) => { if (sent.url().endsWith('/changes/preview')) previews += 1; });
    const tries = await loseFirst(page, '/changes');
    await apply.click();
    await expect(page.getByTestId(`project-finishby-step-${kind}-error`)).toHaveText(UNKNOWN);
    const step = page.getByTestId(`project-finishby-step-${kind}`);
    await expect(step).not.toContainText('Nothing is saved yet.');
    await expect(step).not.toContainText('Nothing can be applied');
    await expectNoSeriousViolations(page, 'the step after a lost answer');
    const saved = await project();
    expect(saved.version).toBe(before.version + 1);
    await expect(apply).toBeEnabled();
    await apply.click();
    const toast = page.getByTestId('toast-finishby');
    await expect(toast).toBeVisible();
    expectSame(tries);
    expect(previews).toBe(0);
    expect(tries[0]?.body).toContain('previewHash');
    expect(await project()).toMatchObject({ version: saved.version });
    await expect(page.getByTestId('project-finishby-end')).toContainText('It already finishes by 2/19/27.');
    await toast.getByRole('button', { name: /^Undo/ }).click();
    await expect(page.getByTestId(`project-finishby-${kind}`)).toBeVisible();
    expect(await project()).toMatchObject({ startDate: before.startDate, sizeDays: before.sizeDays });
  });
}

test('OWN-D171-AC-06 [e2e] Finish by: the page reads itself again after a lost answer and offers no second Apply; a try that never reached the server and is refused later asks for a new preview', async ({ page, request, entrySite, bearer }) => {
  const project = () => read<Doc>(request, entrySite, bearer, '/projects/lost-finish');
  const open = async () => {
    await visit(page, entrySite, '/projects/lost-finish', 'project-ready');
    await page.getByRole('button', { name: 'Finish by…' }).click();
    await page.getByTestId('project-finishby-date').fill('2/19/27');
    await page.getByRole('button', { name: 'Work it out' }).click();
    await page.getByTestId('project-finishby-scope-apply').click();
    await expect(page.getByTestId('project-finishby-step-scope-save')).toBeEnabled();
  };
  const apply = page.getByTestId('project-finishby-step-scope-save');
  const error = page.getByTestId('project-finishby-step-scope-error');
  // never arrived, and the project is changed by someone else meanwhile
  await open();
  await page.route('**/api/v1/changes', (route) => route.abort('connectionrefused'));
  await apply.click();
  await expect(error).toHaveText(UNKNOWN);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  const now = await project();
  await write(request, entrySite, bearer, 'patch', '/projects/lost-finish', { summary: 'Changed elsewhere.' }, now.version);
  const asked = page.waitForRequest('**/api/v1/changes/preview');
  await apply.click();
  await asked;
  await expect(error).not.toContainText('it is not known');
  expect((await project()).sizeDays).toBe(10);
  await expect(page.getByTestId('project-finishby-step-scope')).toContainText('Nothing is saved yet.');
  await expect(apply).toBeEnabled();

  await loseFirst(page, '/changes');
  await apply.click();
  await expect(error).toHaveText(UNKNOWN);
  await lookForChanges(page);
  await expect(page.getByTestId('project-finishby-end')).toContainText('It already finishes by 2/19/27.');
  await expect(apply).toHaveCount(0);
  expect((await project()).sizeDays).toBeLessThan(10);
});

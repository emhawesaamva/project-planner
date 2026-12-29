// R4-PASTE (OWN-D152, OWN-D153, UI-709): "Paste tasks…" on the project page. The plan is built through the API on a site of its own; the page does every
// write under test, and each test that adds tasks takes them away again with Undo, so the tests do not depend on each other's rows. The setup can run
// twice on the same site (a worker that starts again): it makes only what is not there. Today of the site is Friday 2026-12-04. Synthetic names only.
import type { APIRequestContext, Page } from '@playwright/test';
import { asRole, discardEdit, entryTest, expect, expectNoSeriousViolations, problem, read, visit, write, writesOf } from '../support/entry.ts';
import type { Site } from '../support/entry.ts';

const test = entryTest('pa');
test.describe.configure({ mode: 'serial' });

const MAIN = '/projects/paste-main';
const SIZED = '/projects/paste-sized';
interface Doc { id: string; version: number; name: string }
interface TaskDoc extends Doc { effortDays: number | null; status: string; milestoneId: string | null; actualFinish: string | null; externalRefs: { system: string; key: string }[] }
interface ProjectDoc { id: string; version: number; sizeDays: number | null; remainingDays: number | null; finishDate: string | null }
let built: Doc;
let agreed: Doc;

/** The tasks in the project's order, read as the page reads them (every task, not a page of them). */
const tasksOf = async (request: APIRequestContext, site: Site, bearer: string, page = MAIN) => (await read<{ tasks: TaskDoc[] }>(request, site, bearer, `${page}?expand=tasks`)).tasks;
const names = async (request: APIRequestContext, site: Site, bearer: string, page = MAIN) => (await tasksOf(request, site, bearer, page)).map((task) => task.name);
const undo = async (page: Page): Promise<void> => {
  await page.getByTestId('toast-button-undo').last().click();
  await expect(page.getByTestId('toast-undone').last()).toBeVisible();
};
const openPaste = async (page: Page): Promise<void> => {
  await page.getByTestId('project-task-paste').click();
  await expect(page.getByTestId('dialog-paste')).toBeVisible();
};
const paste = (page: Page, text: string) => page.getByTestId('project-paste-text').fill(text);
const result = (page: Page) => page.getByTestId('project-paste-result');
const row = (page: Page, n: number) => page.getByTestId(`project-paste-row-${n}`);
const save = (page: Page) => page.getByTestId('project-pasteform-save');
/** The operations of every dry run the page asks for, newest last. */
function previewsOf(page: Page): { name: string }[][] {
  const asked: { name: string }[][] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname !== '/api/v1/changes/preview') return;
    asked.push((JSON.parse(request.postData() ?? '{}') as { operations: { data: { name: string } }[] }).operations.map((operation) => operation.data));
  });
  return asked;
}

test.beforeAll(async ({ playwright, entrySite, bearer }) => {
  const request = await playwright.request.newContext();
  const headers = { authorization: `Bearer ${bearer}` };
  const add = <T = Doc>(path: string, body: Record<string, unknown>) => write<T>(request, entrySite, bearer, 'post', path, body);
  const have = async (path: string): Promise<boolean> => (await request.get(`${entrySite.api.baseUrl}/api/v1${path}?archived=include`, { headers })).status() === 200;
  if (!(await have(MAIN))) {
    const person = await add('/people', { name: 'Pat Paster', kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }] });
    await add('/projects', { key: 'paste-main', title: 'Paste Main', startDate: '2026-12-07', lifecycle: 'active' });
    await add(`${MAIN}/assignments`, { personId: person.id, allocationPercent: 100 });
    await add(`${MAIN}/milestones`, { name: 'Design agreed', date: '2026-12-23' });
    await add(`${MAIN}/milestones`, { name: 'Built' });
    await add(`${MAIN}/milestones`, { kind: 'deadline', name: 'Audit', date: '2027-03-01', deadlineType: 'hard' });
    const milestones = await read<Doc[]>(request, entrySite, bearer, `${MAIN}/milestones`);
    await add(`${MAIN}/tasks`, { name: 'Write the plan', milestoneId: milestones.find((one) => one.name === 'Built')?.id, effortDays: 3 });
  }
  if (!(await have(SIZED))) {
    const person = await add('/people', { name: 'Sam Sizer', kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }] });
    await add('/projects', { key: 'paste-sized', title: 'Paste Sized', startDate: '2026-12-07', lifecycle: 'active', sizeDays: 30 });
    await add(`${SIZED}/assignments`, { personId: person.id, allocationPercent: 100 });
    await add(`${SIZED}/milestones`, { name: 'Shipped' });
  }
  if (!(await have('/projects/paste-event'))) await add('/projects', { key: 'paste-event', title: 'Paste Event', type: 'event', startDate: '2027-03-01', finishDate: '2027-03-05', lifecycle: 'active' });
  if (!(await have('/projects/paste-closed'))) await add('/projects', { key: 'paste-closed', title: 'Paste Closed', lifecycle: 'complete', startDate: '2026-11-02', sizeDays: 2, closure: { date: '2026-11-20' } });
  if (!(await have('/projects/paste-archived'))) await add('/projects', { key: 'paste-archived', title: 'Paste Archived', startDate: '2026-12-07', lifecycle: 'active' });
  const archived = await (await request.get(`${entrySite.api.baseUrl}/api/v1/projects/paste-archived?archived=include`, { headers })).json() as { data: { id: string; version: number; archived?: boolean } };
  if (archived.data.archived !== true) {
    const done = await request.post(`${entrySite.api.baseUrl}/api/v1/projects/${archived.data.id}/archive`, { headers: { ...headers, 'if-match': `"${archived.data.version}"` }, data: { reason: 'R4-PASTE e2e fixture data (synthetic)' } });
    expect(done.status(), await done.text()).toBeLessThan(300);
  }
  const milestones = await read<Doc[]>(request, entrySite, bearer, `${MAIN}/milestones`);
  built = milestones.find((one) => one.name === 'Built') as Doc;
  agreed = milestones.find((one) => one.name === 'Design agreed') as Doc;
  await request.dispose();
});

test('P09-AC-26 [e2e] paste three tab-separated rows with one misspelled milestone: a milestone picker appears for that row, three tasks are created after it is resolved, after the existing ones and in the pasted order, as one change set; Undo removes all three; a pasted Owner column is listed under "Ignored columns"; no reason is asked', async ({ page, request, entrySite, bearer }) => {
  await visit(page, entrySite, MAIN, 'project-ready');
  const sent = writesOf(page);
  await openPaste(page);
  await expect(page.getByTestId('project-paste-text')).toBeFocused();
  await paste(page, 'Name\tOwner\tDays\tMilestone\nDraw the screens\tAvery\t2\tDesign agreed\nBuild the form\tBlake\t20\tBuillt\nTest the form\tCasey\t1.5\tBuilt\n');
  await expect(page.getByTestId('project-paste-columns')).toContainText('The first row names the columns and is not a task. Columns read: Name, Days, Milestone.');
  await expect(page.getByTestId('project-paste-ignored')).toHaveText('Ignored columns: Owner.');
  await expect(page.getByTestId('project-paste-summary')).toHaveText('3 rows · 1 needs attention · 2 will be added');
  await expect(row(page, 2)).toHaveAttribute('data-state', 'problem');
  await expect(page.getByTestId('project-paste-row-2-problem-milestone-none')).toHaveText('Not added: This project has no milestone "Buillt". Choose one, or correct the text.');
  await expect(page.getByTestId('project-paste-row-2-check')).toBeDisabled();
  const picker = page.getByRole('combobox', { name: 'Milestone for row 2 ("Buillt")' });
  await expect(picker.locator('option')).toHaveText(['Choose a milestone', 'No milestone', '1. Design agreed', '2. Built']); // never the deadline
  await expect(page.getByTestId('project-paste-row-1-milestone')).toHaveCount(0);
  await picker.selectOption({ label: '2. Built' });
  await expect(page.getByTestId('project-paste-summary')).toHaveText('3 rows · 3 will be added');
  await expect(page.getByTestId('project-paste-row-2-values')).toHaveText('20 d · Not started · 2. Built');
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await expect(result(page)).toContainText(/End date 12\/23\/26 → 1\/\d+\/27/); // 3 days of tasks become 26.5; the day itself is the server's
  await expect(page.getByTestId('dialog-paste').getByText(/reason/i)).toHaveCount(0);
  await expect(save(page)).toHaveText('Add 3 tasks');
  await save(page).click();
  await expect(page.getByTestId('toast-paste')).toContainText('3 tasks added.');
  await expect(page.getByTestId('dialog-paste')).toHaveCount(0);
  await expect(page.getByTestId('project-task-paste')).toBeFocused();
  expect(sent.map((one) => `${one.method} ${one.path}`)).toEqual(['POST /changes']);
  expect((sent[0]?.body as { reason?: string }).reason).toBeUndefined();
  const tasks = await tasksOf(request, entrySite, bearer);
  expect(tasks.map((task) => [task.name, task.effortDays, task.milestoneId, task.status])).toEqual([
    ['Write the plan', 3, built.id, 'not-started'], ['Draw the screens', 2, agreed.id, 'not-started'], ['Build the form', 20, built.id, 'not-started'], ['Test the form', 1.5, built.id, 'not-started'],
  ]);
  await expect(page.getByTestId('project-tasks-table')).toContainText('Test the form');
  await undo(page);
  expect(await names(request, entrySite, bearer)).toEqual(['Write the plan']);
  await expect(page.getByTestId('project-tasks-table')).not.toContainText('Test the form');
});

test('OWN-D153-AC-03 [e2e] the button stands in the Tasks section for the owner; an event, a closed project and an archived one have none; a viewer and a contributor see none and ask nothing', async ({ page, entrySite }) => {
  await visit(page, entrySite, MAIN, 'project-ready');
  await expect(page.getByTestId('project-section-tasks').getByRole('button', { name: 'Paste tasks…' })).toBeVisible();
  for (const key of ['paste-event', 'paste-closed']) {
    await visit(page, entrySite, `/projects/${key}`, 'project-ready');
    await expect(page.getByTestId('project-section-tasks'), key).toBeVisible();
    await expect(page.getByTestId('project-task-paste'), key).toHaveCount(0);
  }
  await expect(page.getByTestId('project-task-add')).toBeVisible(); // a closed project still takes one task at a time, as before

  // archived: the page is the not-found state, with nothing to paste into
  await visit(page, entrySite, '/projects/paste-archived', 'project-archived-note');
  await expect(page.getByTestId('project-task-paste')).toHaveCount(0);

  for (const role of ['viewer', 'contributor']) {
    await page.unroute('**/api/v1/auth/session');
    await asRole(page, role);
    await visit(page, entrySite, MAIN, 'project-ready');
    const sent = writesOf(page);
    await expect(page.getByTestId('project-section-tasks'), role).toBeVisible();
    await expect(page.getByTestId('project-task-paste'), role).toHaveCount(0);
    expect(sent, role).toEqual([]);
  }
});

test('OWN-D153-AC-04 [e2e] plain lines are names and nothing else, with CRLF and blank lines; rows of a spreadsheet are read in the order name, days, status, milestone, Jira keys, a quoted cell with a line end in it included; every row is shown before anything is saved', async ({ page, request, entrySite, bearer }) => {
  await visit(page, entrySite, MAIN, 'project-ready');
  const sent = writesOf(page);
  await openPaste(page);
  await expect(page.getByTestId('project-paste-rows')).toHaveCount(0);
  await expect(save(page)).toBeDisabled();

  // plain lines: a figure at the end stays in the name
  await paste(page, 'Call the vendor 3d\r\n\r\n- Book the room\r\n   \r\nOrder 12 chairs 2.5\r\n');
  await expect(page.getByTestId('project-paste-columns')).toHaveText('Columns read: Name, Days, Status, Milestone, Jira keys.');
  await expect(page.getByTestId('project-paste-summary')).toHaveText('3 rows · 3 will be added');
  await expect(row(page, 1)).toContainText('1. Call the vendor 3d');
  await expect(page.getByTestId('project-paste-row-1-values')).toHaveText('No days: counts 0 days · Not started · No milestone');
  await expect(row(page, 2)).toContainText('2. Book the room');
  await expect(row(page, 3)).toContainText('3. Order 12 chairs 2.5');
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await expect(result(page)).toContainText('No End date moves.');
  expect(sent).toEqual([]); // a preview only

  // rows of a spreadsheet, all five columns, and a cell the spreadsheet put in quotes
  await paste(page, 'Migrate the data\t16h\tin progress\t2\tabc-12, ABC-13\n"Check the\nresults"\t2d\tDone\tdesign agreed\n');
  await expect(page.getByTestId('project-paste-summary')).toHaveText('2 rows · 2 will be added');
  await expect(page.getByTestId('project-paste-row-1-values')).toHaveText('2.13 d · In progress · 2. Built · ABC-12, ABC-13');
  await expect(row(page, 2)).toContainText('2. Check the results');
  await expect(page.getByTestId('project-paste-row-2-values')).toHaveText('2 d · Done · 1. Design agreed');
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await expect(result(page)).toContainText('1 task is Done: its finish date is set to today, 12/4/26.');
  await save(page).click();
  await expect(page.getByTestId('toast-paste')).toContainText('2 tasks added.');
  const tasks = (await tasksOf(request, entrySite, bearer)).slice(1);
  expect(tasks.map((task) => [task.name, task.effortDays, task.status, task.milestoneId, task.actualFinish, task.externalRefs.map((ref) => `${ref.system}:${ref.key}`)])).toEqual([
    ['Migrate the data', 2.133, 'in-progress', built.id, null, ['jira:ABC-12', 'jira:ABC-13']],
    ['Check the results', 2, 'done', agreed.id, '2026-12-04', []],
  ]);
  await undo(page);
  expect(await names(request, entrySite, bearer)).toEqual(['Write the plan']);
});

test('OWN-D153-AC-05 [e2e] each row says what is wrong with it and is left out; a name used twice is a note; a row can be unticked, and the dry run is asked for the ticked rows only; only they are added', async ({ page, request, entrySite, bearer }) => {
  await visit(page, entrySite, MAIN, 'project-ready');
  const asked = previewsOf(page);
  await openPaste(page);
  await paste(page, [
    'Good one\t1', // 1
    `${'x'.repeat(121)}`, // 2: too long
    'Days wrong\tsoon', // 3
    'Status wrong\t\tblocked', // 4
    'Milestone wrong\t\t\tAudit', // 5: a deadline is no milestone of a task
    'Key wrong\t\t\t\tnot a key', // 6
    '\t2', // 7: no name
    'write the PLAN', // 8: the project has it
    'good ONE', // 9: row 1 has it
    'Another one\t2', // 10
  ].join('\n'));
  await expect(page.getByTestId('project-paste-summary')).toHaveText('10 rows · 6 need attention · 4 will be added');
  await expect(page.getByTestId('project-paste-row-2-problem-name-long')).toHaveText('Not added: The name has 121 characters; it can be at most 120.');
  await expect(page.getByTestId('project-paste-row-3-problem-days')).toHaveText('Not added: "soon": Days is a number of days such as 2, 2d or 1.5, or hours such as 16h.');
  await expect(page.getByTestId('project-paste-row-4-problem-status')).toHaveText('Not added: "blocked" is not a status. Use Not started, In progress or Done.');
  await expect(page.getByTestId('project-paste-row-5-problem-milestone-none')).toHaveText('Not added: This project has no milestone "Audit". Choose one, or correct the text.');
  await expect(page.getByTestId('project-paste-row-6-problem-jira')).toHaveText('Not added: "not a key": Enter Jira keys such as ABC-123, separated by commas.');
  await expect(page.getByTestId('project-paste-row-7-problem-name-missing')).toHaveText('Not added: This row has no name.');
  for (const n of [2, 3, 4, 5, 6, 7]) {
    await expect(row(page, n), `row ${n}`).toHaveAttribute('data-state', 'problem');
    await expect(page.getByTestId(`project-paste-row-${n}-check`), `row ${n}`).toBeDisabled();
    await expect(page.getByTestId(`project-paste-row-${n}-check`), `row ${n}`).not.toBeChecked();
  }
  await expect(page.getByTestId('project-paste-row-8-note')).toHaveText('The project already has a task with this name.');
  await expect(page.getByTestId('project-paste-row-9-note')).toHaveText('Same name as row 1.');
  for (const n of [1, 8, 9, 10]) await expect(page.getByTestId(`project-paste-row-${n}-check`), `row ${n}`).toBeChecked();
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  expect(asked.at(-1)?.map((one) => one.name)).toEqual(['Good one', 'write the PLAN', 'good ONE', 'Another one']);

  await page.getByTestId('project-paste-row-8-check').uncheck();
  await page.getByTestId('project-paste-row-9-check').uncheck();
  await expect(row(page, 9)).toHaveAttribute('data-state', 'off');
  await expect(page.getByTestId('project-paste-summary')).toHaveText('10 rows · 6 need attention · 2 will be added');
  await expect(save(page)).toHaveText('Add 2 tasks');
  await expect.poll(() => asked.at(-1)?.map((one) => one.name)).toEqual(['Good one', 'Another one']);
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  // a row put right in the text comes back, and what was unticked stays unticked
  await page.getByTestId('project-paste-text').fill((await page.getByTestId('project-paste-text').inputValue()).replace('Days wrong\tsoon', 'Days wrong\t4'));
  await expect(page.getByTestId('project-paste-summary')).toHaveText('10 rows · 5 need attention · 3 will be added');
  await expect(page.getByTestId('project-paste-row-9-check')).not.toBeChecked();
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await save(page).click();
  await expect(page.getByTestId('toast-paste')).toContainText('3 tasks added. 7 rows were not added.');
  expect(await names(request, entrySite, bearer)).toEqual(['Write the plan', 'Good one', 'Days wrong', 'Another one']);
  // OWN-D166-AC-14: what was not added stays in the dialog, with what is wrong with it, and what was unticked stays unticked
  await expect(page.getByTestId('project-paste-kept')).toHaveText('The other tasks were added. These 7 rows were not: put them right and add them, or cancel.');
  await expect(page.getByTestId('project-paste-summary')).toHaveText('7 rows · 5 need attention · 0 will be added');
  await expect(page.getByTestId('project-paste-text')).toHaveValue(['x'.repeat(121), 'Status wrong\t\tblocked', 'Milestone wrong\t\t\tAudit', 'Key wrong\t\t\t\tnot a key', '\t2', 'write the PLAN', 'good ONE'].join('\n'));
  await expect(page.getByTestId('project-paste-text')).toBeFocused();
  await expect(save(page)).toBeDisabled();
  await expectNoSeriousViolations(page, 'the rows that were not added, with the toast');
  await undo(page); // the toast can be used while the dialog is open
  expect(await names(request, entrySite, bearer)).toEqual(['Write the plan']);
  // put right, the last one is added and the dialog closes
  await paste(page, 'Status right\t\tdone');
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await save(page).click();
  await expect(page.getByTestId('toast-paste').last()).toContainText('1 task added. "Status right" has no days: it counts 0 days.');
  await expect(page.getByTestId('dialog-paste')).toHaveCount(0);
  await undo(page);
  await expect.poll(() => names(request, entrySite, bearer)).toEqual(['Write the plan']);
});

test('OWN-D172-AC-04 [e2e] the first row left over is a task named Title: the dialog still lists it, says so of it, and adds it once it is put right', async ({ page, request, entrySite, bearer }) => {
  const before = await names(request, entrySite, bearer);
  await visit(page, entrySite, MAIN, 'project-ready');
  await openPaste(page);
  await paste(page, 'Good one\t1\nTitle\tsoon');
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await save(page).click();
  await expect(page.getByTestId('project-paste-kept')).toContainText('This row was not');
  await expect(page.getByTestId('project-paste-text')).toHaveValue('" Title"\tsoon');
  await expect(page.getByTestId('project-paste-columns')).not.toContainText('The first row names the columns');
  await expect(row(page, 1)).toContainText('Title');
  await expect(row(page, 1)).toHaveAttribute('data-state', 'problem');
  await paste(page, '" Title"\t2');
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await save(page).click();
  await expect(page.getByTestId('dialog-paste')).toBeHidden();
  expect(await names(request, entrySite, bearer)).toEqual([...before, 'Good one', 'Title']);
  await undo(page);
  const tasks = await tasksOf(request, entrySite, bearer);
  const left = tasks.find((task) => task.name === 'Good one');
  if (left) await write(request, entrySite, bearer, 'post', '/changes', { operations: [{ op: 'delete', entity: 'tasks', id: left.id, expectedVersion: left.version }] });
  expect(await names(request, entrySite, bearer)).toEqual(before);
});

test('OWN-D153-AC-06 [e2e] the dry run of the server is on screen before the save: the End date, and in words that the first tasks with days replace the entered Scope; Add is off until the answer is there, and an answer that failed can be asked again; Undo gives the Scope back', async ({ page, request, entrySite, bearer }) => {
  const project = () => read<ProjectDoc>(request, entrySite, bearer, SIZED);
  expect(await project()).toMatchObject({ sizeDays: 30 });
  await visit(page, entrySite, SIZED, 'project-ready');
  await openPaste(page);

  // without days nothing is replaced
  await paste(page, 'Only a name');
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await expect(result(page)).toContainText('No End date moves.');
  await expect(result(page)).not.toContainText('Scope');

  // the answer fails: nothing can be added until it is read
  await page.route('**/api/v1/changes/preview', (route) => route.abort());
  await paste(page, 'Cut the cable\t4\tdone\tShipped\nLay the new one\t6');
  await expect(result(page)).toHaveAttribute('data-state', 'failed');
  await expect(result(page)).toContainText('What this does to the End date could not be read. Nothing can be added until it is.');
  await expect(save(page)).toBeDisabled();
  await page.unroute('**/api/v1/changes/preview');
  await page.getByTestId('project-paste-retry').click();
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await expect(result(page).locator('li')).toHaveText([
    /^End date \d+\/\d+\/27 → 12\/\d+\/26/, // 30 entered days become 10 days of tasks, 4 of them done; the days are the server's
    "These are the project's first tasks with days: its entered Scope of 30 d is replaced by the sum of the tasks' days.",
    '1 task is Done: its finish date is set to today, 12/4/26.',
    'Every task that leads to milestone "Shipped" is now done; the milestone is not marked done.',
  ]);
  await expect(save(page)).toBeEnabled();
  await save(page).click();
  await expect(page.getByTestId('toast-paste')).toContainText('2 tasks added.');
  expect(await project()).toMatchObject({ sizeDays: null });
  expect((await tasksOf(request, entrySite, bearer, SIZED)).map((task) => [task.name, task.status, task.actualFinish])).toEqual([['Cut the cable', 'done', '2026-12-04'], ['Lay the new one', 'not-started', null]]);
  await undo(page);
  expect(await project()).toMatchObject({ sizeDays: 30 });
  expect(await names(request, entrySite, bearer, SIZED)).toEqual([]);
});

test('OWN-D153-AC-07 [e2e] a text shaped like a secret refuses the whole set: the refusal of the server is shown in the dialog at its row, Add is off and nothing is saved; with the row unticked the others can be added', async ({ page, request, entrySite, bearer }) => {
  const shaped = ['123', '45', '6789'].join('-');
  await visit(page, entrySite, MAIN, 'project-ready');
  const sent = writesOf(page);
  await openPaste(page);
  const answered = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/v1/changes/preview' && response.status() === 422);
  await paste(page, `Clean one\t1\nCall ${shaped} about it\t2\nClean two`);
  const refusal = await (await answered).text();
  expect(JSON.parse(refusal)).toMatchObject({ code: 'sensitive_content', errors: [{ path: '/operations/1/data/name', code: 'ssn_shaped' }] });
  expect(refusal).not.toContain(shaped);
  await expect(result(page)).toHaveAttribute('data-state', 'refused');
  await expect(page.getByTestId('project-paste-refused')).toHaveText('Nothing can be added: the server refuses these tasks. See the row marked above; untick or correct it.');
  await expect(page.getByTestId('project-paste-row-2-refused')).toHaveText('The server refuses this row: This text looks like a number shaped like a Social Security number. Remove it and save again.');
  await expect(page.getByTestId('project-paste-row-1-refused')).toHaveCount(0);
  await expect(save(page)).toBeDisabled();
  await page.getByTestId('project-paste-text').press('ControlOrMeta+Enter');
  expect(sent).toEqual([]);
  expect(await names(request, entrySite, bearer)).toEqual(['Write the plan']);

  await page.getByTestId('project-paste-row-2-check').uncheck();
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await expect(page.getByTestId('project-paste-row-2-refused')).toHaveCount(0);
  await save(page).click();
  await expect(page.getByTestId('toast-paste')).toContainText('2 tasks added.');
  expect(await names(request, entrySite, bearer)).toEqual(['Write the plan', 'Clean one', 'Clean two']);
  await undo(page);
});

test('OWN-D153-AC-08 [e2e] 201 rows are refused in the dialog with their count and nothing is asked of the server; 200 rows are added as one change set and taken away by one Undo', async ({ page, request, entrySite, bearer }) => {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => `Bulk task ${i + 1}\t0.5`).join('\n');
  await visit(page, entrySite, MAIN, 'project-ready');
  const sent = writesOf(page);
  const asked = previewsOf(page);
  await openPaste(page);
  await paste(page, lines(201));
  await expect(page.getByTestId('project-paste-limit')).toHaveText('This text has 201 rows. At most 200 can be pasted at once, so nothing is added. Remove 1 row, or paste it in parts.');
  await expect(page.getByTestId('project-paste-rows')).toHaveCount(0);
  await expect(save(page)).toBeDisabled();
  await expectNoSeriousViolations(page, 'too many rows'); // the scan also outlasts the wait before a dry run
  expect(asked).toEqual([]);

  await paste(page, lines(200));
  await expect(page.getByTestId('project-paste-limit')).toHaveCount(0);
  await expect(page.getByTestId('project-paste-summary')).toHaveText('200 rows · 200 will be added');
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  expect(asked.map((operations) => operations.length)).toEqual([200]); // the 201 rows were never sent
  await save(page).click();
  await expect(page.getByTestId('toast-paste')).toContainText('200 tasks added.');
  expect(sent.map((one) => `${one.method} ${one.path}`)).toEqual(['POST /changes']);
  const added = await names(request, entrySite, bearer);
  expect(added).toHaveLength(201);
  expect([added[1], added[200]]).toEqual(['Bulk task 1', 'Bulk task 200']);
  await undo(page);
  expect(await names(request, entrySite, bearer)).toEqual(['Write the plan']);
});

test('OWN-D153-AC-09 [e2e] the project changed while the dialog was open: nothing is saved, the dialog says so and shows the preview again, and the next Add saves; a 429 is waited out and the dry run or the save sent again by itself', async ({ page, request, entrySite, bearer }) => {
  await visit(page, entrySite, MAIN, 'project-ready');
  const sent = writesOf(page);
  const asked = previewsOf(page);
  await openPaste(page);
  await paste(page, 'Late one\t2\nLate two\t1');
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  const before = asked.length;

  const project = await read<{ id: string; version: number }>(request, entrySite, bearer, MAIN);
  await write(request, entrySite, bearer, 'patch', `/projects/${project.id}`, { summary: `Changed meanwhile, at version ${project.version}` }, project.version);
  const refused = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/v1/changes' && response.request().method() === 'POST');
  await save(page).click();
  expect((await refused).status()).toBe(409);
  await expect(page.getByTestId('project-pasteform-error')).toHaveText('The project changed since this preview. Nothing was added. It was read again: check the preview, then add again.');
  await expect(page.getByTestId('dialog-paste')).toBeVisible();
  await expect(page.getByTestId('project-paste-text')).toHaveValue('Late one\t2\nLate two\t1');
  expect(await names(request, entrySite, bearer)).toEqual(['Write the plan']);
  await expect.poll(() => asked.length).toBeGreaterThan(before); // the dry run is asked again, for the project as it is now
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await expect(save(page)).toBeEnabled();

  // the dry run itself is refused once with a 429: said, and asked again by itself
  let held = 0;
  await page.route('**/api/v1/changes/preview', async (route) => {
    if (held > 0) { await route.fallback(); return; }
    held += 1;
    await route.fulfill({ ...problem(429, 'rate_limited'), headers: { 'retry-after': '2' } });
  });
  await paste(page, 'Late one\t2\nLate two\t2');
  await expect(result(page)).toHaveAttribute('data-state', 'limited');
  await expect(result(page)).toHaveText('Too many requests in the last minute. This is asked again by itself, within a minute. Nothing can be added until it is answered.');
  await expect(save(page)).toBeDisabled();
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await expect(save(page)).toBeEnabled();
  await paste(page, 'Late one\t2\nLate two\t1');
  await expect(result(page)).toHaveAttribute('data-state', 'ready');

  // the next press is refused once with a 429: the dialog waits and sends it again
  let limited = 0;
  await page.route('**/api/v1/changes', async (route) => {
    if (route.request().method() !== 'POST' || limited > 0) { await route.continue(); return; }
    limited += 1;
    await route.fulfill({ ...problem(429, 'rate_limited'), headers: { 'retry-after': '1' } });
  });
  await save(page).click();
  await expect(page.getByTestId('project-pasteform-retrying')).toBeVisible();
  await expect(page.getByTestId('toast-paste')).toContainText('2 tasks added.');
  await page.unroute('**/api/v1/changes');
  expect(sent.filter((one) => one.path === '/changes')).toHaveLength(3); // refused as changed, refused as too many, saved
  expect(await names(request, entrySite, bearer)).toEqual(['Write the plan', 'Late one', 'Late two']);
  await undo(page);
  expect(await names(request, entrySite, bearer)).toEqual(['Write the plan']);
});

test('OWN-D153-AC-10 [e2e] by keyboard alone: Enter on the button opens the dialog with the keyboard in the text; Tab reaches each row, Space unticks it, Enter on Add saves and the focus goes back to the button; Esc asks before it drops a text and gives the focus back', async ({ page, request, entrySite, bearer }) => {
  await visit(page, entrySite, MAIN, 'project-ready');
  const sent = writesOf(page);
  const button = page.getByTestId('project-task-paste');
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('project-paste-text')).toBeFocused();
  await page.keyboard.press('Escape'); // nothing typed: it closes without a question
  await expect(page.getByTestId('dialog-paste')).toHaveCount(0);
  await expect(button).toBeFocused();

  await page.keyboard.press('Enter');
  await page.keyboard.insertText('Keyed one\t1\nKeyed two\t\t\tNowhere\nKeyed three');
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('project-paste-row-1-check')).toBeFocused();
  await page.keyboard.press('Space');
  await expect(page.getByTestId('project-paste-row-1-check')).not.toBeChecked();
  await page.keyboard.press('Tab'); // row 2 cannot be ticked: the keyboard goes to its picker
  await expect(page.getByTestId('project-paste-row-2-milestone')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('project-paste-row-3-check')).toBeFocused();
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await expect(save(page)).toHaveText('Add 1 task');
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('project-pasteform-cancel')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(save(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('toast-paste')).toContainText('1 task added. 2 rows were not added. "Keyed three" has no days: it counts 0 days.');
  await expect(page.getByTestId('project-paste-text')).toBeFocused(); // the two rows that were not added stay (OWN-D166)
  expect(await names(request, entrySite, bearer)).toEqual(['Write the plan', 'Keyed three']);
  await page.keyboard.press('Escape');
  await discardEdit(page);
  await expect(button).toBeFocused();
  await undo(page);
  sent.length = 0;

  await button.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('Dropped');
  await page.keyboard.press('Escape');
  await discardEdit(page); // a text asks first (OWN-D71)
  await expect(page.getByTestId('dialog-paste')).toHaveCount(0);
  await expect(button).toBeFocused();
  expect(sent).toEqual([]);
});

test('OWN-D153-AC-11 [e2e] axe and no sideways scroll at 1440, 900 and 390 px, with rows that are ticked, wrong, noted and refused on screen', async ({ page, entrySite }) => {
  const shaped = ['123', '45', '6789'].join('-');
  for (const [width, height] of [[1440, 900], [900, 800], [390, 800]] as const) {
    await page.setViewportSize({ width, height });
    await visit(page, entrySite, MAIN, 'project-ready');
    const check = async (what: string) => {
      await expectNoSeriousViolations(page, `${what} at ${width} px`);
      expect(await page.evaluate('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), `${what} at ${width} px`).toBe(true);
      for (const dialog of await page.locator('dialog[open]').all()) expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth), `${what} inside, at ${width} px`).toBe(true);
    };
    await check('the page with the button');
    await openPaste(page);
    await check('the empty dialog');
    await paste(page, `Name\tOwner\tDays\tStatus\tMilestone\tJira keys\nA name that is rather long, so that it has to wrap on a narrow screen and cannot push the dialog wider than the window\tAvery\t16h\tDone\tBuilt\tABC-1, ABC-2, ABC-3\nWrong in every cell\tBlake\tsoon\tblocked\tNowhere\tnot a key\nwrite the plan\tCasey\n${'Unbroken'.repeat(14)}\tDevon\t2`);
    await expect(result(page)).toHaveAttribute('data-state', 'ready');
    await check('rows with problems and notes');
    await paste(page, `Call ${shaped} about it\t2`);
    await expect(result(page)).toHaveAttribute('data-state', 'refused');
    await check('a refused set');
    await paste(page, Array.from({ length: 201 }, (_, i) => `Task ${i + 1}`).join('\n'));
    await expect(page.getByTestId('project-paste-limit')).toBeVisible();
    await check('too many rows');
    await page.getByTestId('project-pasteform-cancel').click();
    await discardEdit(page);
  }
});

test('OWN-D166-AC-02 [e2e] the answer to the save is lost: the dialog does not say that nothing was saved, keeps the rows and can add again; the second try carries the same key and the same body, 200 rows are there once, and the toast has its Undo; the same rows pasted again are a new save', async ({ page, request, entrySite, bearer }) => {
  await visit(page, entrySite, MAIN, 'project-ready');
  const text = Array.from({ length: 200 }, (_, at) => `Lost row ${at + 1}\t0.5\tDone\tBuilt\tSYN-${at + 1}`).join('\n');
  const sent: { key: string | undefined; body: string | null }[] = [];
  let lose = 1;
  await page.route('**/api/v1/changes', async (route) => {
    sent.push({ key: route.request().headers()['idempotency-key'], body: route.request().postData() });
    if (lose === 0) { await route.continue(); return; }
    lose -= 1;
    const answer = await route.fetch(); // the server saves it
    expect(answer.status()).toBe(201);
    expect((await answer.body()).length).toBeLessThan(256 * 1024); // API-049: a longer answer is not kept, and could not be given again
    await route.abort('connectionreset');
  });
  await openPaste(page);
  await paste(page, text);
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await save(page).click();
  const error = page.getByTestId('project-pasteform-error');
  await expect(error).toHaveText("Can't reach the server, so it is not known whether this was saved. Your input is kept. Check the connection, then try again without changing anything: it is saved only once.");
  await expect(page.getByTestId('dialog-paste')).not.toContainText('Nothing was');
  expect(await names(request, entrySite, bearer)).toHaveLength(201);
  await expect(save(page)).toBeEnabled();
  await save(page).click();
  await expect(page.getByTestId('toast-paste')).toContainText('200 tasks added.');
  await expect(page.getByTestId('dialog-paste')).toHaveCount(0);
  expect(sent).toHaveLength(2);
  expect(sent[0]?.key).toMatch(/^web-[0-9a-f]{32}$/);
  expect(sent[1]).toEqual(sent[0]);
  expect(await names(request, entrySite, bearer)).toHaveLength(201);
  await undo(page);
  expect(await names(request, entrySite, bearer)).toEqual(['Write the plan']);

  await openPaste(page);
  await paste(page, text);
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await save(page).click();
  await expect(page.getByTestId('dialog-paste')).toHaveCount(0);
  expect(sent[2]?.key).not.toBe(sent[0]?.key);
  expect(await names(request, entrySite, bearer)).toHaveLength(201);
  await undo(page);
  await expect.poll(() => names(request, entrySite, bearer)).toEqual(['Write the plan']); // the "undone" toast of the first Undo may still stand, so the helper does not wait for this one
  await page.unroute('**/api/v1/changes');
});

test('OWN-D166-AC-02 [e2e] the save never reached the server: the second try saves it, once', async ({ page, request, entrySite, bearer }) => {
  await visit(page, entrySite, MAIN, 'project-ready');
  let lose = 1;
  await page.route('**/api/v1/changes', async (route) => { if (lose > 0) { lose -= 1; await route.abort('connectionrefused'); } else await route.continue(); });
  await openPaste(page);
  await paste(page, 'Sent twice');
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await save(page).click();
  await expect(page.getByTestId('project-pasteform-error')).toContainText('it is not known whether this was saved');
  expect(await names(request, entrySite, bearer)).toEqual(['Write the plan']);
  await save(page).click();
  await expect(page.getByTestId('toast-paste')).toContainText('1 task added.');
  expect(await names(request, entrySite, bearer)).toEqual(['Write the plan', 'Sent twice']);
  await undo(page);
  await page.unroute('**/api/v1/changes');
});

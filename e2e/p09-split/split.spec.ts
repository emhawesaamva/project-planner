// R4-SPLIT (OWN-D152, OWN-D155, OWN-D157, UI-710): "Split…" on the project page. The plan is built through the API on a site of its own; the page does every
// write under test, and each test that splits takes it back with Undo, so the tests do not depend on each other. The setup can run twice on the same site
// (a worker that starts again): it makes only what is not there. Today of the site is Friday 2026-12-04. Synthetic names only.
import type { APIRequestContext, Page } from '@playwright/test';
import { MongoClient } from 'mongodb';
import { MONGO_URI } from '../support/api-process.ts';
import { asRole, discardEdit, entryTest, expect, expectNoSeriousViolations, problem, read, visit, write, writesOf } from '../support/entry.ts';
import type { Site } from '../support/entry.ts';

const test = entryTest('spl');
test.describe.configure({ mode: 'serial' });

const MAIN = '/projects/split-main';
const OTHER = '/projects/split-other';
const PART = '/projects/split-main-part-2';
interface Ref { system: string; key: string }
interface Mil { id: string; version: number; kind: string; number: number | null; name: string; date: string | null; status: string; deadlineType: string | null; externalRefs: Ref[] }
interface Tsk { id: string; version: number; name: string; effortDays: number | null; status: string; milestoneId: string | null; actualFinish: string | null; externalRefs: Ref[] }
interface Dep { id: string; version: number; title: string; milestoneId: string | null; ownerId: string | null; target: { projectId: string; milestoneId: string | null } | null }
interface Asg { personId: string; allocationPercent: number | null; role: string | null }
interface Prj { id: string; key: string; title: string; version: number; lifecycle: string; startDate: string | null; groupId: string | null; goalIds: string[]; tags: string[]; epic: string | null; sizeDays: number | null; milestones: Mil[]; tasks: Tsk[]; dependencies: Dep[]; assignments: Asg[] }
const who: Record<string, { id: string; name: string }> = {};
let groupId = '';
let goalId = '';

const project = (request: APIRequestContext, site: Site, bearer: string, path = MAIN) => read<Prj>(request, site, bearer, `${path}?expand=milestones,tasks,dependencies,assignments`);
/** The project in words: what a split changes and Undo gives back. A task names its milestone, a dependency its milestone and its target. */
const shape = async (request: APIRequestContext, site: Site, bearer: string, path = MAIN) => {
  const p = await project(request, site, bearer, path);
  const label = new Map(p.milestones.map((m) => [m.id, m.name] as const));
  const name = new Map(Object.values(who).map((person) => [person.id, person.name] as const));
  return {
    milestones: p.milestones.filter((m) => m.kind === 'milestone').sort((a, b) => (a.number ?? 0) - (b.number ?? 0)).map((m) => `${m.number}. ${m.name} ${m.date ?? 'no date'} ${m.status}${m.externalRefs.map((ref) => ` ${ref.key}`).join('')}`),
    deadlines: p.milestones.filter((m) => m.kind === 'deadline').map((m) => `${m.name} ${m.date ?? 'no date'} ${m.deadlineType}`),
    tasks: p.tasks.map((t) => `${t.name} ${t.effortDays ?? 'no days'} ${t.status}${t.actualFinish ? ` ${t.actualFinish}` : ''} -> ${t.milestoneId === null ? 'none' : label.get(t.milestoneId) ?? 'ELSEWHERE'}${t.externalRefs.map((ref) => ` ${ref.key}`).join('')}`),
    dependencies: p.dependencies.map((d) => `${d.title} for ${d.milestoneId === null ? 'none' : label.get(d.milestoneId) ?? 'ELSEWHERE'} owner ${name.get(d.ownerId ?? '') ?? 'none'}`).sort(),
    people: p.assignments.map((a) => `${name.get(a.personId) ?? a.personId} ${a.allocationPercent ?? 'none'} ${a.role ?? 'no role'}`).sort(),
  };
};
const MAIN_AS_BUILT = {
  milestones: ['1. Design 2026-11-20 done SYN-10', '2. Build no date upcoming', '3. Launch no date upcoming'],
  deadlines: ['Audit 2027-03-31 hard'],
  tasks: ['Sketch 2 done 2026-11-18 -> Design SYN-1', 'Build core 10 in-progress -> Build SYN-2', 'Build edge 5 not-started -> Build', 'Launch prep 4 not-started -> Launch', 'Loose end 3 not-started -> none', 'Unsized no days not-started -> none'],
  dependencies: ['Budget for none owner none', 'Vendor API for Launch owner Avery Split'],
  people: ['Avery Split 50 Lead', 'Blake Part 100 no role'],
};
/** What the other project's two dependencies wait on: "<project key> / <milestone name>". */
const waitsOn = async (request: APIRequestContext, site: Site, bearer: string) => {
  const other = await project(request, site, bearer, OTHER);
  const out: Record<string, string> = {};
  for (const d of other.dependencies) {
    if (d.target === null) continue;
    const target = await read<Prj>(request, site, bearer, `/projects/${d.target.projectId}?expand=milestones`);
    out[d.title] = `${target.key} / ${d.target.milestoneId === null ? 'the project' : target.milestones.find((m) => m.id === d.target?.milestoneId)?.name ?? 'UNKNOWN'}`;
  }
  return out;
};
const gone = async (request: APIRequestContext, site: Site, bearer: string, path: string): Promise<number> => (await request.get(`${site.api.baseUrl}/api/v1${path}`, { headers: { authorization: `Bearer ${bearer}` } })).status();

const undo = async (page: Page): Promise<void> => {
  await page.getByTestId('toast-button-undo').last().click();
  await expect(page.getByTestId('toast-undone').last()).toBeVisible();
};
const openSplit = async (page: Page): Promise<void> => {
  await page.getByTestId('project-button-split').click();
  await expect(page.getByTestId('project-splitform')).toBeVisible();
};
const field = (page: Page, name: string) => page.getByTestId(`project-splitform-${name}`);
const check = (page: Page, id: string) => page.getByTestId(`project-split-check-${id}`);
const result = (page: Page) => page.getByTestId('project-split-result');
const save = (page: Page) => page.getByTestId('project-splitform-save');
const move = (page: Page, key: string) => page.getByTestId(`project-split-move-${key}`);
const byName = <T extends { name: string }>(rows: readonly T[], name: string): T => rows.find((row) => row.name === name) as T;

test.beforeAll(async ({ playwright, entrySite, bearer }) => {
  const request = await playwright.request.newContext();
  const headers = { authorization: `Bearer ${bearer}` };
  const add = <T = { id: string }>(path: string, body: Record<string, unknown>) => write<T>(request, entrySite, bearer, 'post', path, body);
  const have = async (path: string): Promise<boolean> => (await request.get(`${entrySite.api.baseUrl}/api/v1${path}`, { headers })).status() === 200;
  const named = async (list: string, name: string, body: Record<string, unknown>): Promise<{ id: string; name: string }> => (await read<{ id: string; name: string }[]>(request, entrySite, bearer, list)).find((one) => one.name === name) ?? await add<{ id: string; name: string }>(list, { name, ...body });
  who.avery = await named('/people', 'Avery Split', { kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }] });
  who.blake = await named('/people', 'Blake Part', { kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }] });
  groupId = (await named('/groups', 'Platform', {})).id;
  goalId = (await named('/goals', 'Modernise', { outcome: 'Fewer legacy systems.', color: '#1f6feb' })).id;
  if (!(await have(MAIN))) {
    await add('/projects', { key: 'split-main', title: 'Split Main', startDate: '2026-11-02', lifecycle: 'active', groupId, goalIds: [goalId], tags: ['core'], epic: 'SYN-100', summary: 'The original.' });
    const design = await add(`${MAIN}/milestones`, { name: 'Design', date: '2026-11-20', externalRefs: [{ system: 'jira', key: 'SYN-10', url: null, note: null }] });
    const build = await add(`${MAIN}/milestones`, { name: 'Build' }); // no date of its own: a dated milestone would hold the End date
    const launch = await add(`${MAIN}/milestones`, { name: 'Launch' });
    await add(`${MAIN}/milestones`, { kind: 'deadline', name: 'Audit', date: '2027-03-31', deadlineType: 'hard' });
    await add(`${MAIN}/tasks`, { name: 'Sketch', milestoneId: design.id, effortDays: 2, status: 'done', actualFinish: '2026-11-18', externalRefs: [{ system: 'jira', key: 'SYN-1', url: null, note: null }] });
    await add(`${MAIN}/tasks`, { name: 'Build core', milestoneId: build.id, effortDays: 10, status: 'in-progress', externalRefs: [{ system: 'jira', key: 'SYN-2', url: null, note: null }] });
    await add(`${MAIN}/tasks`, { name: 'Build edge', milestoneId: build.id, effortDays: 5 });
    await add(`${MAIN}/tasks`, { name: 'Launch prep', milestoneId: launch.id, effortDays: 4 });
    await add(`${MAIN}/tasks`, { name: 'Loose end', effortDays: 3 });
    await add(`${MAIN}/tasks`, { name: 'Unsized' });
    const made = await read<Mil[]>(request, entrySite, bearer, `${MAIN}/milestones`);
    const first = byName(made, 'Design');
    await write(request, entrySite, bearer, 'patch', `/milestones/${first.id}`, { status: 'done' }, first.version);
    await add(`${MAIN}/assignments`, { personId: who.avery.id, allocationPercent: 50, role: 'Lead' });
    await add(`${MAIN}/assignments`, { personId: who.blake.id, allocationPercent: 100 });
    await add(`${MAIN}/dependencies`, { type: 'decision', title: 'Vendor API', milestoneId: launch.id, ownerId: who.avery.id });
    await add(`${MAIN}/dependencies`, { type: 'decision', title: 'Budget' });
  }
  if (!(await have(OTHER))) {
    const main = await read<Prj>(request, entrySite, bearer, `${MAIN}?expand=milestones`);
    await add('/projects', { key: 'split-other', title: 'Split Other', startDate: '2026-12-07', lifecycle: 'active', sizeDays: 10 });
    await add(`${OTHER}/dependencies`, { type: 'project', title: 'Needs launch', target: { projectId: main.id, milestoneId: byName(main.milestones, 'Launch').id } });
    await add(`${OTHER}/dependencies`, { type: 'project', title: 'Needs main', target: { projectId: main.id } });
  }
  if (!(await have('/projects/split-entered'))) {
    await add('/projects', { key: 'split-entered', title: 'Split Entered', startDate: '2026-12-07', lifecycle: 'active', sizeDays: 30 });
    await add('/projects/split-entered/milestones', { name: 'Phase two' });
    await add('/projects/split-entered/tasks', { name: 'Later work' });
    await add('/projects/split-entered/assignments', { personId: who.avery.id, allocationPercent: 20 });
  }
  if (!(await have('/projects/split-big'))) {
    const big = await add('/projects', { key: 'split-big', title: 'Split Big', startDate: '2026-12-07', lifecycle: 'active' });
    const bulk = await add('/projects/split-big/milestones', { name: 'Bulk' });
    await add('/changes', { operations: [
      ...Array.from({ length: 248 }, (_, at) => ({ op: 'create', entity: 'tasks', data: { projectId: big.id, name: `Bulk task ${at + 1}`, milestoneId: bulk.id } })),
      ...Array.from({ length: 3 }, (_, at) => ({ op: 'create', entity: 'tasks', data: { projectId: big.id, name: `Free task ${at + 1}` } })),
    ] });
  }
  if (!(await have('/projects/split-many'))) {
    const many = await add('/projects', { key: 'split-many', title: 'Split Many', startDate: '2026-12-07', lifecycle: 'active' });
    await add('/projects/split-many/assignments', { personId: who.avery.id, allocationPercent: 50 });
    await add('/changes', { operations: Array.from({ length: 32 }, (_, at) => ({ op: 'create', entity: 'tasks', data: { projectId: many.id, name: `Many task ${at + 1}`, effortDays: 1 } })) });
  }
  if (!(await have('/projects/split-goals'))) {
    // both goals are live when they are given to the project; one is archived afterwards (an archived goal cannot be added)
    const old = await named('/goals', 'Retire the old', { outcome: 'It is switched off.', color: '#8250df' });
    await add('/projects', { key: 'split-goals', title: 'Split Goals', startDate: '2026-12-07', lifecycle: 'active', goalIds: [goalId, old.id] });
    await add('/projects/split-goals/tasks', { name: 'Stays', effortDays: 1 });
    await add('/projects/split-goals/tasks', { name: 'Goes', effortDays: 1 });
    const live = (await read<{ id: string; version: number }[]>(request, entrySite, bearer, '/goals')).find((one) => one.id === old.id) as { id: string; version: number };
    await write(request, entrySite, bearer, 'patch', `/goals/${old.id}`, { archived: true }, live.version);
  }
  if (!(await have('/projects/split-event'))) await add('/projects', { key: 'split-event', title: 'Split Event', type: 'event', startDate: '2027-03-01', finishDate: '2027-03-05', lifecycle: 'active' });
  if (!(await have('/projects/split-closed'))) await add('/projects', { key: 'split-closed', title: 'Split Closed', lifecycle: 'complete', startDate: '2026-11-02', sizeDays: 2, closure: { date: '2026-11-20' } });
  await request.dispose();
});

test('P09-AC-27 [e2e] split a project in two by ticking items, with no date: the ticked milestone takes its tasks, a ticked task and a deadline go too; the new project gets a new key, the same group, goals and tags, the typed start date and the people that stay ticked; a dependency tied to a moved milestone goes with it and another project\'s dependency on it is pointed at the new record; the original keeps its key, title, Epic and everything not ticked; the server\'s dry run shows both End dates before the save; everything is one change set; one Undo reverses the whole split; no reason is asked', async ({ page, request, entrySite, bearer }) => {
  const before = await project(request, entrySite, bearer);
  expect(await shape(request, entrySite, bearer)).toEqual(MAIN_AS_BUILT);
  const launch = byName(before.milestones, 'Launch');
  await visit(page, entrySite, MAIN, 'project-ready');
  const sent = writesOf(page);
  await openSplit(page);
  await expect(page.getByRole('dialog', { name: 'Split project' })).toBeVisible();
  await expect(field(page, 'title')).toBeFocused();
  await expect(field(page, 'title')).toHaveValue('Split Main (part 2)');
  await expect(field(page, 'key')).toHaveValue('split-main-part-2');
  await expect(field(page, 'startDate')).toHaveValue('');
  await expect(page.getByTestId('project-split-about')).toHaveText('"Split Main" keeps its key, title, Epic and history. The new project gets the same group, goals and tags. Nothing is split at a date: only what you tick moves.');
  await expect(page.getByTestId('dialog-split').locator('input[type="checkbox"]:checked')).toHaveCount(2); // the two people, to confirm; no item
  await expect(page.getByTestId(`project-split-personcheck-${who.avery?.id}`)).toBeChecked();
  await expect(page.getByTestId('project-split-person-' + who.avery?.id)).toContainText('Avery Split50% · Lead');

  await check(page, launch.id).check();
  const prep = byName(before.tasks, 'Launch prep');
  await expect(check(page, prep.id)).toBeChecked(); // a milestone takes its tasks
  await expect(check(page, prep.id)).toBeDisabled();
  await expect(page.getByTestId(`project-split-item-${prep.id}`)).toContainText('4 d · Not started · goes with its milestone');
  await check(page, byName(before.tasks, 'Loose end').id).check();
  await check(page, byName(before.milestones, 'Audit').id).check();
  await field(page, 'startDate').fill('1/11/27');
  await expect(page.getByTestId('project-splitform-note-startDate')).toContainText('Mon');

  await expect(move(page, 'items')).toHaveText('Moves: 1 milestone, 1 deadline, 2 tasks. They become new records in the new project, numbered from 1; their names, days, dates, status and Jira keys stay.');
  await expect(move(page, 'people')).toHaveText('People on the new project too: Avery Split (50%), Blake Part (100%). They stay on "Split Main" with the allocation they have there.');
  await expect(move(page, 'dependencies')).toHaveText('Dependency that goes with its milestone: "Vendor API" (for 3. Launch).');
  await expect(move(page, 'repointed')).toHaveText('Dependency of other projects pointed at the new project: "Needs launch" of Split Other (waits on 3. Launch).');
  await expect(move(page, 'kept')).toHaveText('"Split Main" keeps its key, title, Epic, summary, Plan brief, waits, attachments and history, and everything that is not ticked.');
  await expect(page.getByTestId('project-split-scope-original')).toHaveText('"Split Main": Scope 17 d, the days of its 4 tasks that stay (now 24 d).');
  await expect(page.getByTestId('project-split-scope-new')).toHaveText('"Split Main (part 2)": Scope 7 d, the days of its 2 tasks.');
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await expect(page.getByTestId('project-split-result-original')).toHaveText(/^"Split Main": End date \d+\/\d+\/2[67] → \d+\/\d+\/2[67]\.$/); // less work: earlier; the days are the server's
  await expect(page.getByTestId('project-split-result-new')).toHaveText(/^"Split Main \(part 2\)": End date \d+\/\d+\/27, calculated from its start date, its tasks and its people\.$/);
  await expect(page.getByTestId('project-split-result-load')).toContainText('Total load changes for 2 people');
  await expect(page.getByTestId('project-split-undo')).toHaveText('One Undo takes the whole split back, as long as nothing it touched has been changed since.');
  await expect(page.getByTestId('dialog-split').getByText(/reason/i)).toHaveCount(0);
  expect(sent).toEqual([]);

  await save(page).click();
  const toast = page.getByTestId('toast-split');
  await expect(toast).toContainText('Split: 1 milestone, 1 deadline and 2 tasks moved to "Split Main (part 2)".');
  await expect(toast.getByTestId('toast-link-open')).toHaveAttribute('href', /\/projects\/split-main-part-2$/);
  await expect(page.getByTestId('dialog-split')).toHaveCount(0);
  await expect(page.getByTestId('project-button-split')).toBeFocused();
  expect(sent.map((one) => `${one.method} ${one.path}`)).toEqual(['POST /changes']);
  const body = sent[0]?.body as { reason?: string; previewHash?: string; operations: { op: string; entity: string }[] };
  expect(body.reason).toBeUndefined();
  expect(typeof body.previewHash).toBe('string');
  expect(body.operations.map((one) => `${one.op} ${one.entity}`)).toEqual([
    'create projects', 'create milestones', 'create milestones', 'create tasks', 'create tasks', 'create assignments', 'create assignments', 'create dependencies',
    'update dependencies', 'delete dependencies', 'delete tasks', 'delete tasks', 'delete milestones', 'delete milestones',
  ]);

  // the new project
  const part = await project(request, entrySite, bearer, PART);
  expect(part).toMatchObject({ key: 'split-main-part-2', title: 'Split Main (part 2)', startDate: '2027-01-11', lifecycle: 'active', groupId, goalIds: [goalId], tags: ['core'], epic: null, sizeDays: null });
  expect(await shape(request, entrySite, bearer, PART)).toEqual({
    milestones: ['1. Launch no date upcoming'], deadlines: ['Audit 2027-03-31 hard'],
    tasks: ['Launch prep 4 not-started -> Launch', 'Loose end 3 not-started -> none'],
    dependencies: ['Vendor API for Launch owner Avery Split'], people: MAIN_AS_BUILT.people,
  });
  expect(part.milestones.map((m) => m.id)).not.toContain(launch.id); // new records
  // the original: the same record, without what moved
  const after = await project(request, entrySite, bearer);
  expect(after).toMatchObject({ id: before.id, key: 'split-main', title: 'Split Main', epic: 'SYN-100', startDate: '2026-11-02' });
  expect(await shape(request, entrySite, bearer)).toEqual({
    milestones: MAIN_AS_BUILT.milestones.slice(0, 2), deadlines: [],
    tasks: MAIN_AS_BUILT.tasks.filter((line) => !line.startsWith('Launch prep') && !line.startsWith('Loose end')),
    dependencies: ['Budget for none owner none'], people: MAIN_AS_BUILT.people,
  });
  expect(await waitsOn(request, entrySite, bearer)).toEqual({ 'Needs launch': 'split-main-part-2 / Launch', 'Needs main': 'split-main / the project' });
  await expect(page.getByTestId('project-tasks-table')).not.toContainText('Launch prep');

  await undo(page);
  expect(await shape(request, entrySite, bearer)).toEqual(MAIN_AS_BUILT);
  expect(await waitsOn(request, entrySite, bearer)).toEqual({ 'Needs launch': 'split-main / Launch', 'Needs main': 'split-main / the project' });
  expect(await gone(request, entrySite, bearer, PART)).toBe(404);
  await expect(page.getByTestId('project-tasks-table')).toContainText('Launch prep');
});

test('OWN-D157-AC-03 [e2e] the action stands beside Duplicate for the owner on a work project that is planned; an event and a closed project have none; a viewer and a contributor see none and ask nothing', async ({ page, entrySite }) => {
  await visit(page, entrySite, MAIN, 'project-ready');
  await expect(page.getByRole('button', { name: 'Split…' })).toBeVisible();
  await expect(page.getByTestId('project-button-duplicate')).toBeVisible();
  for (const key of ['split-event', 'split-closed']) {
    await visit(page, entrySite, `/projects/${key}`, 'project-ready');
    await expect(page.getByTestId('project-button-duplicate'), key).toBeVisible(); // the other action stays as it was
    await expect(page.getByTestId('project-button-split'), key).toHaveCount(0);
  }
  for (const role of ['viewer', 'contributor']) {
    await page.unroute('**/api/v1/auth/session');
    await asRole(page, role);
    await visit(page, entrySite, MAIN, 'project-ready');
    const sent = writesOf(page);
    await expect(page.getByTestId('project-section-tasks'), role).toBeVisible();
    await expect(page.getByTestId('project-button-split'), role).toHaveCount(0);
    expect(sent, role).toEqual([]);
  }
});

test('OWN-D157-AC-04 [e2e] what is done moves and stays done with its dates; Jira keys go with their items; a task ticked without its milestone leads to none in the new project, and the dialog says so; the milestones left are numbered again; an unticked person is not on the new project, which then has no End date; Undo restores the numbers, the links and the done dates', async ({ page, request, entrySite, bearer }) => {
  const before = await project(request, entrySite, bearer);
  await visit(page, entrySite, MAIN, 'project-ready');
  await openSplit(page);
  await field(page, 'title').fill('Split Design');
  await expect(field(page, 'key')).toHaveValue('split-design'); // the key follows the title
  await field(page, 'startDate').fill('11/2/26');
  await check(page, byName(before.milestones, 'Design').id).check();
  await check(page, byName(before.tasks, 'Build edge').id).check();
  await page.getByTestId(`project-split-personcheck-${who.avery?.id}`).uncheck();
  await page.getByTestId(`project-split-personcheck-${who.blake?.id}`).uncheck();
  await expect(move(page, 'items')).toHaveText('Moves: 1 milestone, 2 tasks. They become new records in the new project, numbered from 1; their names, days, dates, status and Jira keys stay, and what is done stays done (2).');
  await expect(move(page, 'loose')).toHaveText('1 task moves without its milestone, which stays: "Build edge". In the new project it leads to no milestone.');
  await expect(move(page, 'people')).toHaveText('No one is put on the new project.');
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await expect(page.getByTestId('project-split-result-new')).toHaveText('"Split Design" has no End date yet: that is worked out once it has a Scope and people with an allocation.');
  await save(page).click();
  await expect(page.getByTestId('toast-split')).toContainText('Split: 1 milestone and 2 tasks moved to "Split Design".');
  expect(await shape(request, entrySite, bearer, '/projects/split-design')).toEqual({
    milestones: ['1. Design 2026-11-20 done SYN-10'], deadlines: [],
    tasks: ['Sketch 2 done 2026-11-18 -> Design SYN-1', 'Build edge 5 not-started -> none'], dependencies: [], people: [],
  });
  expect((await shape(request, entrySite, bearer)).milestones).toEqual(['1. Build no date upcoming', '2. Launch no date upcoming']);
  await undo(page);
  expect(await shape(request, entrySite, bearer)).toEqual(MAIN_AS_BUILT);
  expect(await gone(request, entrySite, bearer, '/projects/split-design')).toBe(404);
});

test('OWN-D157-AC-05 [e2e] the form: a title, a key and a start date are needed and something must be ticked; a key that is taken is refused by the server at the key; ticking a milestone ticks its tasks and unticking it unticks them; with an entered size the original keeps it and the new project has no Scope, said before the save; nothing is written', async ({ page, request, entrySite, bearer }) => {
  const before = await project(request, entrySite, bearer);
  await visit(page, entrySite, MAIN, 'project-ready');
  const sent = writesOf(page);
  await openSplit(page);
  await field(page, 'title').fill('');
  await save(page).click();
  await expect(page.getByTestId('project-splitform-error-title')).toBeVisible();
  await expect(page.getByTestId('project-splitform-error-key')).toBeVisible();
  await expect(page.getByTestId('project-splitform-error-startDate')).toHaveText('Required');
  await expect(page.getByTestId('project-splitform-error-moved')).toHaveText('Tick at least one milestone, deadline or task to move.');
  const build = byName(before.milestones, 'Build');
  const core = byName(before.tasks, 'Build core');
  await check(page, build.id).check();
  await expect(check(page, core.id)).toBeChecked();
  await expect(page.getByTestId('project-splitform-error-moved')).toHaveCount(0);
  await check(page, build.id).uncheck();
  await expect(check(page, core.id)).not.toBeChecked();
  await expect(check(page, core.id)).toBeEnabled();
  await check(page, core.id).check();
  await field(page, 'title').fill('Split Main (part 2)');
  await field(page, 'startDate').fill('1/11/27');
  await field(page, 'key').fill('split-other');
  await expect(result(page)).toHaveAttribute('data-state', 'refused');
  await expect(page.getByTestId('project-splitform-error-key')).toHaveText('This key is already used by another project, or was. Choose another key.');
  await expect(save(page)).toBeDisabled();
  await field(page, 'key').fill('split-other-two');
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await expect(save(page)).toBeEnabled();
  await page.getByTestId('project-splitform-cancel').click();
  await discardEdit(page);

  // an entered size stays with the original
  const entered = await project(request, entrySite, bearer, '/projects/split-entered');
  await visit(page, entrySite, '/projects/split-entered', 'project-ready');
  await openSplit(page);
  await field(page, 'startDate').fill('2/1/27');
  await check(page, byName(entered.milestones, 'Phase two').id).check();
  await expect(page.getByTestId('project-split-scope-original')).toHaveText('"Split Entered" keeps its entered Scope of 30 d: no task has days, so nothing is taken off it.');
  await expect(page.getByTestId('project-split-scope-new')).toHaveText('"Split Entered (part 2)" has no Scope yet: no task moves. Enter a size or task days on its page.');
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await expect(page.getByTestId('project-split-result-original')).toHaveText(/^"Split Entered": its End date does not move( \(\d+\/\d+\/2[67]\))?\.$/);
  await expect(page.getByTestId('project-split-result-new')).toContainText('has no End date yet');
  await page.getByTestId('project-splitform-cancel').click();
  await discardEdit(page);
  expect(sent).toEqual([]);
});

test('OWN-D157-AC-06 [e2e] a split that needs more than 500 changes is refused in the dialog with its count and nothing is asked of the server; within the limit the dry run answers', async ({ page, request, entrySite, bearer }) => {
  const big = await project(request, entrySite, bearer, '/projects/split-big');
  await visit(page, entrySite, '/projects/split-big', 'project-ready');
  const asked: number[] = [];
  page.on('request', (sent) => { if (new URL(sent.url()).pathname === '/api/v1/changes/preview') asked.push((JSON.parse(sent.postData() ?? '{}') as { operations: unknown[] }).operations.length); });
  await openSplit(page);
  await field(page, 'startDate').fill('2/1/27');
  for (const task of big.tasks.filter((one) => one.milestoneId === null)) await check(page, task.id).check();
  await check(page, byName(big.milestones, 'Bulk').id).check(); // the project, the milestone, 251 tasks, and their 252 deletes
  await expect(page.getByTestId('project-split-toomany')).toHaveText('This split needs 505 changes at once; one change holds at most 500, so nothing is split. Untick items until it fits: what stays can be split off again afterwards.');
  await expect(result(page)).toHaveCount(0);
  await expect(save(page)).toBeDisabled();
  for (const task of big.tasks.filter((one) => one.milestoneId === null)) await check(page, task.id).uncheck();
  await expect(page.getByTestId('project-split-toomany')).toHaveCount(0);
  await expect(result(page)).toHaveAttribute('data-state', 'ready', { timeout: 30_000 });
  expect(asked.at(-1)).toBe(499);
  expect(asked.filter((length) => length > 500)).toEqual([]); // by now a dry run of the larger set would have been sent
  await expect(save(page)).toBeEnabled();
  await page.getByTestId('project-splitform-cancel').click();
  await discardEdit(page);
});

test('OWN-D157-AC-07 [e2e] nothing is split without the server\'s answer: a refusal is said at the item it names and can be asked again; a dry run that failed is said and asked again; a project changed meanwhile splits nothing, is read again and previewed again; a 429 is waited out', async ({ page, request, entrySite, bearer }) => {
  const before = await project(request, entrySite, bearer);
  const build = byName(before.milestones, 'Build');
  await visit(page, entrySite, MAIN, 'project-ready');
  const sent = writesOf(page);
  await openSplit(page);
  await field(page, 'title').fill('Split Later'); // the key of a project that was undone stays taken, so each test names its own
  await field(page, 'startDate').fill('1/11/27');
  // another project starts to wait on Build after the dialog read who waits: the server refuses to delete the milestone
  const late = await write<{ id: string; version: number }>(request, entrySite, bearer, 'post', `${OTHER}/dependencies`, { type: 'project', title: 'Late need', target: { projectId: before.id, milestoneId: build.id } });
  await check(page, build.id).check();
  await expect(result(page)).toHaveAttribute('data-state', 'refused');
  await expect(page.getByTestId(`project-split-refused-${build.id}`)).toContainText('The server refuses this:');
  await expect(page.getByTestId('project-split-refused')).toContainText('Nothing can be split: the server refuses it.');
  await expect(save(page)).toBeDisabled();
  await write(request, entrySite, bearer, 'post', '/changes', { operations: [{ op: 'delete', entity: 'dependencies', id: late.id, expectedVersion: late.version }] });
  await page.getByTestId('project-split-reread').click(); // the need is gone: asked again, the server takes it
  await expect(result(page)).toHaveAttribute('data-state', 'ready');

  // a dry run that cannot be read
  let fail = true;
  let previews = 0;
  await page.route('**/api/v1/changes/preview', async (route) => { previews += 1; if (fail) await route.abort(); else await route.continue(); });
  await check(page, byName(before.tasks, 'Loose end').id).check();
  await expect(result(page)).toHaveAttribute('data-state', 'failed');
  await expect(result(page)).toContainText('What this does to the End dates could not be read. Nothing can be split until it is.');
  await expect(save(page)).toBeDisabled();
  fail = false;
  await page.getByTestId('project-split-retry').click();
  await expect(result(page)).toHaveAttribute('data-state', 'ready');

  // a task that moves is changed by someone else after the preview
  const edge = byName(before.tasks, 'Build edge');
  const seen = previews;
  await write(request, entrySite, bearer, 'patch', `/tasks/${edge.id}`, { effortDays: 6 }, edge.version);
  const refused = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/v1/changes' && response.request().method() === 'POST');
  await save(page).click();
  expect((await refused).status()).toBe(409);
  await expect(page.getByTestId('project-splitform-error')).toHaveText('The project changed since this preview. Nothing was split. It was read again: check what moves, then split again.');
  await expect(page.getByTestId('dialog-split')).toBeVisible();
  await expect(check(page, build.id)).toBeChecked();
  expect(await gone(request, entrySite, bearer, '/projects/split-later')).toBe(404);
  await expect(page.getByTestId(`project-split-item-${edge.id}`)).toContainText('6 d'); // judged against the project as it is now
  await expect.poll(() => previews).toBeGreaterThan(seen);
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await expect(save(page)).toBeEnabled();

  let limited = 0;
  await page.route('**/api/v1/changes', async (route) => {
    if (route.request().method() !== 'POST' || limited > 0) { await route.continue(); return; }
    limited += 1;
    await route.fulfill({ ...problem(429, 'rate_limited'), headers: { 'retry-after': '1' } });
  });
  await save(page).click();
  await expect(page.getByTestId('project-splitform-retrying')).toBeVisible();
  await expect(page.getByTestId('toast-split')).toContainText('Split: 1 milestone and 3 tasks moved to "Split Later".');
  await page.unroute('**/api/v1/changes');
  await page.unroute('**/api/v1/changes/preview');
  expect(sent.filter((one) => one.path === '/changes')).toHaveLength(3); // refused as changed, refused as too many, saved
  expect((await shape(request, entrySite, bearer, '/projects/split-later')).tasks).toEqual(['Build core 10 in-progress -> Build SYN-2', 'Build edge 6 not-started -> Build', 'Loose end 3 not-started -> none']);
  await undo(page);
  const now = byName((await project(request, entrySite, bearer)).tasks, 'Build edge');
  await write(request, entrySite, bearer, 'patch', `/tasks/${now.id}`, { effortDays: 5 }, now.version); // as built, for the tests that follow
  expect(await shape(request, entrySite, bearer)).toEqual(MAIN_AS_BUILT);
});

test('OWN-D157-AC-08 [e2e] by keyboard alone: Enter on the action opens the dialog with the keyboard in the title; Tab reaches the key, the start date, each box of the list and of the people; Space ticks; Enter on Split saves and the focus goes back to the action; Esc asks before it drops a change and gives the focus back', async ({ page, request, entrySite, bearer }) => {
  const before = await project(request, entrySite, bearer);
  await visit(page, entrySite, MAIN, 'project-ready');
  const sent = writesOf(page);
  const button = page.getByTestId('project-button-split');
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(field(page, 'title')).toBeFocused();
  await page.keyboard.press('Escape'); // nothing changed: it closes without a question
  await expect(page.getByTestId('dialog-split')).toHaveCount(0);
  await expect(button).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(field(page, 'title')).toBeFocused();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.insertText('Split Keys');
  await page.keyboard.press('Tab');
  await expect(field(page, 'key')).toBeFocused();
  await expect(field(page, 'key')).toHaveValue('split-keys');
  await page.keyboard.press('Tab');
  await expect(field(page, 'startDate')).toBeFocused();
  await page.keyboard.insertText('1/11/27');
  await page.keyboard.press('Tab'); // the button "Choose a date"
  await page.keyboard.press('Tab');
  const design = byName(before.milestones, 'Design');
  await expect(check(page, design.id)).toBeFocused();
  for (let at = 0; at < 20 && !(await check(page, byName(before.tasks, 'Unsized').id).evaluate((el) => el.matches(':focus'))); at += 1) await page.keyboard.press('Tab');
  await expect(check(page, byName(before.tasks, 'Unsized').id)).toBeFocused();
  await page.keyboard.press('Space');
  await expect(check(page, byName(before.tasks, 'Unsized').id)).toBeChecked();
  await page.keyboard.press('Tab'); // the deadline
  await expect(check(page, byName(before.milestones, 'Audit').id)).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByTestId(`project-split-personcheck-${who.avery?.id}`)).toBeFocused();
  await page.keyboard.press('Space'); // Avery is not put on the new project
  await page.keyboard.press('Tab');
  await expect(page.getByTestId(`project-split-personcheck-${who.blake?.id}`)).toBeFocused();
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('dialog-unsaved')).toBeVisible(); // a change asks first (OWN-D71)
  await page.getByTestId('dialog-unsaved-keep').press('Enter');
  await expect(page.getByTestId('dialog-split')).toBeVisible();
  for (let at = 0; at < 6 && !(await save(page).evaluate((el) => el.matches(':focus'))); at += 1) await page.keyboard.press('Tab');
  await expect(save(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('toast-split')).toContainText('Split: 1 task moved to "Split Keys".');
  await expect(button).toBeFocused();
  expect(sent.map((one) => `${one.method} ${one.path}`)).toEqual(['POST /changes']);
  expect(await shape(request, entrySite, bearer, '/projects/split-keys')).toMatchObject({ tasks: ['Unsized no days not-started -> none'], people: ['Blake Part 100 no role'] });
  await undo(page);
  expect(await shape(request, entrySite, bearer)).toEqual(MAIN_AS_BUILT);
});

test('OWN-D157-AC-09 [e2e] axe and no sideways scroll at 1440, 900 and 390 px: the page with the action, the dialog as it opens, with errors, with a preview, with a refusal at the key, and with too many changes', async ({ page, request, entrySite, bearer }) => {
  const before = await project(request, entrySite, bearer);
  const big = await project(request, entrySite, bearer, '/projects/split-big');
  for (const [width, height] of [[1440, 900], [900, 800], [390, 800]] as const) {
    await page.setViewportSize({ width, height });
    await visit(page, entrySite, MAIN, 'project-ready');
    const sweep = async (what: string) => {
      await expectNoSeriousViolations(page, `${what} at ${width} px`);
      expect(await page.evaluate('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), `${what} at ${width} px`).toBe(true);
      for (const dialog of await page.locator('dialog[open]').all()) expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth), `${what} inside, at ${width} px`).toBe(true);
    };
    await sweep('the page with the action');
    await openSplit(page);
    await sweep('the dialog as it opens');
    await save(page).click();
    await expect(page.getByTestId('project-splitform-error-moved')).toBeVisible();
    await sweep('the errors');
    await field(page, 'title').fill('Split Sweep');
    await field(page, 'startDate').fill('1/11/27');
    await check(page, byName(before.milestones, 'Launch').id).check();
    await check(page, byName(before.milestones, 'Design').id).check();
    await check(page, byName(before.tasks, 'Build edge').id).check();
    await expect(result(page)).toHaveAttribute('data-state', 'ready');
    await sweep('a preview');
    await field(page, 'key').fill('split-other');
    await expect(result(page)).toHaveAttribute('data-state', 'refused');
    await sweep('a refusal at the key');
    await page.getByTestId('project-splitform-cancel').click();
    await discardEdit(page);

    await visit(page, entrySite, '/projects/split-big', 'project-ready');
    await openSplit(page);
    await field(page, 'startDate').fill('2/1/27');
    for (const task of big.tasks.filter((one) => one.milestoneId === null)) await check(page, task.id).check();
    await check(page, byName(big.milestones, 'Bulk').id).check();
    await expect(page.getByTestId('project-split-toomany')).toBeVisible();
    await sweep('too many changes');
    await page.getByTestId('project-splitform-cancel').click();
    await discardEdit(page);
  }
});

test('OWN-D157-AC-10 [e2e] Undo is refused once a record the split touched was changed, and the toast says which', async ({ page, request, entrySite, bearer }) => {
  const entered = await project(request, entrySite, bearer, '/projects/split-entered');
  await visit(page, entrySite, '/projects/split-entered', 'project-ready');
  await openSplit(page);
  await field(page, 'startDate').fill('2/1/27');
  await check(page, byName(entered.tasks, 'Later work').id).check();
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await save(page).click();
  await expect(page.getByTestId('toast-split')).toContainText('Split: 1 task moved to "Split Entered (part 2)".');
  const moved = byName((await project(request, entrySite, bearer, '/projects/split-entered-part-2')).tasks, 'Later work');
  await write(request, entrySite, bearer, 'patch', `/tasks/${moved.id}`, { effortDays: 2 }, moved.version);
  await page.getByTestId('toast-button-undo').last().click();
  await expect(page.getByTestId('toast-undo-blocked')).toContainText('Can\'t undo: task "Later work" was changed after this.');
  expect(await gone(request, entrySite, bearer, '/projects/split-entered-part-2')).toBe(200); // the split stands
});

/** The dry runs the page sends, an aborted one too: the server counts it all the same. Each is the names of the tasks it moves. */
const previewsOf = (page: Page): string[][] => {
  const asked: string[][] = [];
  page.on('request', (sent) => {
    if (new URL(sent.url()).pathname !== '/api/v1/changes/preview') return;
    const { operations } = JSON.parse(sent.postData() ?? '{}') as { operations: { op: string; entity: string; data?: { name?: string } }[] };
    asked.push(operations.flatMap((one) => (one.op === 'create' && one.entity === 'tasks' ? [one.data?.name ?? ''] : [])));
  });
  return asked;
};

test('OWN-D157-AC-12 [e2e] an archived goal stays with the original: the dialog says so before and after the items are ticked, the new project has the live goal only and the original keeps both', async ({ page, request, entrySite, bearer }) => {
  const KEY = '/projects/split-goals';
  const before = await project(request, entrySite, bearer, KEY);
  expect(before.goalIds).toHaveLength(2);
  await visit(page, entrySite, KEY, 'project-ready');
  await openSplit(page);
  await expect(page.getByTestId('project-split-about')).toHaveText('"Split Goals" keeps its key, title, Epic and history. The new project gets the same group, goals and tags, without 1 archived goal, which stays with the original. Nothing is split at a date: only what you tick moves.');
  await field(page, 'startDate').fill('1/11/27');
  await check(page, byName(before.tasks, 'Goes').id).check();
  await expect(move(page, 'goals')).toHaveText('Not given to the new project: 1 archived goal, which stays with the original.');
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await save(page).click();
  await expect(page.getByTestId('toast-split')).toContainText('Split: 1 task moved to "Split Goals (part 2)".');
  expect((await project(request, entrySite, bearer, '/projects/split-goals-part-2')).goalIds).toEqual([goalId]);
  expect((await project(request, entrySite, bearer, KEY)).goalIds).toEqual(before.goalIds);
  await undo(page);
});

for (const [pace, every] of [['three a second', 333], ['one a second', 1000]] as const) {
  test(`OWN-D157-AC-13 [e2e] 30 boxes ticked at ${pace}: the dry runs sent stay under the 40 heavy calls a minute of a browser session, and the last one is for everything ticked`, async ({ page, request, entrySite, bearer }) => {
    test.setTimeout(120_000);
    const many = await project(request, entrySite, bearer, '/projects/split-many');
    const ids = many.tasks.slice(0, 30).map((task) => `project-split-check-${task.id}`);
    await visit(page, entrySite, '/projects/split-many', 'project-ready');
    const asked = previewsOf(page);
    await openSplit(page);
    await field(page, 'startDate').fill('1/11/27');
    // ticked in the page, so that the pace is kept whatever the driver costs
    const took = await page.evaluate<number>(`new Promise((resolve) => {
      const ids = ${JSON.stringify(ids)};
      const start = performance.now();
      const step = () => { document.querySelector('[data-testid="' + ids.shift() + '"]').click(); if (ids.length === 0) { clearInterval(timer); resolve(performance.now() - start); } };
      const timer = setInterval(step, ${every});
      step();
    })`);
    await expect(result(page)).toHaveAttribute('data-state', 'ready');
    test.info().annotations.push({ type: 'dry runs', description: `${asked.length} sent for 30 ticks in ${Math.round(took)} ms` });
    expect(took).toBeLessThan(every * 29 * 1.5); // the pace was kept: ticks that came slower would prove nothing
    expect(asked.length).toBeLessThanOrEqual(Math.ceil(took / 2000) + 2); // one in 2 s at most (it was one a tick: 30)
    expect(asked.at(-1)).toHaveLength(30);
    await expect(save(page)).toBeEnabled();
    await page.getByTestId('project-splitform-cancel').click();
    await discardEdit(page);
  });
}

test('OWN-D157-AC-14 [e2e] a dry run answered 429: the dialog says that it is asked again by itself, a box ticked meanwhile asks nothing, Split stays off, and when the wait is over one dry run for everything ticked is sent and answered without a press', async ({ page, request, entrySite, bearer }) => {
  const many = await project(request, entrySite, bearer, '/projects/split-many');
  await visit(page, entrySite, '/projects/split-many', 'project-ready');
  const sent = writesOf(page);
  const asked = previewsOf(page);
  let limited = 0;
  await page.route('**/api/v1/changes/preview', async (route) => {
    if (limited > 0) { await route.continue(); return; }
    limited += 1;
    await route.fulfill({ ...problem(429, 'rate_limited'), headers: { 'retry-after': '4' } });
  });
  await openSplit(page);
  await field(page, 'startDate').fill('1/11/27');
  await check(page, byName(many.tasks, 'Many task 1').id).check();
  await expect(result(page)).toHaveAttribute('data-state', 'limited');
  await expect(result(page)).toHaveText('Too many requests in the last minute. This is asked again by itself, within a minute. Nothing can be split until it is answered.');
  await expect(save(page)).toBeDisabled();
  await check(page, byName(many.tasks, 'Many task 2').id).check();
  await expect(result(page)).toHaveAttribute('data-state', 'limited');
  await expect(save(page)).toBeDisabled();
  expect(asked).toEqual([['Many task 1']]);
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  expect(asked).toEqual([['Many task 1'], ['Many task 1', 'Many task 2']]);
  await expect(save(page)).toBeEnabled();
  expect(sent).toEqual([]);
  await page.getByTestId('project-splitform-cancel').click();
  await discardEdit(page);
});

/** Archives (or unarchives) a project by its key; an archived one is read with `archived=include`. */
const setArchived = async (request: APIRequestContext, site: Site, bearer: string, key: string, on: boolean): Promise<void> => {
  const { id, version } = await read<Prj>(request, site, bearer, `/projects/${key}?archived=include`);
  await write(request, site, bearer, 'post', `/projects/${id}/${on ? 'archive' : 'unarchive'}`, {}, version);
};

test('OWN-D166-AC-01 [e2e] a milestone whose dependency waits on an archived project does not move: the dialog says so at the milestone, asks nothing of the server and Split is off; without that milestone the split can be made; once the project is unarchived the dependency goes with its own title and target', async ({ page, request, entrySite, bearer }) => {
  const add = <R = { id: string }>(path: string, body: Record<string, unknown>) => write<R>(request, entrySite, bearer, 'post', path, body);
  const target = await add('/projects', { key: 'split-supplier', title: 'Split Supplier', startDate: '2026-12-07', lifecycle: 'active' });
  const delivery = await add('/projects/split-supplier/milestones', { name: 'Delivery' });
  await add('/projects', { key: 'split-waiting', title: 'Split Waiting', startDate: '2026-12-07', lifecycle: 'active' });
  const first = await add('/projects/split-waiting/milestones', { name: 'Install' });
  const second = await add('/projects/split-waiting/milestones', { name: 'Train' });
  await add('/projects/split-waiting/dependencies', { type: 'project', title: 'Parts from the supplier', milestoneId: first.id, target: { projectId: target.id, milestoneId: delivery.id } });
  await setArchived(request, entrySite, bearer, 'split-supplier', true);

  await visit(page, entrySite, '/projects/split-waiting', 'project-ready');
  const sent = writesOf(page);
  let previews = 0;
  page.on('request', (one) => { if (new URL(one.url()).pathname === '/api/v1/changes/preview') previews += 1; });
  await openSplit(page);
  await field(page, 'startDate').fill('1/11/27');
  await check(page, first.id).check();
  await expect(page.getByTestId(`project-split-blocked-${first.id}`)).toHaveText('Its dependency "Archived project" waits on an archived project. What it waits on is hidden, so it cannot be moved without losing it. Unarchive that project first (an owner can, in Settings, under Projects), or untick this milestone.');
  await expect(result(page)).toHaveAttribute('data-state', 'blocked');
  await expect(save(page)).toBeDisabled();
  await check(page, second.id).check();
  await expect(save(page)).toBeDisabled();
  expect(previews).toBe(0);
  await check(page, first.id).uncheck();
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await expect(save(page)).toBeEnabled();
  await page.getByTestId('project-splitform-cancel').click();
  await discardEdit(page);
  expect(sent).toEqual([]);

  await setArchived(request, entrySite, bearer, 'split-supplier', false);
  await visit(page, entrySite, '/projects/split-waiting', 'project-ready');
  await openSplit(page);
  await field(page, 'startDate').fill('1/11/27');
  await check(page, first.id).check();
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await save(page).click();
  await expect(page.getByTestId('toast-split')).toBeVisible();
  const part = await project(request, entrySite, bearer, '/projects/split-waiting-part-2');
  expect(part.dependencies.map((one) => [one.title, one.target])).toEqual([['Parts from the supplier', { projectId: target.id, milestoneId: delivery.id }]]);
});

test('OWN-D172-AC-05 [e2e] a dependency with a resolved date after today, stored before the rule against it: the dialog says at its milestone what to correct and asks nothing of the server; once it is corrected on the page the milestone moves with it', async ({ page, request, entrySite, bearer }) => {
  const add = <R = { id: string }>(path: string, body: Record<string, unknown>) => write<R>(request, entrySite, bearer, 'post', path, body);
  await add('/projects', { key: 'split-late', title: 'Split Late', startDate: '2026-12-07', lifecycle: 'active' });
  const first = await add('/projects/split-late/milestones', { name: 'Sign' });
  const agreed = await add('/projects/split-late/dependencies', { type: 'decision', title: 'Budget agreed', milestoneId: first.id, status: 'resolved', resolvedOn: '2026-12-01' });
  const client = await new MongoClient(MONGO_URI, { serverSelectionTimeoutMS: 5_000 }).connect(); // no write of the API can make such a date any more
  try { await client.db(entrySite.api.dbName).collection('dependencies').updateOne({ _id: agreed.id as never }, { $set: { resolvedOn: '2027-01-15' } }); } finally { await client.close(); }

  await visit(page, entrySite, '/projects/split-late', 'project-ready');
  let previews = 0;
  page.on('request', (one) => { if (new URL(one.url()).pathname === '/api/v1/changes/preview') previews += 1; });
  await openSplit(page);
  await field(page, 'startDate').fill('1/11/27');
  await check(page, first.id).check();
  await expect(page.getByTestId(`project-split-blocked-${first.id}`)).toHaveText('Its dependency "Budget agreed" is resolved on 1/15/27, a day after today. The server takes no such day on the new record that a split makes. Correct the resolved date first (Edit, under Dependencies on this page), or untick this milestone.');
  await expect(result(page)).toHaveAttribute('data-state', 'blocked');
  await expect(save(page)).toBeDisabled();
  expect(previews).toBe(0);
  await page.getByTestId('project-splitform-cancel').click();
  await discardEdit(page);

  await page.getByTestId(`project-dependency-edit-${agreed.id}`).click();
  await page.getByTestId('project-dependencyform-resolvedOn').fill('12/1/26');
  await page.getByTestId('project-dependencyform-save').click();
  await expect(page.getByTestId('project-dependencyform')).toBeHidden();
  await openSplit(page);
  await field(page, 'startDate').fill('1/11/27');
  await check(page, first.id).check();
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await save(page).click();
  await expect(page.getByTestId('toast-split')).toBeVisible();
  const part = await read<{ dependencies: { title: string; status: string; resolvedOn: string | null }[] }>(request, entrySite, bearer, '/projects/split-late-part-2?expand=dependencies');
  expect(part.dependencies.map((one) => [one.title, one.status, one.resolvedOn])).toEqual([['Budget agreed', 'resolved', '2026-12-01']]);
});

test('OWN-D166-AC-02 [e2e] the answer to the split is lost: the dialog does not say that nothing was split and asks nothing new; the second try, with the same key and body, ends it with one new project and its Undo', async ({ page, request, entrySite, bearer }) => {
  const before = await project(request, entrySite, bearer);
  await visit(page, entrySite, MAIN, 'project-ready');
  const sent: { key: string | undefined; body: string | null }[] = [];
  let lose = 1;
  await page.route('**/api/v1/changes', async (route) => {
    sent.push({ key: route.request().headers()['idempotency-key'], body: route.request().postData() });
    if (lose === 0) { await route.continue(); return; }
    lose -= 1;
    await route.fetch();
    await route.abort('connectionreset');
  });
  await openSplit(page);
  await field(page, 'title').fill('Split Lost');
  await field(page, 'startDate').fill('1/11/27');
  await check(page, byName(before.milestones, 'Launch').id).check();
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await save(page).click();
  await expect(page.getByTestId('project-splitform-error')).toContainText('it is not known whether this was saved');
  await expect(page.getByTestId('dialog-split')).not.toContainText('Nothing was');
  expect(await gone(request, entrySite, bearer, '/projects/split-lost')).toBe(200);
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await save(page).click();
  await expect(page.getByTestId('toast-split')).toContainText('Split: 1 milestone and 1 task moved to "Split Lost".');
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual(sent[0]);
  await undo(page);
  expect(await shape(request, entrySite, bearer)).toEqual(MAIN_AS_BUILT);
  await page.unroute('**/api/v1/changes');
});

test('OWN-D166-AC-03 [e2e] a milestone an archived project waits on: the refusal says so in words and what to do; with that project back in the app the milestone moves and its dependency is pointed at the new record', async ({ page, request, entrySite, bearer }) => {
  const add = <R = { id: string }>(path: string, body: Record<string, unknown>) => write<R>(request, entrySite, bearer, 'post', path, body);
  const base = await add('/projects', { key: 'split-base', title: 'Split Base', startDate: '2026-12-07', lifecycle: 'active' });
  const ship = await add('/projects/split-base/milestones', { name: 'Ship' });
  await add('/projects', { key: 'split-hidden', title: 'Split Hidden', startDate: '2026-12-07', lifecycle: 'active' });
  await add('/projects/split-hidden/dependencies', { type: 'project', title: 'Needs the ship date', target: { projectId: base.id, milestoneId: ship.id } });
  await setArchived(request, entrySite, bearer, 'split-hidden', true);
  await visit(page, entrySite, '/projects/split-base', 'project-ready');
  await openSplit(page);
  await field(page, 'startDate').fill('1/11/27');
  await check(page, ship.id).check();
  await expect(result(page)).toHaveAttribute('data-state', 'refused');
  await expect(page.getByTestId(`project-split-refused-${ship.id}`)).toHaveText('The server refuses this: 1 dependency that is not listed here waits on this milestone. It belongs to a project that is archived or in Trash, or it was added just now. Press Read again; if this stays, an owner brings that project back in Settings, or untick this milestone.');
  await expect(page.getByTestId('dialog-split')).not.toContainText('Split Hidden'); // OWN-D148: its name is shown in Settings only
  await expect(save(page)).toBeDisabled();
  await setArchived(request, entrySite, bearer, 'split-hidden', false);
  await page.getByTestId('project-split-reread').click();
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await expect(move(page, 'repointed')).toContainText('"Needs the ship date" of Split Hidden (waits on 1. Ship)');
});

test('OWN-D166-AC-05 [e2e] the End dates are the server\'s: a project whose only person is inactive has none before or after, and neither has the part; finished work alone gives the part an End date with no one on it', async ({ page, request, entrySite, bearer }) => {
  const add = <R = { id: string; version: number }>(path: string, body: Record<string, unknown>) => write<R>(request, entrySite, bearer, 'post', path, body);
  const idle = await add('/people', { name: 'Indy Idle', kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }] });
  await add('/projects', { key: 'split-idle', title: 'Split Idle', startDate: '2026-11-02', lifecycle: 'active' });
  await add('/projects/split-idle/assignments', { personId: idle.id, allocationPercent: 100 });
  const stay = await add('/projects/split-idle/tasks', { name: 'Stays here', effortDays: 5 });
  const go = await add('/projects/split-idle/tasks', { name: 'Goes there', effortDays: 5 });
  const done = await add('/projects/split-idle/tasks', { name: 'Finished', effortDays: 2, status: 'done', actualFinish: '2026-11-18' });
  await write(request, entrySite, bearer, 'patch', `/people/${idle.id}`, { active: false }, (await read<{ version: number }>(request, entrySite, bearer, `/people/${idle.id}`)).version);
  await visit(page, entrySite, '/projects/split-idle', 'project-ready');
  await openSplit(page);
  await field(page, 'startDate').fill('11/2/26');
  await check(page, go.id).check();
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await expect(page.getByTestId('project-split-result-original')).toHaveText('"Split Idle" has no End date, as now.');
  await expect(page.getByTestId('project-split-result-new')).toHaveText('"Split Idle (part 2)" has no End date yet: that is worked out once it has a Scope and people with an allocation. The people ticked do no work on it now: they are inactive, a stakeholder or without capacity.');
  await check(page, go.id).uncheck();
  await check(page, done.id).check();
  await page.getByTestId(`project-split-personcheck-${idle.id}`).uncheck();
  await expect(page.getByTestId('project-split-result-new')).toHaveText('"Split Idle (part 2)": End date 11/18/26, calculated from its start date and its tasks.');
  // only what is finished stays: the original gets an End date it did not have
  await check(page, done.id).uncheck();
  await check(page, go.id).check();
  await check(page, stay.id).check();
  await expect(page.getByTestId('project-split-result-original')).toHaveText('"Split Idle": End date none → 11/18/26.');
});

test('OWN-D166-AC-07 [e2e] a refusal of the dry run is said even when an older save failed; a title shaped like a secret is marked and asks nothing of the server (AC-11)', async ({ page, request, entrySite, bearer }) => {
  const before = await project(request, entrySite, bearer);
  await visit(page, entrySite, MAIN, 'project-ready');
  await openSplit(page);
  await field(page, 'title').fill('Split Again');
  await field(page, 'startDate').fill('1/11/27');
  await check(page, byName(before.tasks, 'Loose end').id).check();
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await page.route('**/api/v1/changes', (route) => route.fulfill(problem(500, 'internal')));
  await save(page).click();
  await expect(page.getByTestId('project-splitform-error')).toHaveText('The server could not save the split. Try again.');
  await page.unroute('**/api/v1/changes');
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await field(page, 'key').fill('split-other'); // taken
  await expect(result(page)).toHaveAttribute('data-state', 'refused');
  await expect(page.getByTestId('project-splitform-error-key')).toHaveText('This key is already used by another project, or was. Choose another key.');
  await expect(page.getByTestId('project-splitform-error')).toHaveCount(0);

  const asked: string[] = [];
  page.on('request', (one) => { if (new URL(one.url()).pathname === '/api/v1/changes/preview') asked.push(one.postData() ?? ''); });
  await field(page, 'title').fill('Split 123-45-6789');
  await expect(page.getByTestId('project-splitform-error-title')).toHaveText('This text looks like a number shaped like a Social Security number. Remove it and save again.');
  await expect(save(page)).toBeDisabled();
  await expect(result(page)).toHaveCount(0);
  await field(page, 'title').fill('Split Clean');
  await field(page, 'key').fill('split-clean');
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  expect(asked.length).toBeGreaterThan(0);
  expect(asked.filter((body) => body.includes('123-45-6789'))).toEqual([]);
  await page.getByTestId('project-splitform-cancel').click();
  await discardEdit(page);
});

test('OWN-D166-AC-13 [e2e] a split that was undone keeps its key: the next one proposes the next free key and can be made; a key typed that is taken is said at the key and near the button, with a way to it', async ({ page, request, entrySite, bearer }) => {
  await write(request, entrySite, bearer, 'post', '/projects', { key: 'split-twice', title: 'Split Twice', startDate: '2026-12-07', lifecycle: 'active' });
  const task = await write<{ id: string }>(request, entrySite, bearer, 'post', '/projects/split-twice/tasks', { name: 'Moves twice', effortDays: 1 });
  await visit(page, entrySite, '/projects/split-twice', 'project-ready');
  await openSplit(page);
  await expect(field(page, 'key')).toHaveValue('split-twice-part-2');
  await field(page, 'startDate').fill('1/11/27');
  await check(page, task.id).check();
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await save(page).click();
  await expect(page.getByTestId('toast-split')).toBeVisible();
  await undo(page);
  expect(await gone(request, entrySite, bearer, '/projects/split-twice-part-2')).toBe(404);

  await openSplit(page);
  await expect(field(page, 'title')).toHaveValue('Split Twice (part 2)');
  await expect(field(page, 'key')).toHaveValue('split-twice-part-3');
  await field(page, 'startDate').fill('1/11/27');
  await check(page, task.id).check(); // the same record, back after Undo
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await expect(save(page)).toBeEnabled();

  await field(page, 'key').fill('split-other');
  await expect(result(page)).toHaveAttribute('data-state', 'refused');
  await expect(page.getByTestId('project-splitform-error-key')).toHaveText('This key is already used by another project, or was. Choose another key.');
  await expect(page.getByTestId('project-split-refusedfield-key')).toContainText('The key: This key is already used by another project, or was. Choose another key.');
  await page.getByRole('button', { name: 'Go to the key' }).click();
  await expect(field(page, 'key')).toBeFocused();
  await expect(field(page, 'key')).toBeInViewport();
  await field(page, 'key').fill(''); // emptied, it follows the title again: the next free one
  await field(page, 'title').fill('Split Twice (part 2) ');
  await expect(field(page, 'key')).toHaveValue('split-twice-part-3');
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await save(page).click();
  await expect(page.getByTestId('toast-split').last()).toContainText('Split: 1 task moved to "Split Twice (part 2)".');
  expect(await gone(request, entrySite, bearer, '/projects/split-twice-part-3')).toBe(200);
});

test('OWN-D176-AC-07 [e2e] a project with a title, milestone, task and note from before the text rule is split, and Undo brings every text back letter by letter', async ({ page, request, entrySite, bearer }) => {
  const add = (path: string, body: Record<string, unknown>) => write<{ id: string }>(request, entrySite, bearer, 'post', path, body);
  const main = await add('/projects', { key: 'split-old', title: 'Split Old', startDate: '2026-12-07', lifecycle: 'active' });
  const first = await add('/projects/split-old/milestones', { name: 'Sign', doneWhen: 'Signed' });
  const task = await add('/projects/split-old/tasks', { name: 'Write it', milestoneId: first.id, effortDays: 2, externalRefs: [{ system: 'jira', key: 'SYN-7', url: null, note: 'Agreed' }] });
  const old = { title: '\u202eSplit Old\u202c\u0085', milestone: '\u2067Sign\u2069\u0085', done: 'Signed\u0085', task: 'Write\u009b it', note: 'Agreed\u0085' };
  const client = await new MongoClient(MONGO_URI, { serverSelectionTimeoutMS: 5_000 }).connect(); // no request can store such a text any more
  try {
    const db = client.db(entrySite.api.dbName);
    await db.collection('projects').updateOne({ _id: main.id as never }, { $set: { title: old.title } });
    await db.collection('milestones').updateOne({ _id: first.id as never }, { $set: { name: old.milestone, doneWhen: old.done } });
    await db.collection('tasks').updateOne({ _id: task.id as never }, { $set: { name: old.task, 'externalRefs.0.note': old.note } });
  } finally { await client.close(); }
  const texts = async (path: string) => {
    const p = await read<{ title: string; milestones: { name: string; doneWhen: string | null }[]; tasks: { name: string; externalRefs: { note: string | null }[] }[] }>(request, entrySite, bearer, `${path}?expand=milestones,tasks`);
    return { title: p.title, milestone: p.milestones[0]?.name, done: p.milestones[0]?.doneWhen, task: p.tasks[0]?.name, note: p.tasks[0]?.externalRefs[0]?.note };
  };
  expect(await texts('/projects/split-old')).toEqual(old);
  await visit(page, entrySite, '/projects/split-old', 'project-ready');
  await openSplit(page);
  await expect(field(page, 'title')).toHaveValue('Split Old (part 2)');
  await field(page, 'startDate').fill('1/11/27');
  await check(page, first.id).check();
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  // owner 2026-12-30: said before the save
  await expect(page.getByTestId('project-split-cut')).toHaveText('Hidden characters that cannot be saved are left out of the title of the project, the name of milestone "Sign", the "Done when" of milestone "Sign", the name of task "Write it" and the Jira keys of task "Write it". Every character you can see stays.');
  await save(page).click();
  await expect(page.getByTestId('toast-split')).toBeVisible();
  expect(await texts('/projects/split-old-part-2')).toEqual({ title: 'Split Old (part 2)', milestone: 'Sign', done: 'Signed', task: 'Write it', note: 'Agreed' });
  await undo(page);
  expect(await texts('/projects/split-old')).toEqual(old);
});

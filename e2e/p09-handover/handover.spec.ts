// R4-HANDOVER (OWN-D152, OWN-D155, OWN-D156, UI-712): "Hand over…" on a person's row of a project. The plan is built through the API on a site of its own;
// the page does every write under test, and each test that hands over takes it back with Undo, so the tests do not depend on each other. The setup can run
// twice on the same site (a worker that starts again): it makes only what is not there. Today of the site is Friday 2026-12-04. Synthetic names only.
import { MongoClient } from 'mongodb';
import type { APIRequestContext, Page } from '@playwright/test';
import { MONGO_URI } from '../support/api-process.ts';
import { asRole, discardEdit, entryTest, expect, expectNoSeriousViolations, problem, read, visit, write, writesOf } from '../support/entry.ts';
import type { Site } from '../support/entry.ts';

const test = entryTest('ho');
test.describe.configure({ mode: 'serial' });

const MAIN = '/projects/hand-main';
const SPONSOR = '/projects/hand-sponsor';
interface Person { id: string; name: string }
interface Row { id: string; version: number; personId: string; allocationPercent: number | null; role: string | null }
interface Dep { id: string; version: number; title: string; ownerId: string | null; status: string }
const who: Record<string, Person> = {};

const rowsOf = (request: APIRequestContext, site: Site, bearer: string, project = MAIN) => read<Row[]>(request, site, bearer, `${project}/assignments`);
const depsOf = async (request: APIRequestContext, site: Site, bearer: string) => (await read<{ dependencies: Dep[] }>(request, site, bearer, `${MAIN}?expand=dependencies`)).dependencies;
/** Who is on the project, with allocation and role, by name: what a hand-over changes and Undo gives back. */
const people = async (request: APIRequestContext, site: Site, bearer: string, project = MAIN) => {
  const name = new Map(Object.values(who).map((person) => [person.id, person.name] as const));
  return (await rowsOf(request, site, bearer, project)).map((row) => `${name.get(row.personId) ?? row.personId} ${row.allocationPercent ?? 'none'} ${row.role ?? 'no role'}`).sort();
};
const owners = async (request: APIRequestContext, site: Site, bearer: string) => {
  const name = new Map(Object.values(who).map((person) => [person.id, person.name] as const));
  return (await depsOf(request, site, bearer)).map((dep) => `${dep.title}: ${name.get(dep.ownerId ?? '') ?? 'no owner'}`).sort();
};
const AS_BUILT = ['Avery Hand 50 Lead', 'Blake Busy 70 no role'];
const OWNERS_AS_BUILT = ['Old approval: Avery Hand', 'Other thing: Blake Busy', 'Second contract: Avery Hand', 'Vendor contract: Avery Hand'];

const undo = async (page: Page): Promise<void> => {
  await page.getByTestId('toast-button-undo').last().click();
  await expect(page.getByTestId('toast-undone').last()).toBeVisible();
};
const rowOf = async (request: APIRequestContext, site: Site, bearer: string, person: Person, project = MAIN): Promise<Row> => (await rowsOf(request, site, bearer, project)).find((row) => row.personId === person.id) as Row;
const openFor = async (page: Page, row: Row): Promise<void> => {
  await page.getByTestId(`project-assignment-handover-${row.id}`).click();
  await expect(page.getByTestId('dialog-handover')).toBeVisible();
};
const receiver = (page: Page) => page.getByTestId('project-handover-receiver');
const result = (page: Page) => page.getByTestId('project-handover-result');
const save = (page: Page) => page.getByTestId('project-handoverform-save');
const move = (page: Page, key: string) => page.getByTestId(`project-handover-move-${key}`);

test.beforeAll(async ({ playwright, entrySite, bearer }) => {
  const request = await playwright.request.newContext();
  const headers = { authorization: `Bearer ${bearer}` };
  const add = <T = { id: string }>(path: string, body: Record<string, unknown>) => write<T>(request, entrySite, bearer, 'post', path, body);
  const have = async (path: string): Promise<boolean> => (await request.get(`${entrySite.api.baseUrl}/api/v1${path}`, { headers })).status() === 200;
  const listed = await read<Person[]>(request, entrySite, bearer, '/people');
  const person = async (name: string, body: Record<string, unknown>): Promise<Person> => listed.find((one) => one.name === name) ?? await add<Person>('/people', { name, ...body });
  const full = { kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }] };
  who.avery = await person('Avery Hand', full);
  who.blake = await person('Blake Busy', full);
  who.casey = await person('Casey Take', { kind: 'team', capacity: [{ from: '2026-01-01', percent: 80 }] });
  who.connie = await person('Connie Sult', { kind: 'consultant', capacity: [{ from: '2026-01-01', percent: 100 }] });
  who.sam = await person('Sam Holder', { kind: 'stakeholder' });
  who.indy = await person('Indy Away', { ...full, active: false });
  if (!(await have(MAIN))) {
    await add('/projects', { key: 'hand-main', title: 'Handover Main', startDate: '2026-12-07', lifecycle: 'active', sizeDays: 30 });
    await add(`${MAIN}/assignments`, { personId: who.avery.id, allocationPercent: 50, role: 'Lead' });
    await add(`${MAIN}/assignments`, { personId: who.blake.id, allocationPercent: 70 });
    await add(`${MAIN}/dependencies`, { type: 'decision', title: 'Vendor contract', ownerId: who.avery.id });
    await add(`${MAIN}/dependencies`, { type: 'decision', title: 'Second contract', ownerId: who.avery.id });
    await add(`${MAIN}/dependencies`, { type: 'decision', title: 'Old approval', ownerId: who.avery.id, status: 'resolved', resolvedOn: '2026-12-01' });
    await add(`${MAIN}/dependencies`, { type: 'decision', title: 'Other thing', ownerId: who.blake.id });
  }
  if (!(await have('/projects/hand-other'))) {
    await add('/projects', { key: 'hand-other', title: 'Handover Other', startDate: '2026-12-07', lifecycle: 'active', sizeDays: 60 });
    await add('/projects/hand-other/assignments', { personId: who.casey.id, allocationPercent: 100 });
  }
  if (!(await have(SPONSOR))) {
    await add('/projects', { key: 'hand-sponsor', title: 'Handover Sponsor', startDate: '2026-12-07', lifecycle: 'active', sizeDays: 10 });
    await add(`${SPONSOR}/assignments`, { personId: who.sam.id, allocationPercent: 40, role: 'Sponsor' });
    await add(`${SPONSOR}/assignments`, { personId: who.blake.id, allocationPercent: 20 });
  }
  if (!(await have('/projects/hand-closed'))) {
    await add('/projects', { key: 'hand-closed', title: 'Handover Closed', lifecycle: 'complete', startDate: '2026-11-02', sizeDays: 2, closure: { date: '2026-11-20' } });
    await add('/projects/hand-closed/assignments', { personId: who.avery.id, allocationPercent: 50 });
  }
  await request.dispose();
});

test('P09-AC-28 [e2e] hand over Avery\'s work on one project to Casey, who is not on it: the dialog names the allocation, the role and the open dependencies that move; the server\'s dry run names the End date change and the months Casey goes over; one change set gives Casey the allocation, the role and the dependencies and takes Avery off the project, at once and with no date; other projects are not touched; one Undo restores both people and the dependencies; no reason is asked', async ({ page, request, entrySite, bearer }) => {
  const avery = await rowOf(request, entrySite, bearer, who.avery as Person);
  const elsewhere = await people(request, entrySite, bearer, '/projects/hand-closed');
  await visit(page, entrySite, MAIN, 'project-ready');
  const sent = writesOf(page);
  await expect(page.getByRole('button', { name: 'Hand over the work of Avery Hand on the project' })).toBeVisible();
  await openFor(page, avery);
  await expect(receiver(page)).toBeFocused();
  await expect(page.getByTestId('project-handover-from')).toHaveText('From Avery Hand, on this project only.');
  await expect(page.getByTestId('project-handover-hint')).toContainText('Everything moves at once when you save: there is no date from which it counts.');
  await expect(save(page)).toBeDisabled();
  await expect(page.getByTestId('dialog-handover').locator('input')).toHaveCount(0); // no date and no reason to enter
  await receiver(page).selectOption({ label: 'Casey Take' });
  await expect(move(page, 'allocation')).toHaveText("Allocation: Casey Take gets Avery Hand's 50%.");
  await expect(move(page, 'role')).toHaveText('Role: Casey Take takes the role "Lead".');
  await expect(move(page, 'dependencies')).toHaveText('Dependencies: Casey Take becomes the owner of the 2 open dependencies Avery Hand owns on this project: "Vendor contract", "Second contract". 1 dependency that is resolved or superseded keeps Avery Hand as owner.');
  await expect(move(page, 'leaver')).toHaveText('Avery Hand is removed from this project, at once. Other projects are not touched.');
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  // Casey is available 80% where Avery is 100%: the project gets less work a day and ends later; the day itself is the server's
  await expect(page.getByTestId('project-handover-result-end')).toHaveText(/^End date \d+\/\d+\/2[67] → \d+\/\d+\/27\.$/);
  const load = page.getByTestId('project-handover-result-load'); // Blake's months change too: the project runs longer
  await expect(load).toHaveText(/^Total load changes for 3 people: /);
  await expect(load).toContainText(/Casey Take, Dec 2026 to \w+ 2027: most in \w+ 202[67], [\d.]+% → [\d.]+%/);
  await expect(load).toContainText(/Avery Hand, Dec 2026 to \w+ 2027: most in \w+ 202[67], [\d.]+% → 0%/);
  await expect(page.getByTestId('project-handover-result-over')).toHaveText(/^Casey Take would be over-allocated \(above 110%\) in Dec 2026.*\.$/);
  await expect(page.getByTestId('dialog-handover').getByText(/reason/i)).toHaveCount(0);
  expect(sent).toEqual([]);
  await save(page).click();
  await expect(page.getByTestId('toast-handover')).toContainText('Handed over from Avery Hand to Casey Take.');
  await expect(page.getByTestId('dialog-handover')).toHaveCount(0);
  expect(sent.map((one) => `${one.method} ${one.path}`)).toEqual(['POST /changes']);
  const body = sent[0]?.body as { reason?: string; previewHash?: string; operations: { op: string; entity: string; data?: Record<string, unknown> }[] };
  expect(body.reason).toBeUndefined();
  expect(typeof body.previewHash).toBe('string');
  expect(body.operations.map((one) => `${one.op} ${one.entity}`)).toEqual(['update assignments', 'update dependencies', 'update dependencies']);
  expect(body.operations[0]?.data).toEqual({ personId: (who.casey as Person).id }); // no date of any kind

  expect(await people(request, entrySite, bearer)).toEqual(['Blake Busy 70 no role', 'Casey Take 50 Lead']);
  expect(await owners(request, entrySite, bearer)).toEqual(['Old approval: Avery Hand', 'Other thing: Blake Busy', 'Second contract: Casey Take', 'Vendor contract: Casey Take']);
  expect(await people(request, entrySite, bearer, '/projects/hand-closed')).toEqual(elsewhere);
  await expect(page.getByTestId('project-people-table')).toContainText('Casey Take');
  await expect(page.getByTestId('project-people-table')).not.toContainText('Avery Hand');

  await undo(page);
  expect(await people(request, entrySite, bearer)).toEqual(AS_BUILT);
  expect(await owners(request, entrySite, bearer)).toEqual(OWNERS_AS_BUILT);
  await expect(page.getByTestId('project-people-table')).toContainText('Avery Hand');
});

test('OWN-D156-AC-03 [e2e] the action stands on each person\'s row of the Assignments section and of the Roadmap people panel, for the owner; a closed project has none; a viewer and a contributor see none and ask nothing', async ({ page, request, entrySite, bearer }) => {
  const rows = await rowsOf(request, entrySite, bearer);
  await visit(page, entrySite, MAIN, 'project-ready');
  for (const row of rows) await expect(page.getByTestId(`project-assignment-handover-${row.id}`)).toHaveText('Hand over…');

  await visit(page, entrySite, '/projects/hand-closed', 'project-ready');
  await expect(page.getByTestId('project-people-table')).toContainText('Avery Hand');
  await expect(page.locator('[data-testid^="project-assignment-handover-"]')).toHaveCount(0);
  const edits = page.locator('[data-testid^="project-assignment-edit-"]');
  await expect(edits).toHaveCount(1); // the other actions stay as they were
  const editPerson = page.getByTestId('project-assignmentform-edit-person');
  await edits.click(); // the Edit dialog does not send the planner to an action that is not there
  await expect(editPerson).toHaveText('Avery HandTo put someone else on the project, remove this person and add the other.');
  await page.getByTestId('project-assignmentform-edit-cancel').click();

  // the Roadmap people panel shares the dialogs: the same action, the same dialog, the same save
  const avery = rows.find((row) => row.personId === (who.avery as Person).id) as Row;
  await visit(page, entrySite, '/roadmap', 'roadmap-ready');
  const sent = writesOf(page);
  await page.getByTestId('roadmap-people-hand-main').click();
  await expect(page.getByTestId('roadmap-people-panel')).toBeVisible();
  await page.getByTestId(`roadmap-people-edit-${avery.id}`).click();
  await expect(editPerson).toHaveText('Avery HandTo put someone else in this person\'s place, use Hand over… on their row.');
  await page.getByTestId('project-assignmentform-edit-cancel').click();
  await page.getByTestId(`roadmap-people-handover-${avery.id}`).click();
  await expect(page.getByRole('dialog', { name: 'Hand over' })).toBeVisible();
  await receiver(page).selectOption({ label: 'Connie Sult (consultant)' });
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await save(page).click();
  await expect(page.getByTestId('toast-handover')).toContainText('Handed over from Avery Hand to Connie Sult.');
  await expect(page.getByTestId('roadmap-people-panel')).toContainText('Connie Sult');
  expect(sent.map((one) => `${one.method} ${one.path}`)).toEqual(['POST /changes']);
  expect(await people(request, entrySite, bearer)).toEqual(['Blake Busy 70 no role', 'Connie Sult 50 Lead']); // a consultant takes it as any member does
  await undo(page);
  expect(await people(request, entrySite, bearer)).toEqual(AS_BUILT);
  expect(await owners(request, entrySite, bearer)).toEqual(OWNERS_AS_BUILT);
  await expect(page.getByTestId('roadmap-people-panel')).toContainText('Avery Hand');

  for (const role of ['viewer', 'contributor']) {
    await page.unroute('**/api/v1/auth/session');
    await asRole(page, role);
    await visit(page, entrySite, MAIN, 'project-ready');
    const asked = writesOf(page);
    await expect(page.getByTestId('project-people-table'), role).toContainText('Avery Hand');
    await expect(page.locator('[data-testid^="project-assignment-handover-"]'), role).toHaveCount(0);
    expect(asked, role).toEqual([]);
  }
});

test('OWN-D156-AC-04 [e2e] the receiver is on the project already: the list marks them with the allocation now and after; the two allocations are added up, capped at 100%, and shown before the save; the save deletes the leaver\'s row and raises the receiver\'s; Undo restores both; the people offered are the active ones but the leaver', async ({ page, request, entrySite, bearer }) => {
  const avery = await rowOf(request, entrySite, bearer, who.avery as Person);
  await visit(page, entrySite, MAIN, 'project-ready');
  const sent = writesOf(page);
  await openFor(page, avery);
  await expect(receiver(page).locator('option')).toHaveText(['Choose…', 'Blake Busy (on this project: 70% now, 100% after)', 'Casey Take', 'Connie Sult (consultant)', 'Sam Holder (stakeholder)']); // not Avery, not the inactive Indy
  await receiver(page).selectOption({ value: (who.blake as Person).id });
  await expect(move(page, 'allocation')).toHaveText("Allocation: Avery Hand's 50% and Blake Busy's 70% make 120%. One person's allocation on a project is at most 100%, so Blake Busy gets 100%.");
  await expect(move(page, 'role')).toHaveText('Role: Blake Busy takes the role "Lead".');
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await expect(page.getByTestId('project-handover-result-end')).toHaveText(/^End date \d+\/\d+\/2[67] → \d+\/\d+\/2[67]\.$/); // 120% of work becomes 100%
  await save(page).click();
  await expect(page.getByTestId('toast-handover')).toContainText('Handed over from Avery Hand to Blake Busy.');
  const body = sent[0]?.body as { operations: { op: string; entity: string; id?: string; data?: Record<string, unknown> }[] };
  expect(body.operations.map((one) => `${one.op} ${one.entity}`)).toEqual(['delete assignments', 'update assignments', 'update dependencies', 'update dependencies']);
  expect(body.operations[1]?.data).toEqual({ allocationPercent: 100, role: 'Lead' });
  expect(await people(request, entrySite, bearer)).toEqual(['Blake Busy 100 Lead']);
  expect(await owners(request, entrySite, bearer)).toEqual(['Old approval: Avery Hand', 'Other thing: Blake Busy', 'Second contract: Blake Busy', 'Vendor contract: Blake Busy']);
  await undo(page);
  expect(await people(request, entrySite, bearer)).toEqual(AS_BUILT);
  expect(await owners(request, entrySite, bearer)).toEqual(OWNERS_AS_BUILT);
  expect((await rowOf(request, entrySite, bearer, who.avery as Person)).id).toBe(avery.id); // the row comes back as the record it was
});

test('OWN-D156-AC-05 [e2e] a stakeholder: as receiver the dialog says in a sentence that the project loses the work rate, with the End date change from the server under it, and the save is allowed; as leaver the role and the dependencies move and the dialog says that the allocation now counts; Undo restores each', async ({ page, request, entrySite, bearer }) => {
  const avery = await rowOf(request, entrySite, bearer, who.avery as Person);
  await visit(page, entrySite, MAIN, 'project-ready');
  await openFor(page, avery);
  await receiver(page).selectOption({ label: 'Sam Holder (stakeholder)' });
  await expect(page.getByTestId('project-handover-stakeholder')).toHaveText('Sam Holder is a stakeholder. A stakeholder has no capacity and carries no load, so the 50% is listed and counts for nothing. The lines below say what happens to the End date and the load.');
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await expect(page.getByTestId('project-handover-result-end')).toHaveText(/^End date \d+\/\d+\/2[67] → \d+\/\d+\/27\.$/); // Blake's 70% alone: later
  await expect(page.getByTestId('project-handover-result-load')).toContainText('Avery Hand');
  await expect(page.getByTestId('project-handover-result-load')).not.toContainText('Sam Holder'); // a stakeholder carries no load
  await save(page).click();
  await expect(page.getByTestId('toast-handover')).toContainText('Handed over from Avery Hand to Sam Holder.');
  expect(await people(request, entrySite, bearer)).toEqual(['Blake Busy 70 no role', 'Sam Holder 50 Lead']);
  await undo(page);
  expect(await people(request, entrySite, bearer)).toEqual(AS_BUILT);
  expect(await owners(request, entrySite, bearer)).toEqual(OWNERS_AS_BUILT);

  // the leaver is a stakeholder: their 40% counted for nothing and counts with a team member
  const sam = await rowOf(request, entrySite, bearer, who.sam as Person, SPONSOR);
  await visit(page, entrySite, SPONSOR, 'project-ready');
  await openFor(page, sam);
  await receiver(page).selectOption({ label: 'Casey Take' });
  await expect(move(page, 'role')).toHaveText('Role: Casey Take takes the role "Sponsor".');
  await expect(move(page, 'dependencies')).toHaveText('Dependencies: Sam Holder owns no open dependency of this project.');
  await expect(page.getByTestId('project-handover-stakeholder')).toHaveText("Sam Holder is a stakeholder, so their 40% counted for nothing. With Casey Take it counts, at the capacity Casey Take has. The lines below say what happens to the End date and the load.");
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await expect(page.getByTestId('project-handover-result-end')).toHaveText(/^End date \d+\/\d+\/2[67] → \d+\/\d+\/2[67]\.$/);
  await expect(page.getByTestId('project-handover-result-load')).toContainText('Casey Take');
  await save(page).click();
  await expect(page.getByTestId('toast-handover')).toContainText('Handed over from Sam Holder to Casey Take.');
  expect(await people(request, entrySite, bearer, SPONSOR)).toEqual(['Blake Busy 20 no role', 'Casey Take 40 Sponsor']);
  await undo(page);
  expect(await people(request, entrySite, bearer, SPONSOR)).toEqual(['Blake Busy 20 no role', 'Sam Holder 40 Sponsor']);
});

test('OWN-D156-AC-06 [e2e] nothing is saved without the server\'s answer: a dry run that failed is said and asked again; a project changed meanwhile saves nothing, is read again and previewed again; a 429 is waited out, on the dry run as on the save', async ({ page, request, entrySite, bearer }) => {
  const avery = await rowOf(request, entrySite, bearer, who.avery as Person);
  await visit(page, entrySite, MAIN, 'project-ready');
  const sent = writesOf(page);
  let previews = 0;
  let fail = true;
  await page.route('**/api/v1/changes/preview', async (route) => {
    previews += 1;
    if (fail) { await route.fulfill({ status: 500, contentType: 'application/problem+json', body: JSON.stringify({ type: 'about:blank', title: 'Error', status: 500, code: 'internal', detail: 'Synthetic failure.', instance: '/api/v1/changes/preview', requestId: 'req_synthetic' }) }); return; }
    await route.continue();
  });
  await openFor(page, avery);
  await receiver(page).selectOption({ label: 'Casey Take' });
  await expect(result(page)).toHaveAttribute('data-state', 'failed');
  await expect(result(page)).toContainText('What this does to the End date and the load could not be read. Nothing can be handed over until it is.');
  await expect(save(page)).toBeDisabled();
  fail = false;
  await page.getByTestId('project-handover-retry').click();
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await expect(save(page)).toBeEnabled();

  // Avery's allocation is changed by someone else after the preview
  const before = previews;
  await write(request, entrySite, bearer, 'patch', `/assignments/${avery.id}`, { allocationPercent: 40 }, avery.version);
  const refused = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/v1/changes' && response.request().method() === 'POST');
  await save(page).click();
  expect((await refused).status()).toBe(409);
  await expect(page.getByTestId('project-handoverform-error')).toHaveText('The project changed since this preview. Nothing was saved. It was read again: check what moves, then hand over again.');
  await expect(page.getByTestId('dialog-handover')).toBeVisible();
  await expect(receiver(page)).toHaveValue((who.casey as Person).id);
  expect(await people(request, entrySite, bearer)).toEqual(['Avery Hand 40 Lead', 'Blake Busy 70 no role']);
  await expect(move(page, 'allocation')).toHaveText("Allocation: Casey Take gets Avery Hand's 40%."); // judged against the project as it is now
  await expect.poll(() => previews).toBeGreaterThan(before);
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await expect(save(page)).toBeEnabled();

  // the dry run itself is refused once with a 429: said, and asked again by itself
  let held = 0;
  await page.route('**/api/v1/changes/preview', async (route) => {
    if (held > 0) { await route.fallback(); return; }
    held += 1;
    await route.fulfill({ ...problem(429, 'rate_limited'), headers: { 'retry-after': '2' } });
  });
  await receiver(page).selectOption({ label: 'Blake Busy (on this project: 70% now, 100% after)' });
  await expect(result(page)).toHaveAttribute('data-state', 'limited');
  await expect(result(page)).toHaveText('Too many requests in the last minute. This is asked again by itself, within a minute. Nothing can be handed over until it is answered.');
  await expect(save(page)).toBeDisabled();
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await expect(save(page)).toBeEnabled();
  await receiver(page).selectOption({ label: 'Casey Take' });
  await expect(result(page)).toHaveAttribute('data-state', 'ready');

  let limited = 0;
  await page.route('**/api/v1/changes', async (route) => {
    if (route.request().method() !== 'POST' || limited > 0) { await route.continue(); return; }
    limited += 1;
    await route.fulfill({ ...problem(429, 'rate_limited'), headers: { 'retry-after': '1' } });
  });
  await save(page).click();
  await expect(page.getByTestId('project-handoverform-retrying')).toBeVisible();
  await expect(page.getByTestId('toast-handover')).toContainText('Handed over from Avery Hand to Casey Take.');
  await page.unroute('**/api/v1/changes');
  await page.unroute('**/api/v1/changes/preview');
  expect(sent.filter((one) => one.path === '/changes')).toHaveLength(3); // refused as changed, refused as too many, saved
  expect(await people(request, entrySite, bearer)).toEqual(['Blake Busy 70 no role', 'Casey Take 40 Lead']);
  await undo(page);
  expect(await people(request, entrySite, bearer)).toEqual(['Avery Hand 40 Lead', 'Blake Busy 70 no role']);
  const now = await rowOf(request, entrySite, bearer, who.avery as Person);
  await write(request, entrySite, bearer, 'patch', `/assignments/${now.id}`, { allocationPercent: 50 }, now.version); // as built, for the tests that follow
  expect(await people(request, entrySite, bearer)).toEqual(AS_BUILT);
});

test('OWN-D156-AC-07 [e2e] by keyboard alone: Enter on the action opens the dialog with the keyboard on the list of people; a person is chosen by typing the first letter of the name; Tab reaches Cancel and Hand over; Enter saves and the focus goes back to the action of the row, which now belongs to the receiver; Esc asks before it drops a choice and gives the focus back to the action', async ({ page, request, entrySite, bearer }) => {
  const avery = await rowOf(request, entrySite, bearer, who.avery as Person);
  await visit(page, entrySite, MAIN, 'project-ready');
  const sent = writesOf(page);
  const button = page.getByTestId(`project-assignment-handover-${avery.id}`);
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(receiver(page)).toBeFocused();
  await page.keyboard.press('Escape'); // nothing chosen: it closes without a question
  await expect(page.getByTestId('dialog-handover')).toHaveCount(0);
  await expect(button).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(receiver(page)).toBeFocused();
  await receiver(page).press('c'); // type-ahead of the list: the first name that starts with C
  await expect(receiver(page)).toHaveValue((who.casey as Person).id);
  await page.keyboard.press('Escape');
  await discardEdit(page); // a choice asks first (OWN-D71)
  await expect(page.getByTestId('dialog-handover')).toHaveCount(0);
  await expect(button).toBeFocused();
  expect(sent).toEqual([]);

  await page.keyboard.press('Enter');
  await receiver(page).press('c');
  await expect(receiver(page)).toHaveValue((who.casey as Person).id);
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('project-handoverform-cancel')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(save(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('toast-handover')).toContainText('Handed over from Avery Hand to Casey Take.');
  await expect(button).toBeFocused(); // the row is the same record: it is Casey's now
  await expect(button).toHaveAccessibleName('Hand over the work of Casey Take on the project');
  expect(await people(request, entrySite, bearer)).toEqual(['Blake Busy 70 no role', 'Casey Take 50 Lead']);
  await undo(page);
  expect(await people(request, entrySite, bearer)).toEqual(AS_BUILT);
});

test('OWN-D156-AC-08 [e2e] axe and no sideways scroll at 1440, 900 and 390 px: the page with the action, the dialog empty, with a capped sum, with a stakeholder, and with a dry run that failed', async ({ page, request, entrySite, bearer }) => {
  const avery = await rowOf(request, entrySite, bearer, who.avery as Person);
  for (const [width, height] of [[1440, 900], [900, 800], [390, 800]] as const) {
    await page.setViewportSize({ width, height });
    await visit(page, entrySite, MAIN, 'project-ready');
    const check = async (what: string) => {
      await expectNoSeriousViolations(page, `${what} at ${width} px`);
      expect(await page.evaluate('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), `${what} at ${width} px`).toBe(true);
      for (const dialog of await page.locator('dialog[open]').all()) expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth), `${what} inside, at ${width} px`).toBe(true);
    };
    await check('the page with the action');
    await openFor(page, avery);
    await check('the empty dialog');
    await receiver(page).selectOption({ value: (who.blake as Person).id });
    await expect(result(page)).toHaveAttribute('data-state', 'ready');
    await check('a capped sum');
    await receiver(page).selectOption({ label: 'Sam Holder (stakeholder)' });
    await expect(result(page)).toHaveAttribute('data-state', 'ready');
    await check('a stakeholder');
    await page.route('**/api/v1/changes/preview', (route) => route.abort());
    await receiver(page).selectOption({ label: 'Casey Take' });
    await expect(result(page)).toHaveAttribute('data-state', 'failed');
    await check('a dry run that failed');
    await page.unroute('**/api/v1/changes/preview');
    await page.getByTestId('project-handoverform-cancel').click();
    await discardEdit(page);
  }
});

test('OWN-D166-AC-02 [e2e] the answer to the hand-over is lost and the page is read again meanwhile: the dialog keeps what it sent, does not say that nothing was saved, and the second try, with the same key and body, ends it with one hand-over and its Undo; no alert is shown on the way (AC-08)', async ({ page, request, entrySite, bearer }) => {
  const avery = await rowOf(request, entrySite, bearer, who.avery as Person);
  await visit(page, entrySite, MAIN, 'project-ready');
  // every alert that says Avery is gone, also one that stands for a moment while the dialog closes
  await page.evaluate(`window.seenGone = []; new MutationObserver(() => { const gone = document.querySelector('[data-testid="project-handover-gone"]'); if (gone) window.seenGone.push(gone.textContent); }).observe(document.body, { subtree: true, childList: true, characterData: true });`);
  const sent: { key: string | undefined; body: string | null }[] = [];
  let lose = 1;
  await page.route('**/api/v1/changes', async (route) => {
    sent.push({ key: route.request().headers()['idempotency-key'], body: route.request().postData() });
    if (lose === 0) { await route.continue(); return; }
    lose -= 1;
    await route.fetch();
    await route.abort('connectionreset');
  });
  await openFor(page, avery);
  await receiver(page).selectOption({ label: 'Casey Take' });
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await save(page).click();
  await expect(page.getByTestId('project-handoverform-error')).toContainText('it is not known whether this was saved');
  expect(await people(request, entrySite, bearer)).toEqual(['Blake Busy 70 no role', 'Casey Take 50 Lead']);
  // the page reads the project again when the planner comes back to the tab: Avery is off it by then
  const reread = page.waitForResponse((response) => new URL(response.url()).pathname === `/api/v1${MAIN}`);
  await page.evaluate(`document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('focus'));`);
  await reread;
  await expect(page.getByTestId(`project-assignment-handover-${avery.id}`)).toHaveAccessibleName(/Casey Take/);
  await expect(move(page, 'allocation')).toHaveText("Allocation: Casey Take gets Avery Hand's 50%.");
  await expect(save(page)).toBeEnabled();
  await save(page).click();
  await expect(page.getByTestId('toast-handover')).toContainText('Handed over from Avery Hand to Casey Take.');
  await expect(page.getByTestId('dialog-handover')).toHaveCount(0);
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual(sent[0]);
  expect(await page.evaluate('window.seenGone')).toEqual([]);
  await undo(page);
  expect(await people(request, entrySite, bearer)).toEqual(AS_BUILT);
  expect(await owners(request, entrySite, bearer)).toEqual(OWNERS_AS_BUILT);
  await page.unroute('**/api/v1/changes');
});

test('OWN-D166-AC-04 [e2e] everyone is read, not the first 50: a stakeholder who leaves and stands past the 50th in the list is known as one, and the last person of the list can take over (AC-09: the sentence is true on an event, which has entered dates)', async ({ page, request, entrySite, bearer }) => {
  const add = <T = { id: string }>(path: string, body: Record<string, unknown>) => write<T>(request, entrySite, bearer, 'post', path, body);
  await write(request, entrySite, bearer, 'post', '/changes', { operations: Array.from({ length: 60 }, (_, at) => ({ op: 'create', entity: 'people', data: { name: `Many ${String(at + 1).padStart(2, '0')}`, kind: 'team', capacity: [{ from: '2026-01-01', percent: 100, note: '' }] } })) });
  const zelda = await add('/people', { name: 'Zelda Holder', kind: 'stakeholder' });
  await add('/people', { name: 'Zora Last', kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }] });
  await add('/projects', { key: 'hand-event', title: 'Handover Event', type: 'event', startDate: '2027-03-01', finishDate: '2027-03-05', lifecycle: 'active' });
  await add('/projects/hand-event/assignments', { personId: zelda.id, allocationPercent: 40 });
  await visit(page, entrySite, '/projects/hand-event', 'project-ready');
  await openFor(page, (await rowsOf(request, entrySite, bearer, '/projects/hand-event'))[0] as Row);
  await receiver(page).selectOption({ label: 'Zora Last' });
  await expect(page.getByTestId('project-handover-stakeholder')).toHaveText('Zelda Holder is a stakeholder, so their 40% counted for nothing. With Zora Last it counts, at the capacity Zora Last has. The lines below say what happens to the End date and the load.');
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await expect(page.getByTestId('project-handover-result-end')).toHaveText('No End date moves.');
});

test('owner 2026-12-30 [e2e] a role from before the text rule: the dialog says before the save that it loses its hidden characters, the receiver gets it without them, and Undo brings it back letter by letter', async ({ page, request, entrySite, bearer }) => {
  await write(request, entrySite, bearer, 'post', '/projects', { key: 'hand-old', title: 'Handover Old', startDate: '2026-12-07', lifecycle: 'active', sizeDays: 5 });
  const row = await write<Row>(request, entrySite, bearer, 'post', '/projects/hand-old/assignments', { personId: who.avery?.id, allocationPercent: 20, role: 'Lead' });
  await write(request, entrySite, bearer, 'post', '/projects/hand-old/assignments', { personId: who.blake?.id, allocationPercent: 10 });
  const client = await new MongoClient(MONGO_URI, { serverSelectionTimeoutMS: 5_000 }).connect(); // no request can store such a text any more
  try {
    await client.db(entrySite.api.dbName).collection('assignments').updateOne({ _id: row.id as never }, { $set: { role: 'Le\u0085ad\u009b' } });
  } finally { await client.close(); }
  await visit(page, entrySite, '/projects/hand-old', 'project-ready');
  await openFor(page, row);
  const cut = page.getByTestId('project-handover-cut');
  await receiver(page).selectOption({ value: who.connie?.id ?? '' }); // the row goes over as it is
  await expect(move(page, 'role')).toBeVisible();
  await expect(cut).toHaveCount(0);
  await receiver(page).selectOption({ value: who.blake?.id ?? '' });
  await expect(cut).toHaveText('Hidden characters that cannot be saved are left out of the role. Every character you can see stays.');
  await expect(result(page)).toHaveAttribute('data-state', 'ready');
  await expectNoSeriousViolations(page, 'the hand-over with the line about hidden characters');
  await save(page).click();
  await expect(page.getByTestId('toast-handover')).toBeVisible();
  expect(await people(request, entrySite, bearer, '/projects/hand-old')).toEqual(['Blake Busy 30 Lead']);
  await undo(page);
  expect(await people(request, entrySite, bearer, '/projects/hand-old')).toEqual(['Avery Hand 20 Le\u0085ad\u009b', 'Blake Busy 10 no role']);
});

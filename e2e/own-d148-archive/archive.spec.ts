// OWN-D148 (2026-12-28): archive a project, from Settings, Projects. An archived project is listed there, marked "Archived", and on no other screen; the owner
// archives it through a dialog that says what leaves the plan with it and unarchives it with one press; both can be undone. The records are made through the
// API on a database of its own; the page does every archive and unarchive under test. Today of the site is Friday 2026-12-04. Synthetic names only.
import type { APIRequestContext, Page } from '@playwright/test';
import { asRole, entryTest, expect, expectNoSeriousViolations, problem, read, visit, write, writesOf } from '../support/entry.ts';
import type { Site } from '../support/entry.ts';

const test = entryTest('ar');
test.describe.configure({ mode: 'serial' });

interface Doc { id: string; key: string; title: string; version: number; archived?: boolean }
const PAGE = '/settings/projects';
const TITLE = 'Larch Platform';
const KEY = 'arc-larch';
const row = (page: Page, key: string) => page.getByTestId(`settings-project-${key}`);
const button = (page: Page, key: string, action: 'archive' | 'unarchive' | 'delete') => page.getByTestId(`settings-project-${key}-${action}`);
const form = (page: Page, part: string) => page.getByTestId(`project-archiveform-${part}`);
const dialog = (page: Page) => page.getByTestId('dialog-project-archive');
const main = (page: Page) => page.getByTestId('shell-main');
const listed = (page: Page) => page.getByTestId('settings-projects-table').locator('tbody tr').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-testid')?.replace('settings-project-', '')));
const ids: Record<string, string> = {};
let person = '';
let group = '';
let dependency = '';

/** Archive or unarchive through the API, as the owner's token, for the state a test starts from. */
async function set(request: APIRequestContext, site: Site, bearer: string, key: string, archived: boolean): Promise<void> {
  const id = ids[key] ?? '';
  const current = await request.get(`${site.api.baseUrl}/api/v1/projects/${id}?archived=include`, { headers: { authorization: `Bearer ${bearer}` } });
  const { data } = (await current.json()) as { data: Doc };
  if (data.archived === archived) return;
  const done = await request.post(`${site.api.baseUrl}/api/v1/projects/${id}/${archived ? 'archive' : 'unarchive'}`, { headers: { authorization: `Bearer ${bearer}`, 'if-match': `"${data.version}"` }, data: { reason: 'OWN-D148 e2e (synthetic)' } });
  expect(done.status(), await done.text()).toBe(200);
}

test.beforeAll(async ({ request, entrySite, bearer }) => {
  const add = <T = Doc>(path: string, body: Record<string, unknown>) => write<T>(request, entrySite, bearer, 'post', path, body);
  group = (await add('/groups', { name: 'Orchard' })).id;
  person = (await add('/people', { name: 'Avery Able', kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }] })).id;
  for (const body of [
    { key: KEY, title: TITLE, lifecycle: 'active', startDate: '2026-11-23', groupId: group, summary: 'The larch summary.' }, // under way today, so Home lists it
    { key: 'arc-maple', title: 'Maple Portal', lifecycle: 'active', startDate: '2026-12-07', sizeDays: 20 },
    { key: 'arc-plain', title: 'Plain Walk', lifecycle: 'proposed' },
    { key: 'arc-cedar', title: 'Cedar Closed', lifecycle: 'complete', startDate: '2026-11-02', sizeDays: 2, closure: { date: '2026-11-20' } },
  ]) ids[body.key] = (await add('/projects', body)).id;
  const live = await add(`/projects/${KEY}/milestones`, { name: 'Larch go-live', date: '2027-02-01' });
  await add(`/projects/${KEY}/tasks`, { name: 'Larch survey', effortDays: 10, milestoneId: live.id });
  await add(`/projects/${KEY}/tasks`, { name: 'Larch build', effortDays: 15 });
  await add(`/projects/${KEY}/waits`, { name: 'Larch vendor reply', startDate: '2027-01-11', days: 3 });
  await add(`/projects/${KEY}/assignments`, { personId: person, allocationPercent: 50 });
  await add('/projects/arc-maple/assignments', { personId: person, allocationPercent: 40 });
  // Maple waits on a milestone of Larch that is dated long after it is needed: it lands late while Larch is in the plan
  dependency = (await add('/projects/arc-maple/dependencies', { type: 'project', title: TITLE, target: { projectId: ids[KEY], milestoneId: live.id }, needBy: '2026-12-18' })).id;
});

test.describe('Archive a project (OWN-D148)', () => {
  test('OWN-D148-AC-11 [e2e] Settings, Projects by keyboard: the Archive dialog names the project and says what leaves the plan with it (what it holds, whose load changes, the dependency of another project that waits on it, by name); Cancel writes nothing; Archive is one write with If-Match; the project stays in the list marked Archived, with Unarchive and Delete, and the Show filter narrows the list', async ({ page, request, entrySite, bearer }) => {
    await set(request, entrySite, bearer, KEY, false);
    await visit(page, entrySite, PAGE, 'settings-ready');
    const sent = writesOf(page);
    expect(await listed(page)).toEqual(['arc-cedar', KEY, 'arc-maple', 'arc-plain']);
    await expect(page.getByTestId('settings-projects-table').getByRole('columnheader')).toHaveText(['Title', 'Key', 'Lifecycle', 'Group', 'Actions']);
    await expect(row(page, KEY).getByRole('cell')).toHaveText([TITLE, KEY, 'Active', 'Orchard', 'ArchiveDelete']);
    await expect(page.getByTestId('settings-projects-show')).toHaveCount(0); // nothing is archived: there is nothing to tell apart
    await expect(page.getByRole('button', { name: `Archive ${TITLE}` })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Archive Cedar Closed' })).toBeVisible(); // whatever the status

    await button(page, KEY, 'archive').focus();
    await page.keyboard.press('Enter');
    await expect(dialog(page)).toContainText(`Archive the project ${TITLE} (${KEY})?`);
    await expect(form(page, 'holds')).toHaveText('Archived with it: 2 tasks, 1 milestone, 1 wait and 1 person on it.');
    const effect = form(page, 'effect');
    await expect(effect).toContainText('It leaves the plan and every screen but this one: Home, Projects, the Roadmap, What if, Quarters, Goals, Load, Team, Dependencies, the search and its own page.');
    await expect(effect).toContainText('Its work no longer counts toward anyone’s load, and its dates and milestones leave the Roadmap, Quarters and the trackers.');
    await expect(effect).toContainText('Total load changes for 1 person: Avery Able');
    await expect(effect).toContainText('No other End date moves.');
    await expect(effect).toContainText(`1 open dependency of another project waits on it: Maple Portal ("${TITLE}"). It stays open and unresolved, and will point at a project that is no longer in the plan.`);
    await expect(dialog(page)).toContainText('Nothing is deleted or changed: the project and what it holds are kept as they are, and an owner can unarchive it here at any time.');
    await expect(form(page, 'cancel')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog(page)).toBeHidden();
    await expect(button(page, KEY, 'archive')).toBeFocused();
    expect(sent).toEqual([]);

    const { version } = await read<Doc>(request, entrySite, bearer, `/projects/${KEY}`);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab'); // from Cancel to Archive project
    await expect(form(page, 'confirm')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('toast-project-archive')).toContainText(`Project "${TITLE}" archived. It is listed in Settings, under Projects.`);
    await expect(dialog(page)).toBeHidden();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: 'POST', path: `/projects/${ids[KEY]}/archive`, ifMatch: `"${version}"`, body: {} });

    await expect(button(page, KEY, 'unarchive')).toBeFocused(); // the keyboard is where it was: on the button of the row, which now reads Unarchive
    // still listed here: marked, no longer a link, with Unarchive in place of Archive, and still with Delete
    await expect(page.getByTestId(`settings-project-${KEY}-archived`)).toHaveText('Archived');
    await expect(row(page, KEY).getByRole('cell')).toHaveText([`${TITLE} Archived`, KEY, 'Active', 'Orchard', 'UnarchiveDelete']);
    await expect(row(page, KEY).getByRole('link')).toHaveCount(0);
    await expect(button(page, KEY, 'archive')).toHaveCount(0);
    await expect(page.getByRole('button', { name: `Unarchive ${TITLE}` })).toBeVisible();
    await expect(page.getByRole('button', { name: `Delete ${TITLE}` })).toBeVisible();
    expect(await listed(page)).toEqual(['arc-cedar', KEY, 'arc-maple', 'arc-plain']);

    // the filter, by keyboard: all (the default), in the app, archived
    const show = page.getByTestId('settings-projects-show');
    await expect(page.getByLabel('Show')).toHaveValue('all');
    await expect(show.locator('option')).toHaveText(['All', 'In the app', 'Archived']);
    await expect(page.getByTestId('settings-projects-count')).toHaveText('4 projects');
    await show.focus();
    await show.selectOption('archived');
    expect(await listed(page)).toEqual([KEY]);
    await expect(page.getByTestId('settings-projects-count')).toHaveText('1 of 4 projects');
    await show.selectOption('app');
    expect(await listed(page)).toEqual(['arc-cedar', 'arc-maple', 'arc-plain']);
    await expect(page.getByTestId('settings-projects-count')).toHaveText('3 of 4 projects');
    await show.selectOption('all');
    expect(await listed(page)).toHaveLength(4);
  });

  test('OWN-D148-AC-12 [e2e] an archived project is on no other screen: Home, Projects (cards and table, closed ones shown), the Roadmap, Quarters, Goals, Load and the search have it while it is in the plan and not once it is archived; its own address is the not-found state, with one line more for a signed-in writer and nothing more for a viewer', async ({ page, request, entrySite, bearer }) => {
    const screens: { path: string; ready: string; has: boolean }[] = [
      { path: '/', ready: 'projects-ready', has: true }, { path: '/projects', ready: 'projects-ready', has: true }, { path: '/projects?view=table&closed=1', ready: 'projects-ready', has: true },
      { path: '/roadmap', ready: 'roadmap-ready', has: true }, { path: '/quarters', ready: 'quarters-ready', has: true }, { path: '/goals', ready: 'goals-ready', has: true },
      { path: '/dependencies', ready: 'deps-ready', has: true }, { path: '/workload', ready: 'load-ready', has: false }, { path: '/what-if', ready: 'whatif-ready', has: false },
    ];
    const search = async (): Promise<string> => {
      await visit(page, entrySite, '/search?q=larch', 'search-ready');
      await expect(page.getByTestId('search-ready')).toHaveAttribute('data-query', 'larch');
      return (await page.getByTestId('search-status').textContent()) ?? '';
    };
    const load = async (): Promise<string> => {
      await visit(page, entrySite, '/workload', 'load-ready');
      return (await page.getByTestId(`load-row-${person}`).innerText()).replace(/\s+/g, ' ');
    };

    // in the plan: the screens that name projects name it
    await set(request, entrySite, bearer, KEY, false);
    for (const screen of screens.filter((one) => one.has)) {
      await visit(page, entrySite, screen.path, screen.ready);
      await expect(main(page), screen.path).toContainText(TITLE);
    }
    expect(await search()).toMatch(/^\d+ results for "larch"$/);
    const loaded = await load();
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await expect(page.getByRole('heading', { level: 1 })).toContainText(TITLE);

    // archived: none of them does
    await set(request, entrySite, bearer, KEY, true);
    for (const screen of screens) {
      await visit(page, entrySite, screen.path, screen.ready);
      await expect(main(page), screen.path).not.toContainText(TITLE);
      await expect(main(page), screen.path).not.toContainText(KEY);
      await expect(main(page), screen.path).not.toContainText('Larch go-live');
    }
    expect(await search()).toBe('Nothing matches "larch".');
    const unloaded = await load();
    expect(unloaded).not.toBe(loaded); // half of Avery's time is free again
    await expect(page.getByTestId(`projects-card-link-${KEY}`)).toHaveCount(0);

    // its own address: the usual not-found state; a writer is told why, a viewer is not
    await page.goto(`${entrySite.api.baseUrl}/projects/${KEY}`);
    await expect(page.getByTestId('state-restricted-project')).toContainText('This doesn’t exist, or you don’t have access to it.'.replace(/’/g, "'"));
    await expect(page.getByTestId('project-archived-note')).toHaveText('This project is archived. An owner can unarchive it in Settings.');
    await expect(page.getByTestId('project-archived-note').getByRole('link', { name: 'Settings' })).toHaveAttribute('href', '/settings/projects');
    await expectNoSeriousViolations(page, 'the address of an archived project');
    await page.goto(`${entrySite.api.baseUrl}/projects/no-such-project`);
    await expect(page.getByTestId('state-restricted-project')).toBeVisible();
    await expect(page.getByTestId('project-archived-note')).toHaveCount(0);
    await asRole(page, 'viewer');
    await page.goto(`${entrySite.api.baseUrl}/projects/${KEY}`);
    await expect(page.getByTestId('state-restricted-project')).toBeVisible();
    await expect(page.getByTestId('project-archived-note')).toHaveCount(0);
    await page.unroute('**/api/v1/auth/session');
  });

  test('OWN-D148-AC-13 [e2e] a dependency of another project that waits on the archived project stays open and reads "Archived project", on the page of the project that waits and on Dependencies, where it no longer lands late; the picker of its Edit form keeps the target as "Archived project"', async ({ page, request, entrySite, bearer }) => {
    await set(request, entrySite, bearer, KEY, false);
    await visit(page, entrySite, '/dependencies', 'deps-ready');
    await expect(main(page)).toContainText(`Lands late for Maple Portal: ${TITLE} milestone 1 is due 2/1/27`);

    await set(request, entrySite, bearer, KEY, true);
    await visit(page, entrySite, '/dependencies', 'deps-ready');
    await expect(main(page)).toContainText('Archived project');
    await expect(main(page)).not.toContainText(TITLE);
    await expect(main(page)).not.toContainText('Lands late');
    await expect(main(page)).toContainText('Names a project the plan does not have');
    await expect(page.getByRole('button', { name: 'Edit dependency Archived project' })).toBeVisible();

    await visit(page, entrySite, '/projects/arc-maple', 'project-ready');
    await expect(page.getByTestId(`project-dependency-${dependency}-title`)).toHaveText('Archived project');
    await expect(page.getByTestId(`project-dependency-${dependency}-target`)).toHaveText('Archived project');
    await expect(main(page)).not.toContainText(TITLE);
    await page.getByTestId(`project-dependency-edit-${dependency}`).click();
    await expect(page.getByLabel('Target project')).toHaveValue('__archived');
    await expect(page.getByLabel('Target project').locator('option:checked')).toHaveText('Archived project');
    await expect(page.getByLabel('Target milestone')).toHaveCount(0);
    await page.keyboard.press('Escape');

    // unarchived: the same row names the project again
    await set(request, entrySite, bearer, KEY, false);
    await visit(page, entrySite, '/projects/arc-maple', 'project-ready');
    await expect(page.getByTestId(`project-dependency-${dependency}-title`)).toHaveText(TITLE);
    await expect(page.getByTestId(`project-dependency-${dependency}-target`)).toContainText(TITLE);
  });

  test('OWN-D148-AC-14 [e2e] Settings, Groups counts an archived project in all and not in plan, without a link when the group has nothing else, and the delete of the group is refused with the count and the words "Archived project"', async ({ page, request, entrySite, bearer }) => {
    await set(request, entrySite, bearer, KEY, false);
    await visit(page, entrySite, '/settings/groups', 'settings-ready');
    const count = page.getByTestId(`settings-group-${group}-projects`);
    await expect(count).toHaveText('1 in plan / 1 in all');
    await expect(count).toHaveAttribute('href', `/projects?group=${group}`);

    await set(request, entrySite, bearer, KEY, true);
    await visit(page, entrySite, '/settings/groups', 'settings-ready');
    await expect(count).toHaveText('0 in plan / 1 in all');
    await expect(count).not.toHaveAttribute('href', /./);
    await expect(page.getByTestId('settings-groups-intro')).toContainText('In all: closed and archived ones too; a group with any of them cannot be deleted.');
    await page.getByTestId(`settings-group-${group}-delete`).click();
    await page.getByTestId('settings-delete-confirm').click();
    await expect(page.getByTestId('settings-delete-used')).toContainText('1 project uses this group: Archived project. It was not deleted.');
    await expect(page.getByTestId('dialog-settings-delete')).not.toContainText(TITLE);
  });

  test('OWN-D148-AC-15 [e2e] Unarchive is one press and one write with If-Match; the project is back in the plan with everything it held and the End date it had; Undo of the unarchive archives it again and Redo brings it back; Undo of an archive brings the project back', async ({ page, request, entrySite, bearer }) => {
    await set(request, entrySite, bearer, KEY, false);
    const before = await read<{ schedule: { finish: string | null } | null }>(request, entrySite, bearer, `/plan/projects/${KEY}`);
    expect(before.schedule?.finish).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await set(request, entrySite, bearer, KEY, true);

    await visit(page, entrySite, PAGE, 'settings-ready');
    const sent = writesOf(page);
    const version = (await (await request.get(`${entrySite.api.baseUrl}/api/v1/projects/${ids[KEY]}?archived=include`, { headers: { authorization: `Bearer ${bearer}` } })).json() as { data: Doc }).data.version;
    await button(page, KEY, 'unarchive').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('toast-project-unarchive')).toContainText(`Project "${TITLE}" unarchived. It is back in the plan.`);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: 'POST', path: `/projects/${ids[KEY]}/unarchive`, ifMatch: `"${version}"`, body: {} });
    await expect(page.getByTestId(`settings-project-${KEY}-archived`)).toHaveCount(0);
    await expect(button(page, KEY, 'archive')).toBeFocused(); // the keyboard stays on the row
    await expect(page.getByTestId('settings-projects-show')).toHaveCount(0);

    // intact: the same End date, and the page with what it held
    const after = await read<{ schedule: { finish: string | null } | null }>(request, entrySite, bearer, `/plan/projects/${KEY}`);
    expect(after.schedule?.finish).toBe(before.schedule?.finish);
    await page.getByTestId(`settings-project-${KEY}-title`).click();
    await expect(page.getByTestId('project-ready')).toBeAttached();
    for (const text of [TITLE, 'Larch survey', 'Larch build', 'Larch go-live', 'Larch vendor reply', 'Avery Able']) await expect(main(page)).toContainText(text);

    // Undo of the unarchive, from its toast; then Redo
    await page.goBack();
    await expect(page.getByTestId('settings-ready')).toBeAttached();
    await page.getByTestId('toast-button-undo').click();
    await expect(page.getByTestId('toast-undone')).toContainText(`Undone: Project "${TITLE}" unarchived.`);
    await expect(page.getByTestId(`settings-project-${KEY}-archived`)).toHaveText('Archived');
    await page.getByTestId('toast-button-redo').click();
    await expect(page.getByTestId('toast-redone')).toContainText('Redone:');
    await expect(page.getByTestId(`settings-project-${KEY}-archived`)).toHaveCount(0);

    // Undo of an archive, with the keyboard shortcut
    await button(page, KEY, 'archive').click();
    await form(page, 'confirm').click();
    await expect(page.getByTestId('toast-project-archive')).toBeVisible();
    await expect(page.getByTestId(`settings-project-${KEY}-archived`)).toHaveText('Archived');
    await page.getByTestId('settings-projects-intro').focus();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(page.getByTestId('toast-undone')).toContainText(`Undone: Project "${TITLE}" archived.`);
    await expect(page.getByTestId(`settings-project-${KEY}-archived`)).toHaveCount(0);
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    expect((await read<Doc>(request, entrySite, bearer, `/projects/${KEY}`)).archived).toBe(false);
  });

  test('OWN-D148-AC-16 [e2e] only the owner has Archive and Unarchive: a planner, a contributor and a viewer read the list, the mark and the filter with no button; a refused archive, a project changed meanwhile and a refused unarchive change nothing and say so', async ({ page, request, entrySite, bearer }) => {
    await set(request, entrySite, bearer, KEY, true);
    await set(request, entrySite, bearer, 'arc-plain', false);
    for (const role of ['planner', 'contributor', 'viewer']) {
      await page.unroute('**/api/v1/auth/session');
      await asRole(page, role);
      await visit(page, entrySite, PAGE, 'settings-ready');
      await expect(row(page, 'arc-plain'), role).toBeVisible();
      await expect(page.getByTestId(`settings-project-${KEY}-archived`), role).toHaveText('Archived');
      await expect(page.getByTestId('settings-section-page').locator('button, input, textarea'), role).toHaveCount(0);
      await expect(page.getByTestId('settings-section-page').locator('select'), role).toHaveCount(1); // the Show filter writes nothing
      await expect(page.getByTestId('settings-projects-intro')).toContainText('Only the owner can archive, unarchive, delete or restore one.');
    }
    await page.unroute('**/api/v1/auth/session');

    // the server refuses (faked: the one signed-in user is the owner): the dialog says so and the row is as it was
    await visit(page, entrySite, PAGE, 'settings-ready');
    const target = `**/api/v1/projects/${ids['arc-plain']}/archive`;
    await page.route(target, (route) => route.fulfill(problem(403, 'forbidden')));
    await button(page, 'arc-plain', 'archive').click();
    await expect(form(page, 'holds')).toHaveText('It holds no tasks, milestones, people or dependencies.');
    await expect(form(page, 'effect')).toContainText('No open dependency of another project waits on it.');
    await form(page, 'confirm').click();
    await expect(form(page, 'error')).toContainText('Only the owner can archive a project. Nothing was changed.');
    await page.unroute(target);
    // changed meanwhile: nothing is archived, and the dialog is about the project as it is now
    const now = await read<Doc>(request, entrySite, bearer, '/projects/arc-plain');
    await write(request, entrySite, bearer, 'patch', '/projects/arc-plain', { title: 'Plain Walk Renamed' }, now.version);
    await form(page, 'confirm').click();
    await expect(form(page, 'error')).toContainText('Someone changed this project since you opened this. Nothing was archived.');
    await expect(dialog(page)).toContainText('Archive the project Plain Walk Renamed (arc-plain)?');
    await form(page, 'cancel').click();
    await expect(page.getByTestId('settings-project-arc-plain-archived')).toHaveCount(0);
    expect((await read<Doc>(request, entrySite, bearer, '/projects/arc-plain')).archived).toBe(false);

    // a refused unarchive: one line, and the row stays archived
    const back = `**/api/v1/projects/${ids[KEY]}/unarchive`;
    await page.route(back, (route) => route.fulfill(problem(422, 'validation', [{ source: 'body', path: '/operations/0/data/title', code: 'project.plan_name_duplicate', message: 'Another plan project has the same plan name.' }])));
    await button(page, KEY, 'unarchive').click();
    await expect(page.getByTestId('settings-error-quick')).toHaveText('Another project in the plan now has the same name. Rename that project, then unarchive this one.');
    await expect(page.getByTestId(`settings-project-${KEY}-archived`)).toHaveText('Archived');
    await page.unroute(back);
  });

  for (const width of [1440, 900, 390]) {
    test(`OWN-D148-AC-17 [e2e] axe and no sideways scroll of the page at ${width} px: the list with an archived project and the filter, the list narrowed to nothing, and the Archive dialog open`, async ({ page, request, entrySite, bearer }, info) => {
      await set(request, entrySite, bearer, KEY, true);
      await set(request, entrySite, bearer, 'arc-plain', false);
      await page.setViewportSize({ width, height: 900 });
      await visit(page, entrySite, PAGE, 'settings-ready');
      await expect(page.getByTestId(`settings-project-${KEY}-archived`)).toBeVisible();
      const check = async (name: string) => {
        expect(await page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth'), name).toBeLessThanOrEqual(0);
        await page.screenshot({ path: info.outputPath(`${name}-${width}.png`) });
        await expectNoSeriousViolations(page, `${name} at ${width} px`);
      };
      await check('list');
      await page.getByTestId('settings-projects-show').selectOption('archived');
      await expect(page.getByTestId('settings-projects-count')).toHaveText(/^1 of \d projects$/);
      await check('archived-only');
      await page.getByTestId('settings-projects-show').selectOption('all');
      await button(page, 'arc-plain', 'archive').click();
      await expect(form(page, 'effect')).toContainText('No other End date moves.');
      await check('dialog');
    });
  }

  test('OWN-D148-AC-18 [e2e] an archived project can be deleted from Settings, Projects: the dialog says it is already out of the plan; it is in Trash as an archived project, and Restore brings it back archived; with every project archived the filter "In the app" says so', async ({ page, request, entrySite, bearer }) => {
    await set(request, entrySite, bearer, KEY, true);
    await visit(page, entrySite, PAGE, 'settings-ready');
    await button(page, KEY, 'delete').click();
    await expect(page.getByTestId('dialog-project-delete')).toContainText(`Delete the project ${TITLE} (${KEY})?`);
    await expect(page.getByTestId('project-deleteform-holds')).toHaveText('Deleted with it: 2 tasks, 1 milestone, 1 wait and 1 person on it.');
    await expect(page.getByTestId('project-deleteform-effect')).toContainText('It is archived, so it is already out of the plan and loads no one. It leaves Settings, Projects too.');
    await page.getByTestId('project-deleteform-confirm').click();
    await expect(page.getByTestId('toast-project-delete')).toContainText(`Project "${TITLE}" deleted.`);
    await expect(row(page, KEY)).toHaveCount(0);

    await page.getByTestId('settings-link-trash').click();
    await expect(page.getByTestId(`settings-trash-${ids[KEY]}`).getByRole('cell')).toContainText([TITLE, 'Project (archived)']);
    await page.getByTestId(`settings-trash-${ids[KEY]}-restore`).click();
    await expect(page.getByTestId(`settings-trash-${ids[KEY]}`)).toHaveCount(0);
    await page.getByTestId('settings-link-projects').click();
    await expect(page.getByTestId(`settings-project-${KEY}-archived`)).toHaveText('Archived');
    await page.goto(`${entrySite.api.baseUrl}/projects/${KEY}`);
    await expect(page.getByTestId('project-archived-note')).toBeVisible();

    // every project archived
    for (const key of ['arc-maple', 'arc-plain', 'arc-cedar']) await set(request, entrySite, bearer, key, true);
    await visit(page, entrySite, PAGE, 'settings-ready');
    await page.getByTestId('settings-projects-show').selectOption('app');
    await expect(page.getByTestId('state-empty-settings')).toContainText('Every project is archived');
    await expect(page.getByTestId('settings-projects-count')).toHaveText('0 of 4 projects');
    await visit(page, entrySite, '/projects', 'projects-ready');
    await expect(main(page)).not.toContainText('Maple Portal');
    for (const key of ['arc-maple', 'arc-plain', 'arc-cedar']) await set(request, entrySite, bearer, key, false);
  });
});

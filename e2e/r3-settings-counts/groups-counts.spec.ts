// OWN-D146 (R3-SETTINGS): Settings, Groups says how many projects each group has, "N in plan / M in all". The records are made through the API on a
// database of its own; the numbers are compared with what the Projects screen and Settings, Projects show. Synthetic names only.
import type { Page } from '@playwright/test';
import { asRole, entryTest, expect, expectNoSeriousViolations, problem, read, visit, write, writesOf } from '../support/entry.ts';

const test = entryTest('gc');
test.describe.configure({ mode: 'serial' });

interface Doc { id: string; version: number }
const PAGE = '/settings/groups';
const LIST = '**/api/v1/projects?*';
const closure = { date: '2026-11-20' };
const ids: Record<'platform' | 'finished' | 'empty', string> = { platform: '', finished: '', empty: '' };
const count = (page: Page, group: keyof typeof ids) => page.getByTestId(`settings-group-${ids[group]}-projects`);
/** The keys of the projects the Projects screen shows as cards. */
const cards = async (page: Page) => (await page.locator('[data-testid^="projects-card-link-gc-"]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-testid')?.replace('projects-card-link-', '') ?? ''))).sort();

test.beforeAll(async ({ request, entrySite, bearer }) => {
  const add = (path: string, body: Record<string, unknown>) => write<Doc>(request, entrySite, bearer, 'post', path, body);
  ids.platform = (await add('/groups', { name: 'Platform' })).id;
  ids.finished = (await add('/groups', { name: 'Finished work' })).id;
  ids.empty = (await add('/groups', { name: 'Nothing yet' })).id;
  for (const body of [
    { key: 'gc-proposed', title: 'Alpha Proposed', lifecycle: 'proposed', groupId: ids.platform },
    { key: 'gc-active', title: 'Beta Active', lifecycle: 'active', startDate: '2026-12-07', sizeDays: 5, groupId: ids.platform },
    { key: 'gc-paused', title: 'Gamma Paused', lifecycle: 'paused', startDate: '2026-11-02', sizeDays: 5, groupId: ids.platform },
    { key: 'gc-event', title: 'Delta Event', type: 'event', lifecycle: 'active', startDate: '2026-12-14', finishDate: '2026-12-15', groupId: ids.platform },
    { key: 'gc-complete', title: 'Epsilon Complete', lifecycle: 'complete', startDate: '2026-11-02', sizeDays: 2, closure, groupId: ids.platform },
    { key: 'gc-cancelled', title: 'Zeta Cancelled', lifecycle: 'cancelled', closure, groupId: ids.finished },
    { key: 'gc-none', title: 'Eta Without a group', lifecycle: 'active' },
    { key: 'gc-gone', title: 'Theta Gone', lifecycle: 'active', groupId: ids.platform },
  ]) await add('/projects', body);
  const gone = await read<Doc>(request, entrySite, bearer, '/projects/gc-gone');
  const reason = encodeURIComponent('OWN-D146 e2e (synthetic)');
  expect((await request.delete(`${entrySite.api.baseUrl}/api/v1/projects/${gone.id}?reason=${reason}`, { headers: { authorization: `Bearer ${bearer}`, 'if-match': `"${gone.version}"` } })).status()).toBe(200);
});

test.describe('Project counts on Groups (OWN-D146)', () => {
  test('OWN-D146-AC-02 [e2e] the counts are those of the Projects screen for the group and of Settings, Projects; the link, by keyboard, lands on the Projects screen filtered to the group', async ({ page, entrySite }) => {
    await visit(page, entrySite, '/settings/projects', 'settings-ready');
    const all = await page.getByTestId('settings-projects-table').locator('tbody tr').filter({ has: page.getByRole('cell', { name: 'Platform', exact: true }) }).count();
    await page.getByTestId('settings-link-groups').click();
    await expect(page.getByTestId('settings-groups-table').getByRole('columnheader')).toHaveText(['Name', 'Description', 'Projects', 'Actions']);
    await expect(count(page, 'platform')).toHaveText(`4 in plan / ${all} in all`);
    expect(all).toBe(5); // the closed one too, not the deleted one
    await expect(count(page, 'platform')).toHaveAccessibleName('4 in plan / 5 in all, projects of Platform');
    await count(page, 'platform').focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(`/projects\\?group=${ids.platform}$`));
    await expect(page.getByTestId('projects-ready')).toBeAttached();
    expect(await cards(page)).toEqual(['gc-active', 'gc-event', 'gc-paused', 'gc-proposed']);
  });

  test('OWN-D146-AC-03 [e2e] a group with closed projects only: its link shows them, and its delete is refused for the number in all', async ({ page, entrySite }) => {
    await visit(page, entrySite, PAGE, 'settings-ready');
    await expect(count(page, 'finished')).toHaveText('0 in plan / 1 in all');
    await page.getByTestId(`settings-group-${ids.finished}-delete`).click();
    await page.getByTestId('settings-delete-confirm').click();
    await expect(page.getByTestId('settings-delete-used')).toContainText('1 project uses this group: gc-cancelled.');
    await page.getByTestId('settings-delete-cancel').click();
    await count(page, 'finished').click();
    await expect(page.getByTestId('projects-ready')).toBeAttached();
    await expect(page.getByTestId('projects-input-closed')).toBeChecked();
    expect(await cards(page)).toEqual(['gc-cancelled']);
  });

  test('OWN-D146-AC-04 [e2e] a group without projects says so with no link, and is deleted; a project closed meanwhile leaves "in plan" and stays "in all"', async ({ page, request, entrySite, bearer }) => {
    const spare = await write<Doc>(request, entrySite, bearer, 'post', '/groups', { name: 'Spare' });
    await visit(page, entrySite, PAGE, 'settings-ready');
    await expect(count(page, 'empty')).toHaveText('No projects');
    await expect(page.getByTestId(`settings-group-${ids.empty}`).getByRole('link')).toHaveCount(0);
    await expect(page.getByTestId(`settings-group-${spare.id}-projects`)).toHaveText('No projects');
    await page.getByTestId(`settings-group-${spare.id}-delete`).click();
    await page.getByTestId('settings-delete-confirm').click();
    await expect(page.getByTestId(`settings-group-${spare.id}`)).toHaveCount(0);

    const { version } = await read<Doc>(request, entrySite, bearer, '/projects/gc-paused');
    await write(request, entrySite, bearer, 'patch', '/projects/gc-paused', { lifecycle: 'complete', closure }, version);
    await visit(page, entrySite, PAGE, 'settings-ready');
    await expect(count(page, 'platform')).toHaveText('3 in plan / 5 in all');
  });

  test('OWN-D146-AC-05 [e2e] while the counts load, and when they fail, the groups stay on screen and can be changed; Try again brings the counts', async ({ page, entrySite }) => {
    let release = () => undefined as void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    let refuse = true;
    await page.route(LIST, async (route) => { if (!refuse) return route.fallback(); await held; return route.fulfill(problem(500, 'internal')); });
    await visit(page, entrySite, PAGE, 'settings-ready');
    await expect(count(page, 'platform')).toHaveText('Loading…');
    await expect(page.getByTestId(`settings-group-${ids.platform}-name`)).toHaveText('Platform');
    release();
    await expect(page.getByTestId('settings-groups-counts-error')).toContainText('The project counts could not be loaded.');
    await expect(count(page, 'empty')).toHaveText('Not available'); // not "No projects"
    const sent = writesOf(page);
    await page.getByTestId(`settings-group-${ids.empty}-archive`).click();
    await expect(page.getByTestId(`settings-group-${ids.empty}`)).toContainText('Archived');
    expect(sent).toHaveLength(1);
    await expect(page.getByTestId('settings-groups-counts-retry')).toBeVisible();
    refuse = false;
    await page.getByTestId('settings-groups-counts-retry').focus();
    await page.keyboard.press('Enter');
    await expect(count(page, 'platform')).toHaveText('3 in plan / 5 in all');
    await expect(page.getByTestId('settings-groups-counts-error')).toHaveCount(0);
    await expect(page.getByTestId('settings-groups-intro')).toBeFocused();
  });

  test('OWN-D146-AC-06 [e2e] a viewer reads the counts and has no control', async ({ page, entrySite }) => {
    await asRole(page, 'viewer');
    await visit(page, entrySite, PAGE, 'settings-ready');
    await expect(count(page, 'platform')).toHaveText('3 in plan / 5 in all');
    await expect(page.getByTestId('settings-section-page').locator('button, input, select, textarea')).toHaveCount(0);
    await count(page, 'platform').click();
    await expect(page).toHaveURL(new RegExp(`/projects\\?group=${ids.platform}$`));
  });

  for (const width of [1440, 900, 390]) {
    test(`OWN-D146-AC-07 [e2e] axe and no sideways scroll of the page at ${width} px`, async ({ page, entrySite }, info) => {
      await page.setViewportSize({ width, height: 900 });
      await visit(page, entrySite, PAGE, 'settings-ready');
      await expect(count(page, 'platform')).toHaveText('3 in plan / 5 in all');
      expect(await page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')).toBeLessThanOrEqual(0);
      await page.screenshot({ path: info.outputPath(`groups-${width}.png`) });
      await expectNoSeriousViolations(page, `Groups at ${width} px`);
    });
  }
});

// Owner 2026-12-30: sort and filter of the project table of What if. The plan is built through the API; nothing is saved here. Today of the site is Friday
// 2026-12-04. Four projects have an End date and Dana has none. A file and a plan of its own: `whatif.spec.ts` changes its plan. Synthetic names only.
import type { Page } from '@playwright/test';
import { entryTest, expect, expectNoSeriousViolations, read, visit, write, writesOf } from '../support/entry.ts';
import type { Site } from '../support/entry.ts';

const test = entryTest('wt');
test.describe.configure({ mode: 'serial' }); // one plan, built once

interface Doc { id: string; key: string }
let avery: Doc;
let platform: Doc;
let goal: Doc;
let inPlanOrder: string[];

const field = (page: Page, key: string) => page.getByTestId(`whatif-start-${key}`);
const settled = (page: Page) => expect(page.getByTestId('whatif-result')).toHaveAttribute('data-state', 'ready');
/** After the last what-if start is gone there is no answer to wait for. */
const settledOrNone = (page: Page) => expect(page.getByTestId('whatif-result')).toHaveAttribute('data-state', /^(none|ready)$/);
const open = (page: Page, site: Site, query = '') => visit(page, site, `/what-if${query}`, 'whatif-ready');
const keys = (page: Page) => page.locator('[data-testid^="whatif-row-"]').evaluateAll((rows) => rows.map((row) => (row.getAttribute('data-testid') ?? '').replace('whatif-row-', '')));
const order = (page: Page, expected: readonly string[]) => expect.poll(() => keys(page)).toEqual(expected);
const heading = (page: Page, name: string) => page.getByTestId('whatif-table-projects').getByRole('columnheader', { name, exact: true });
const search = (page: Page) => new URL(page.url()).searchParams;
async function choose(page: Page, key: string, text: string): Promise<void> {
  await field(page, key).fill(text);
  await field(page, key).press('Enter');
}
async function pick(page: Page, menu: string, option: string): Promise<void> {
  await page.getByTestId(`filter-button-${menu}`).click();
  await page.getByTestId(`filter-option-${menu}-${option}`).click();
  await page.keyboard.press('Escape');
}

test.beforeAll(async ({ playwright, entrySite, bearer }) => {
  const request = await playwright.request.newContext();
  const add = (path: string, body: Record<string, unknown>) => write<Doc>(request, entrySite, bearer, 'post', path, body);
  const capacity = [{ from: '2026-01-01', percent: 100 }];
  avery = await add('/people', { name: 'Avery Sample', kind: 'team', capacity });
  const blake = await add('/people', { name: 'Blake Sample', kind: 'team', capacity });
  platform = await add('/groups', { name: 'Platform' });
  const apps = await add('/groups', { name: 'apps' });
  goal = await add('/goals', { name: 'Fewer steps', outcome: 'Less to do.', color: '#2563eb' });
  await add('/projects', { key: 'carol', title: 'Carol Forms', startDate: '2027-03-01', sizeDays: 20, lifecycle: 'active', groupId: apps.id });
  await add('/projects', { key: 'alpha', title: 'Alpha Move', startDate: '2027-01-04', sizeDays: 20, lifecycle: 'active', groupId: platform.id, goalIds: [goal.id] });
  await add('/projects', { key: 'dana', title: 'Dana Unsized', lifecycle: 'active' });
  await add('/projects', { key: 'bravo', title: 'bravo Paint', startDate: '2027-05-03', sizeDays: 20, lifecycle: 'active', groupId: platform.id });
  await add('/projects', { key: 'erin', title: 'Erin Idea', startDate: '2027-02-01', sizeDays: 3, lifecycle: 'proposed' });
  for (const key of ['alpha', 'bravo']) await add(`/projects/${key}/assignments`, { personId: avery.id, allocationPercent: 70 });
  for (const key of ['carol', 'erin']) await add(`/projects/${key}/assignments`, { personId: blake.id, allocationPercent: 50 });
  inPlanOrder = (await read<{ key: string }[]>(request, entrySite, bearer, '/plan/projects')).map((row) => row.key);
  await request.dispose();
});

test.describe('the project table of What if', () => {
  test('owner 2026-12-30 [e2e] every column sorts by its heading, up, down and back to the plan order; text by the alphabet, dates by the day with none last, the what-if columns by the what-if values; the sort is in the URL and survives a reload', async ({ page, entrySite }) => {
    await open(page, entrySite);
    const sent = writesOf(page);
    await order(page, inPlanOrder);
    await expect(page.getByTestId('whatif-table-projects').locator('th[aria-sort="none"]')).toHaveCount(7);
    await choose(page, 'alpha', '4/5/27'); // later than Carol's
    await choose(page, 'bravo', '1/11/27'); // the first of all
    await settled(page);

    const both = async (name: string, key: string, up: string[], down: string[]): Promise<void> => {
      await heading(page, name).getByRole('button').click();
      await expect(heading(page, name)).toHaveAttribute('aria-sort', 'ascending');
      await order(page, up);
      expect(search(page).get('sort')).toBe(key);
      await heading(page, name).getByRole('button').click();
      await expect(heading(page, name)).toHaveAttribute('aria-sort', 'descending');
      await order(page, down);
      expect(search(page).get('sort')).toBe(`-${key}`);
    };
    const among = (...some: string[]) => inPlanOrder.filter((key) => some.includes(key)); // equal values stay in plan order
    await both('Project', 'project', ['alpha', 'bravo', 'carol', 'dana', 'erin'], ['erin', 'dana', 'carol', 'bravo', 'alpha']);
    await both('Group', 'group', ['carol', ...among('alpha', 'bravo'), ...among('dana', 'erin')], [...among('alpha', 'bravo'), 'carol', ...among('dana', 'erin')]);
    await both('Start now', 'start', ['alpha', 'erin', 'carol', 'bravo', 'dana'], ['bravo', 'carol', 'erin', 'alpha', 'dana']);
    await both('What-if start', 'whatif', ['bravo', 'erin', 'carol', 'alpha', 'dana'], ['alpha', 'carol', 'erin', 'bravo', 'dana']);
    await both('End now', 'end', ['erin', 'alpha', 'carol', 'bravo', 'dana'], ['bravo', 'carol', 'alpha', 'erin', 'dana']);
    await both('What-if End', 'whatifEnd', ['erin', 'bravo', 'carol', 'alpha', 'dana'], ['alpha', 'carol', 'bravo', 'erin', 'dana']);
    await both('Difference', 'difference', ['bravo', ...among('carol', 'dana', 'erin'), 'alpha'], ['alpha', ...among('carol', 'dana', 'erin'), 'bravo']);
    await expect(page.getByTestId('whatif-difference-alpha')).toContainText('later');
    await expect(page.getByTestId('whatif-difference-bravo')).toContainText('earlier');

    await page.reload();
    await expect(page.getByTestId('whatif-ready')).toBeAttached();
    await settled(page);
    await expect(heading(page, 'Difference')).toHaveAttribute('aria-sort', 'descending');
    await order(page, ['alpha', ...among('carol', 'dana', 'erin'), 'bravo']);
    await heading(page, 'Difference').getByRole('button').click();
    await order(page, inPlanOrder);
    expect(search(page).has('sort')).toBe(false);
    expect(sent).toEqual([]);
  });

  test('owner 2026-12-30 [e2e] a row is put in its place when its start is entered, with its field, and never while one is typed: an answer that comes meanwhile waits, a press that leaves the field lands, and text that is no date stays with its row', async ({ page, entrySite }) => {
    await open(page, entrySite, '?sort=whatif');
    await order(page, ['alpha', 'erin', 'carol', 'bravo', 'dana']);
    await field(page, 'alpha').fill('6/7/27');
    await order(page, ['alpha', 'erin', 'carol', 'bravo', 'dana']); // typed, not entered
    await field(page, 'alpha').press('Enter');
    await order(page, ['erin', 'carol', 'bravo', 'alpha', 'dana']);
    await expect(field(page, 'alpha')).toBeFocused();
    await expect(field(page, 'alpha')).toHaveValue('6/7/27');
    await expect(field(page, 'alpha')).toBeInViewport();

    // sorted by the What-if End, the answer to Alpha's start would move it from under the planner who types in the next row
    await page.getByTestId('whatif-reset-alpha').click();
    await settledOrNone(page);
    await heading(page, 'What-if End').getByRole('button').click();
    await order(page, ['erin', 'alpha', 'carol', 'bravo', 'dana']);
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    await page.route('**/api/v1/changes/preview*', async (route) => { await gate; await route.continue(); });
    await choose(page, 'alpha', '6/7/27');
    await field(page, 'carol').click();
    await field(page, 'carol').fill('3/');
    release();
    await settled(page);
    await expect(page.getByTestId('whatif-difference-alpha')).toContainText('later'); // the answer is on screen
    await order(page, ['erin', 'alpha', 'carol', 'bravo', 'dana']);
    await page.keyboard.type('8/27');
    await expect(field(page, 'carol')).toHaveValue('3/8/27');
    await expect(field(page, 'carol')).toBeFocused();
    await page.keyboard.press('Enter');
    await order(page, ['erin', 'carol', 'bravo', 'alpha', 'dana']);
    await page.unroute('**/api/v1/changes/preview*');

    // the press that leaves a typed field enters it; the button pressed is still there for the click
    await heading(page, 'What-if start').getByRole('button').click();
    await order(page, ['erin', 'carol', 'bravo', 'alpha', 'dana']);
    await field(page, 'erin').fill('7/6/27');
    await page.getByTestId('whatif-start-carol-calendar').click();
    await expect(page.getByTestId('whatif-start-carol-calendar-panel')).toBeVisible();
    await order(page, ['carol', 'bravo', 'alpha', 'erin', 'dana']);
    await page.keyboard.press('Escape');

    // no date: the text stays in its row, says so, and the headings still sort
    await field(page, 'bravo').fill('soon');
    await heading(page, 'Project').getByRole('button').click();
    await order(page, ['alpha', 'bravo', 'carol', 'dana', 'erin']);
    await expect(field(page, 'bravo')).toHaveValue('soon');
    await expect(page.getByTestId('whatif-error-bravo')).toBeVisible();
  });

  test('owner 2026-12-30 [e2e] the filters of Projects hide rows and nothing else: a hidden row keeps its what-if start, the figures and the load stay as they were, and the page says how many changes are hidden; the filters are in the URL, as chips, counted, and Clear all keeps the sort', async ({ page, entrySite }) => {
    await open(page, entrySite, '?sort=-project');
    await choose(page, 'carol', '1/4/27');
    await choose(page, 'alpha', '1/18/27');
    await settled(page);
    const effects = await page.getByTestId('whatif-effects').innerText();
    const load = await page.getByTestId('whatif-load-table').innerText();
    const same = async (): Promise<void> => {
      expect(await page.getByTestId('whatif-effects').innerText()).toBe(effects);
      expect(await page.getByTestId('whatif-load-table').innerText()).toBe(load);
    };
    await expect(page.getByTestId('filter-count')).toHaveText('5 projects');

    await pick(page, 'group', platform.id);
    await order(page, ['bravo', 'alpha']);
    await expect(page.getByTestId('filter-count')).toHaveText('2 of 5 projects');
    await expect(page.getByTestId(`filter-chip-group-${platform.id}`)).toContainText('Group: Platform');
    await expect(page.getByTestId('whatif-banner-count')).toHaveText('2 what-if changes not saved. 1 is hidden by the filter. Hidden changes still count in the load and are applied too.');
    await same();
    await pick(page, 'goal', goal.id);
    await order(page, ['alpha']);
    await page.reload();
    await expect(page.getByTestId('whatif-ready')).toBeAttached();
    await settled(page);
    await order(page, ['alpha']);
    await expect(page.getByTestId(`filter-chip-goal-${goal.id}`)).toContainText('Goal: Fewer steps');
    await same();
    await page.goBack(); // each filter is a step of its own
    await order(page, ['bravo', 'alpha']);

    await page.getByTestId('filter-button-clear').click();
    await order(page, ['erin', 'dana', 'carol', 'bravo', 'alpha']);
    expect([...search(page).entries()]).toEqual([['sort', '-project']]);
    await expect(field(page, 'carol')).toHaveValue('1/4/27');
    await expect(page.getByTestId('whatif-banner-count')).toHaveText('2 what-if changes not saved.');

    await pick(page, 'person', avery.id);
    await order(page, ['bravo', 'alpha']);
    await page.getByTestId(`filter-chip-person-${avery.id}`).getByRole('button').click();
    await pick(page, 'lifecycle', 'active'); // off: what is proposed or paused is left
    await order(page, ['erin']);
    await expect(page.getByTestId('whatif-banner-count')).toContainText('2 are hidden by the filter.');
    await page.getByTestId('filter-button-clear').click();
    await page.getByTestId('filter-input-q').fill('paint');
    await order(page, ['bravo']);
    expect(search(page).get('q')).toBe('paint');

    // a link with a closed lifecycle: this table has none, and the plan is not asked for one
    await open(page, entrySite, '?lifecycle=complete');
    await expect(page.getByTestId('state-filtered-empty-whatif')).toContainText('No projects match the filters.');
    await page.getByTestId('state-filtered-empty-whatif').getByRole('button').first().click();
    await order(page, inPlanOrder);
    await same();
  });

  test('owner 2026-12-30 [e2e] "Changed by the what-if only" leaves the rows with a what-if start; a row whose start is reset or not entered yet stays until its field is left; with none changed the page says so, and Clear all brings the rows back', async ({ page, entrySite }) => {
    await open(page, entrySite, '?changed=1');
    await expect(page.getByTestId('state-filtered-empty-whatif')).toContainText('Changed by the what-if only');
    await expect(page.getByTestId('filter-count')).toHaveText('0 of 5 projects');
    await page.getByTestId('filter-button-clear').click();
    await expect(page.getByTestId('whatif-input-changed')).not.toBeChecked();
    expect(search(page).has('changed')).toBe(false);
    await choose(page, 'alpha', '1/18/27');
    await choose(page, 'erin', '2/8/27');
    await settled(page);
    await page.getByTestId('whatif-input-changed').click();
    await expect(page.getByTestId('whatif-input-changed')).toBeChecked();
    await order(page, inPlanOrder.filter((key) => ['alpha', 'erin'].includes(key)));
    await expect(page.getByTestId('filter-count')).toHaveText('2 of 5 projects');
    await expect(page.getByTestId('whatif-banner-count')).toHaveText('2 what-if changes not saved.');
    expect(search(page).get('changed')).toBe('1');

    await page.getByTestId('whatif-reset-erin').click();
    await expect(page.getByTestId('whatif-banner-count')).toHaveText('1 what-if change not saved.');
    await expect(field(page, 'erin')).toBeFocused(); // still here: the focus is in it
    await field(page, 'erin').fill('soon');
    await field(page, 'alpha').click();
    await expect(field(page, 'erin')).toHaveValue('soon'); // not entered yet, so it stays
    await field(page, 'erin').press('Escape');
    await field(page, 'alpha').click();
    await order(page, ['alpha']);
    await page.getByTestId('filter-chip-changed').getByRole('button').click();
    await order(page, inPlanOrder);
  });

  test('owner 2026-12-30 [e2e] keyboard only: sort by a heading, tick the changed-only box and take its chip off; axe and no sideways scroll of the page at 1440, 900 and 390 px, sorted and filtered', async ({ page, entrySite }) => {
    await open(page, entrySite);
    await heading(page, 'What-if start').getByRole('button').focus();
    await page.keyboard.press('Enter');
    await expect(heading(page, 'What-if start')).toHaveAttribute('aria-sort', 'ascending');
    await expect(heading(page, 'What-if start').getByRole('button')).toBeFocused();
    await page.keyboard.press('Space');
    await expect(heading(page, 'What-if start')).toHaveAttribute('aria-sort', 'descending');
    await order(page, ['bravo', 'carol', 'erin', 'alpha', 'dana']);
    await field(page, 'alpha').focus();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('6/7/27');
    await page.keyboard.press('Enter');
    await order(page, ['alpha', 'bravo', 'carol', 'erin', 'dana']);
    await expect(field(page, 'alpha')).toBeFocused();
    await settled(page);
    await page.getByTestId('whatif-input-changed').focus();
    await page.keyboard.press('Space');
    await order(page, ['alpha']);
    for (const [width, height] of [[1440, 900], [900, 800], [390, 800]] as const) {
      await page.setViewportSize({ width, height });
      await expectNoSeriousViolations(page, `the filtered table at ${width}px`);
      expect(await page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth'), `${width}`).toBeLessThanOrEqual(0);
    }
    await page.getByTestId('filter-chip-changed').getByRole('button').focus();
    await page.keyboard.press('Enter');
    await order(page, ['alpha', 'bravo', 'carol', 'erin', 'dana']);
  });
});

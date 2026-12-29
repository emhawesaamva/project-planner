// OWN-D100 to OWN-D108 and OWN-D117 (2026-12-26): Home at `/`, first in the rail, a Projects screen of its own: ungrouped, a View select, and cards that keep Goal,
// Group and the People rate inside. The plan is built through the API on a database of its own. Today of the site is Friday 2026-12-04, so the
// View periods end on 12/4 (Now), Sun 12/6 (week), Sun 12/13 (sprint) and 12/31 (month). Synthetic names only.
import type { Locator, Page } from '@playwright/test';
import { entryTest, expect, expectNoSeriousViolations, visit, write } from '../support/entry.ts';

const test = entryTest('hm');
test.describe.configure({ mode: 'serial' });

const MAIN = 'home-main';
const LATE = 'home-late';
const PLAIN = 'home-plain';
const LONG = 'Collect every last requirement of the synthetic feed and of each of the other feeds that depend on it, one by one'; // 120 characters at most
// what each View lists, in the page's order (start date, then key)
const NOW = [MAIN, LATE, PLAIN];
const WEEK = [...NOW, 'home-saturday', 'home-week-end'];
const SPRINT = [...WEEK, 'home-sprint-end'];
const MONTH = [...SPRINT, 'home-after-sprint', 'home-month-end'];

const period = (page: Page) => page.getByTestId('projects-select-period');
const groupBy = (page: Page) => page.getByTestId('projects-select-groupby');
const front = (page: Page, key: string) => page.getByTestId(`projects-card-chips-${key}`);
const body = (page: Page, key: string) => page.getByTestId(`projects-card-body-${key}`);
const section = (page: Page, key: string, name: string) => page.getByTestId(`projects-peek-${name}-${key}`);
const item = (page: Page, key: string, name: string, text: string) => section(page, key, name).getByRole('listitem').filter({ hasText: text });
const keys = (page: Page, prefix: string): Promise<string[]> => page.locator(`[data-testid^="${prefix}"]`).evaluateAll((nodes, p) => nodes.map((node) => (node.getAttribute('data-testid') ?? '').slice(p.length)), prefix);
const cards = (page: Page) => keys(page, 'projects-card-link-');

/** The text on the screen: without what only a screen reader gets. */
interface Copy { querySelectorAll(selector: string): Iterable<{ remove(): void }>; textContent: string | null }
const seen = (locator: Locator): Promise<string> => locator.evaluate((node) => {
  const copy = (node as unknown as { cloneNode(deep: boolean): Copy }).cloneNode(true);
  for (const hidden of copy.querySelectorAll('.sr-only')) hidden.remove();
  return (copy.textContent ?? '').replace(/\s+/g, ' ').trim();
});
interface Box { scrollWidth: number; clientWidth: number; clientHeight: number }
const box = (locator: Locator): Promise<Box> => locator.evaluate((node) => { const { scrollWidth, clientWidth, clientHeight } = node as unknown as Box; return { scrollWidth, clientWidth, clientHeight }; });

test.beforeAll(async ({ request, entrySite, bearer }) => {
  const add = <T = { id: string }>(path: string, data: Record<string, unknown>) => write<T>(request, entrySite, bearer, 'post', path, data);
  const goal = await add('/goals', { name: 'Modernise', outcome: 'Fewer legacy systems.', color: '#1f6feb' });
  const group = await add('/groups', { name: 'Platform' });
  const person = await add('/people', { name: 'Avery Able', kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }] });

  await add('/projects', { key: MAIN, title: 'Home Main', startDate: '2026-11-23', lifecycle: 'active', goalIds: [goal.id], groupId: group.id });
  await add(`/projects/${MAIN}/assignments`, { personId: person.id, allocationPercent: 50 });
  const kickoff = await add(`/projects/${MAIN}/milestones`, { name: 'Kickoff', date: '2026-11-25', status: 'done' });
  const build = await add(`/projects/${MAIN}/milestones`, { name: 'Build' }); // no date: calculated
  await add(`/projects/${MAIN}/tasks`, { name: 'Prepare', milestoneId: kickoff.id, effortDays: 3, status: 'done' });
  await add(`/projects/${MAIN}/tasks`, { name: 'Make it', milestoneId: build.id, effortDays: 5 });
  await add(`/projects/${MAIN}/tasks`, { name: LONG, milestoneId: build.id, effortDays: 1, status: 'in-progress' });
  await add(`/projects/${MAIN}/dependencies`, { type: 'decision', title: 'Budget approved', milestoneId: build.id, needBy: '2026-12-10' });

  await add('/projects', { key: LATE, title: 'Home Late', startDate: '2026-11-24', lifecycle: 'active' });
  await add(`/projects/${LATE}/milestones`, { name: 'Overdue one', date: '2026-12-01' });

  await add(`/projects/${LATE}/milestones`, { name: 'Filing', kind: 'deadline', deadlineType: 'hard', date: '2026-11-27', status: 'done' });

  // under way with no End date (no one allocated), no milestone, group or goal
  await add('/projects', { key: PLAIN, title: 'Home Plain', startDate: '2026-11-30', lifecycle: 'active' });
  const starts = (key: string, startDate: string) => add('/projects', { key, title: key, startDate, lifecycle: 'active' });
  await starts('home-saturday', '2026-12-05');
  await starts('home-week-end', '2026-12-06');
  await starts('home-sprint-end', '2026-12-13');
  await starts('home-after-sprint', '2026-12-14');
  await starts('home-month-end', '2026-12-31');
  // never on Home
  await starts('home-next-month', '2027-01-01');
  await add('/projects', { key: 'home-undated', title: 'Home Undated', lifecycle: 'active' });
  await add('/projects', { key: 'home-over', title: 'Home Over', type: 'event', startDate: '2026-11-02', finishDate: '2026-12-03', lifecycle: 'active' });
  await add('/projects', { key: 'home-closed', title: 'Home Closed', startDate: '2026-11-02', sizeDays: 5, lifecycle: 'complete', closure: { date: '2026-12-01', outcome: 'Delivered.' } });
});

test.describe('Home (OWN-D100 to OWN-D108)', () => {
  test('OWN-D100 [e2e] Home is `/` and first in the rail and in the phone bar; `/` opens Home even after another page was visited', async ({ page, entrySite }) => {
    await visit(page, entrySite, '/roadmap', 'roadmap-ready');
    await visit(page, entrySite, '/', 'projects-ready'); // it used to open the last visited route
    expect(new URL(page.url()).pathname).toBe('/');
    const first = page.getByTestId('nav-rail').getByRole('link').first();
    await expect(first).toHaveAttribute('data-testid', 'nav-link-home');
    await expect(first).toHaveText('Home');
    await expect(first).toHaveAttribute('aria-current', 'page');
    await page.getByTestId('nav-link-projects').click();
    await expect(page.getByRole('heading', { level: 1, name: 'Projects' })).toBeVisible();
    await expect(page.getByTestId('nav-link-home')).not.toHaveAttribute('aria-current', 'page');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId('nav-link-home').click();
    await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/');
  });

  test('OWN-D104 [e2e] the heading and the tab title are "Home"; Projects keeps its own', async ({ page, entrySite }) => {
    await visit(page, entrySite, '/', 'projects-ready');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Home');
    await expect(page).toHaveTitle('Home - Project Planner');
    await visit(page, entrySite, '/projects', 'projects-ready');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Projects');
    await expect(page).toHaveTitle('Projects - Project Planner');
  });

  test('OWN-D101 [e2e] Home is not grouped until a grouping is chosen; Projects is grouped by Group', async ({ page, entrySite }) => {
    await visit(page, entrySite, '/', 'projects-ready');
    await expect(groupBy(page)).toHaveValue('none');
    expect(await keys(page, 'projects-group-')).toEqual([]);
    await groupBy(page).selectOption('group');
    await expect(page.getByTestId('projects-group-platform')).toContainText('Home Main');
    await visit(page, entrySite, '/projects', 'projects-ready');
    await expect(groupBy(page)).toHaveValue('group');
    await expect(page.getByTestId('projects-group-platform')).toContainText('Home Main');
  });

  test('OWN-D102, OWN-D103 [e2e] View: Now, This week, This sprint, This month; what each lists in the cards and in the table; the choice is in the URL; Projects has no View', async ({ page, entrySite }) => {
    await visit(page, entrySite, '/', 'projects-ready');
    await expect(page.getByLabel('View', { exact: true })).toHaveAttribute('data-testid', 'projects-select-period');
    await expect(period(page).locator('option')).toHaveText(['Now', 'This week', 'This sprint', 'This month']);
    await expect(period(page)).toHaveValue('now');
    await expect.poll(() => cards(page)).toEqual(NOW);
    for (const [value, listed] of [['week', WEEK], ['sprint', SPRINT], ['month', MONTH], ['now', NOW]] as const) {
      await period(page).selectOption(value);
      await expect.poll(() => cards(page), value).toEqual(listed);
      expect(new URL(page.url()).searchParams.get('when')).toBe(value === 'now' ? null : value);
    }
    for (const [query, listed] of [['', NOW], ['&when=week', WEEK], ['&when=sprint', SPRINT], ['&when=month', MONTH]] as const) {
      await visit(page, entrySite, `/?view=table${query}`, 'projects-ready');
      await expect.poll(() => keys(page, 'projects-row-'), query).toEqual(listed);
    }
    await visit(page, entrySite, '/projects', 'projects-ready');
    await expect(period(page)).toHaveCount(0);
    expect(await cards(page)).toEqual(expect.arrayContaining(['home-next-month', 'home-undated', 'home-over']));
    // closed projects are read only with the Closed box ticked, on Projects; Home never lists them
    await visit(page, entrySite, '/projects?closed=1', 'projects-ready');
    expect(await cards(page)).toContain('home-closed');
    await visit(page, entrySite, '/?closed=1', 'projects-ready');
    expect(await cards(page)).toEqual(NOW);
  });

  test('OWN-D117 [e2e] Home has no Closed box, in the cards and in the table; `closed` left in its URL changes nothing and reads no closed project; Projects keeps the box', async ({ page, entrySite }) => {
    const closedReads: string[] = [];
    const errors: string[] = [];
    page.on('request', (request) => { if (new URL(request.url()).searchParams.get('inPlan') === 'false') closedReads.push(request.url()); });
    page.on('pageerror', (error) => errors.push(error.message));
    const boxes = page.getByTestId('projects-section-page').getByRole('checkbox', { name: 'Closed' });
    for (const query of ['', '?closed=1', '?closed=nonsense']) {
      await visit(page, entrySite, `/${query}`, 'projects-ready');
      await expect(boxes, query).toHaveCount(0);
      expect(await cards(page), query).toEqual(NOW);
    }
    await visit(page, entrySite, '/?view=table&closed=1', 'projects-ready');
    await expect(boxes).toHaveCount(0);
    expect(await keys(page, 'projects-row-')).toEqual(NOW);
    await period(page).selectOption('week'); // the rest of the toolbar works with it in the URL
    await expect.poll(() => keys(page, 'projects-row-')).toEqual(WEEK);
    expect(closedReads).toEqual([]);
    expect(errors).toEqual([]);

    await visit(page, entrySite, '/projects', 'projects-ready');
    await expect(boxes).toHaveCount(1);
    await boxes.click();
    await expect(boxes).toBeChecked(); // the box follows the URL
    await expect(page.getByTestId('projects-card-home-closed')).toBeVisible();
    expect(closedReads.length).toBeGreaterThan(0);
  });

  test('OWN-D102 [e2e] a View that leaves nothing says so', async ({ page, entrySite }) => {
    await page.route('**/api/v1/plan/projects*', async (route) => { // the same answer with only the January project in it
      const response = await route.fetch();
      const answer = (await response.json()) as { data: { key: string }[] };
      await route.fulfill({ response, json: { ...answer, data: answer.data.filter((row) => row.key === 'home-next-month') } });
    });
    await visit(page, entrySite, '/?closed=1', 'projects-ready'); // OWN-D117: a stale `closed` is not a filter that hides them
    const main = page.getByTestId('projects-section-page');
    await expect(main).toContainText('No projects are under way today.');
    for (const [value, words] of [['week', 'this week'], ['sprint', 'this sprint'], ['month', 'this month']] as const) {
      await period(page).selectOption(value);
      await expect(main).toContainText(`No projects are under way or start ${words}.`);
    }
  });

  test('OWN-D101 [e2e] Goal, Group and the People rate are inside the expanded card on Home, and on the front on Projects', async ({ page, entrySite }) => {
    await visit(page, entrySite, '/', 'projects-ready');
    await expect(page.getByTestId(`projects-chip-who-${MAIN}`)).toBeVisible();
    for (const chip of ['goals', 'group', 'people']) await expect(page.getByTestId(`projects-chip-${chip}-${MAIN}`)).toHaveCount(0);
    await page.getByTestId(`projects-card-toggle-${MAIN}`).click();
    await expect(body(page, MAIN).getByTestId(`projects-chip-goals-${MAIN}`)).toHaveText('Modernise');
    await expect(body(page, MAIN).getByTestId(`projects-chip-group-${MAIN}`)).toBeVisible();
    await expect(body(page, MAIN).getByTestId(`projects-chip-people-${MAIN}`)).toHaveText('People 50%');
    for (const chip of ['goals', 'group', 'people']) await expect(front(page, MAIN).getByTestId(`projects-chip-${chip}-${MAIN}`)).toHaveCount(0);

    await visit(page, entrySite, `/projects?open=${MAIN}`, 'projects-ready');
    await expect(section(page, MAIN, 'milestones')).toBeVisible();
    for (const chip of ['goals', 'group', 'people']) {
      await expect(front(page, MAIN).getByTestId(`projects-chip-${chip}-${MAIN}`)).toBeVisible();
      await expect(body(page, MAIN).getByTestId(`projects-chip-${chip}-${MAIN}`)).toHaveCount(0);
    }
  });

  for (const [name, path] of [['Home', '/'], ['Projects', '/projects']] as const) {
    test(`OWN-D104 [e2e] ${name}: the pills for who, lifecycle, health and group show the value only; the label stays for a screen reader`, async ({ page, entrySite }) => {
      await visit(page, entrySite, `${path}?open=${MAIN}`, 'projects-ready');
      await expect(section(page, MAIN, 'milestones')).toBeVisible();
      for (const [testId, label, value] of [['projects-chip-who', 'Who', 'Avery Able'], ['projects-peek-lifecycle', 'Lifecycle', 'Active'], ['projects-peek-health', 'Health', 'On track'], ['projects-chip-group', 'Group', 'Platform']] as const) {
        const pill = page.getByTestId(`${testId}-${MAIN}`);
        expect(await seen(pill), label).toBe(value);
        await expect(pill).toHaveText(`${label}: ${value}`); // what is read out
      }
    });

    test(`OWN-D101 [e2e] ${name}: every item of an expanded card is a link on one line, cut with three dots; no "Open in project page"`, async ({ page, entrySite }) => {
      await visit(page, entrySite, `${path}?open=${MAIN}`, 'projects-ready');
      await expect(item(page, MAIN, 'tasks', 'Make it')).toBeVisible();
      const items = body(page, MAIN).getByRole('listitem');
      const count = await items.count();
      expect(count).toBeGreaterThanOrEqual(6); // two milestones, three tasks, one person
      const line = (await box(item(page, MAIN, 'tasks', 'Make it'))).clientHeight;
      for (let index = 0; index < count; index += 1) {
        await expect(items.nth(index).getByRole('link')).toHaveCount(1);
        await expect(items.nth(index).getByRole('link')).toHaveAttribute('href', new RegExp(`^/projects/${MAIN}(#|$)`));
        expect((await box(items.nth(index))).clientHeight, `item ${index + 1}`).toBeLessThanOrEqual(line + 1);
      }
      const long = item(page, MAIN, 'tasks', 'Collect every last');
      const size = await box(long);
      expect(size.scrollWidth).toBeGreaterThan(size.clientWidth);
      await expect(long).toHaveCSS('text-overflow', 'ellipsis');
      await expect(body(page, MAIN)).not.toContainText(/open in project page/i);
      await expect(page.getByTestId(`projects-open-${MAIN}`)).toHaveText('Open project page');
      await item(page, MAIN, 'tasks', 'Make it').getByRole('link').click();
      await expect(page.getByTestId('project-ready')).toBeAttached();
      expect(new URL(page.url()).pathname).toBe(`/projects/${MAIN}`);
    });

    test(`OWN-D105 [e2e] ${name}: a done milestone or task has a check mark for its bullet; no status word; a past-due milestone starts with "Late N days" (OWN-D116)`, async ({ page, entrySite }, info) => {
      await visit(page, entrySite, `${path}?open=${MAIN},${LATE}`, 'projects-ready');
      await expect(item(page, MAIN, 'tasks', 'Make it')).toBeVisible();
      for (const [list, done, open] of [['milestones', 'Kickoff', 'Build'], ['tasks', 'Prepare', 'Make it']] as const) {
        await expect(item(page, MAIN, list, done)).toHaveCSS('list-style-type', /✓/);
        await expect(item(page, MAIN, list, done)).toContainText('(done)'); // read out only
        await expect(item(page, MAIN, list, open)).toHaveCSS('list-style-type', 'disc');
        await expect(item(page, MAIN, list, open)).not.toContainText('(done)');
      }
      expect(await seen(item(page, MAIN, 'milestones', 'Kickoff'))).toBe('1. Kickoff, 11/25/26');
      expect(await seen(item(page, MAIN, 'tasks', 'Prepare'))).toBe('Prepare (3 d)');
      expect(await seen(item(page, MAIN, 'tasks', 'Make it'))).toBe('Make it (5 d)');
      expect(await seen(item(page, MAIN, 'tasks', 'Collect every last'))).toBe(`${LONG} (1 d)`); // in progress, not said
      for (const list of ['milestones', 'tasks']) expect(await seen(section(page, MAIN, list))).not.toMatch(/\b(done|upcoming|in progress|to do|not started|planned)\b/i);
      await expect(item(page, LATE, 'milestones', 'Overdue one')).toBeVisible();
      expect(await seen(item(page, LATE, 'milestones', 'Overdue one'))).toBe('Late 3 days · 1. Overdue one, 12/1/26');
      await expect(item(page, LATE, 'milestones', 'Overdue one')).toHaveCSS('list-style-type', 'disc');
      const filing = item(page, LATE, 'milestones', 'Filing'); // a done deadline has the check mark too
      await expect(filing).toHaveCSS('list-style-type', /✓/);
      expect(await seen(filing)).toMatch(/Filing, 11\/27\/26$/);
      await info.attach('cards', { body: await page.screenshot({ path: info.outputPath('cards.png'), fullPage: true }), contentType: 'image/png' });
    });
  }

  test('OWN-D106 [e2e] an expanded card has no Dependencies and no Dated items on Home; Projects keeps both', async ({ page, entrySite }) => {
    await visit(page, entrySite, `/?open=${MAIN}`, 'projects-ready');
    await expect(item(page, MAIN, 'milestones', 'Kickoff')).toBeVisible();
    await expect(body(page, MAIN).getByRole('heading', { level: 4 })).toHaveText(['Milestones', 'Tasks', 'People']);
    for (const name of ['dependencies', 'dated']) await expect(section(page, MAIN, name)).toHaveCount(0);
    await visit(page, entrySite, `/projects?open=${MAIN}`, 'projects-ready');
    await expect(body(page, MAIN).getByRole('heading', { level: 4 })).toHaveText(['Milestones', 'Tasks', 'People', 'Dependencies', 'Dated items']);
    await expect(section(page, MAIN, 'dependencies').getByRole('listitem')).toContainText('needed by 12/10/26');
    await expect(section(page, MAIN, 'dated').getByRole('listitem').first()).toBeVisible();
  });

  test('OWN-D107, OWN-D108 [e2e] a Home card shows the next milestone on its front with a plain date where the table says "Calculated"; no line without one; none on Projects', async ({ page, entrySite }) => {
    await visit(page, entrySite, '/?view=table&cols=title,next', 'projects-ready');
    const cell = (await page.getByTestId(`projects-cell-${MAIN}-next`).innerText()).trim();
    expect(cell).toMatch(/^Build, Calculated \d+\/\d+\/\d\d$/);
    await visit(page, entrySite, '/', 'projects-ready');
    const next = page.getByTestId(`projects-card-next-${MAIN}`);
    await expect(next).toBeVisible(); // the card is not expanded
    await expect(body(page, MAIN)).toHaveCount(0);
    await expect(next).toHaveText(`Next: ${cell.replace('Calculated ', '')}`);
    await expect(next).toHaveCSS('white-space', 'nowrap');
    await expect(next).toHaveCSS('text-overflow', 'ellipsis');
    await expect(page.getByTestId(`projects-card-${PLAIN}`)).toBeVisible();
    await expect(page.getByTestId(`projects-card-next-${PLAIN}`)).toHaveCount(0);
    await visit(page, entrySite, '/projects', 'projects-ready');
    await expect(page.getByTestId(`projects-card-${MAIN}`)).toBeVisible();
    expect(await keys(page, 'projects-card-next-')).toEqual([]);
  });

  // One expanded card at a time: axe's target-size rule measures the whole box of a cut link, also the part `overflow: hidden` clips away, and
  // reports the long task as too close to the button of the open card next to it, which that unseen part lies over.
  for (const width of [1440, 390]) {
    test(`OWN-D100 [e2e] axe and no sideways scroll on Home at ${width} px, with a card expanded`, async ({ page, entrySite }) => {
      await page.setViewportSize({ width, height: 900 });
      for (const [key, list, text] of [[MAIN, 'tasks', 'Make it'], [LATE, 'milestones', 'Overdue one']] as const) {
        await visit(page, entrySite, `/?open=${key}`, 'projects-ready');
        await expect(item(page, key, list, text)).toBeVisible();
        const size = await box(page.locator('html'));
        expect(size.scrollWidth).toBeLessThanOrEqual(size.clientWidth);
        await expectNoSeriousViolations(page, `Home at ${width} px with ${key} expanded`);
      }
    });
  }
});

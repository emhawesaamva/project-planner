// R1-PROJECTS (R1.24): the read-only Projects screen at /projects on the synthetic `plan` fixture with the fixed clock (today
// 2026-12-04). Cards are the dashboard tab Projects; the table is `projects-dashboard.base` as the preset "Legacy Bases view".
// Owns P03-AC-16, -18, -22 and -33 (Read clauses; the Entry clauses of -17, -19, -34 and the rest are R2-PROJECTS). Figures are
// asserted against the API's own answers and against the fixture worksheet (QA-206): plan order alpha, beta, gamma, delta,
// epsilon, zeta, eta, kappa, sigma.
import { test, expect, expectNoSeriousViolations, signedIn, FIXED_TIME } from '../support/site.ts';
import type { Page, Request } from '@playwright/test';
import { asRole } from '../support/entry.ts';

type Site = Parameters<typeof signedIn>[1];

interface ApiRow { key: string; title: string; groupName: string | null; groupHeading: boolean; goalIds: string[]; statusLabel: string; type: string; who: string[]; schedule: { finish: string | null; finishSource: string; sizeDays: number | null; sizeBand: string | null; ratePerDay: number | null; governingDeadline: { date: string; type: string | null } | null } }

// OWN-D24: a table that is not grouped is ordered by the entered start date (none last), then key; the rank is not shown
const PLAN_ORDER = ['eta-reporting', 'beta-migration', 'restricted-delta', 'gamma-hand-over', 'epsilon-data-cleanse', 'restricted-sigma', 'alpha-upgrade', 'zeta-portal-refresh', 'kappa-vendor-review'];
// plan.projects keeps the grouped order: groups by their earliest start (Data services, Platform renewal), the ungrouped projects last; inside a group by start date, none last, then key (OWN-D93: nothing sorts by rank)
const GROUPED_ORDER = ['eta-reporting', 'zeta-portal-refresh', 'beta-migration', 'alpha-upgrade', 'restricted-delta', 'gamma-hand-over', 'epsilon-data-cleanse', 'restricted-sigma', 'kappa-vendor-review'];

async function api<T>(page: Page, site: Site, path: string): Promise<T> {
  const response = await page.request.get(`${site.api.baseUrl}/api/v1${path}`);
  expect(response.status(), path).toBe(200);
  return ((await response.json()) as { data: T }).data;
}

async function open(page: Page, site: Site, path = '/projects'): Promise<void> {
  await page.clock.setFixedTime(FIXED_TIME);
  await signedIn(page, site, path);
  await expect(page.getByTestId('projects-ready')).toBeAttached();
}

const keysIn = (page: Page, prefix: string): Promise<string[]> => page.locator(`[data-testid^="${prefix}"]`).evaluateAll((nodes, p) => nodes.map((n) => (n.getAttribute('data-testid') ?? '').slice(p.length)), prefix);
const rowKeys = (page: Page): Promise<string[]> => page.locator('[data-testid="projects-table"] tbody tr[data-testid^="projects-row-"]').evaluateAll((nodes) => nodes.map((n) => (n.getAttribute('data-testid') ?? '').replace('projects-row-', '')));
const headers = (page: Page): Promise<string[]> => page.locator('[data-testid="projects-table"] thead th').evaluateAll((nodes) => nodes.map((n) => (n.textContent ?? '').replace(/[▲▼]/g, '').trim()));
const cellText = async (page: Page, key: string, column: string): Promise<string> => (await page.getByTestId(`projects-cell-${key}-${column}`).innerText()).replace(/\s+/g, ' ').trim();

test.describe('Projects table', () => {
  test('P03-AC-16 [e2e] the table: the default preset in start-date order (plan.projects keeps the grouped order), the Legacy Bases view with exactly seven columns, heading rows for Group by Group, Goal and Lifecycle', async ({ page, site }) => {
    await open(page, site, '/projects?view=table');
    const rows = await api<ApiRow[]>(page, site, '/plan/projects');
    expect(rows.map((row) => row.key)).toEqual(GROUPED_ORDER); // the order rule on the seed (P03-AC-05, OWN-D24)
    expect(await rowKeys(page)).toEqual(PLAN_ORDER); // not grouped: start date, none last, then key

    // the defaults of UI-300 are on, in the catalogue's order
    // OWN-D112: for the owner they stand between the Select and the Actions column
    expect(await headers(page)).toEqual(['Select all projects shown', 'Title', 'Group', 'Goals', 'Status', 'Start date', 'End date', 'Deadline', 'Scope (days)', 'People (rate)', 'Next milestone', 'Actions']);
    // the Alpha Upgrade row: start, calculated end date with its tag, scope with band, rate (UI 4.3 acceptance)
    expect(await cellText(page, 'alpha-upgrade', 'start')).toBe('2/1/27');
    expect(await cellText(page, 'alpha-upgrade', 'end')).toBe('2/25/27 calculated');
    expect(await cellText(page, 'alpha-upgrade', 'scope')).toBe('10 d S');
    expect(await cellText(page, 'alpha-upgrade', 'rate')).toBe('56%');
    expect(await cellText(page, 'alpha-upgrade', 'deadline')).toBe('⚑ 3/31/27 Hard');
    expect(await cellText(page, 'alpha-upgrade', 'status')).toBe('Active');
    expect(await cellText(page, 'beta-migration', 'status')).toBe('At risk');
    expect(await cellText(page, 'beta-migration', 'deadline')).toBe('⚑ 2/19/27 Soft');
    await expect(page.locator('[data-testid$="-rank"]')).toHaveCount(0); // OWN-D24: no rank anywhere
    expect(await cellText(page, 'alpha-upgrade', 'next')).toBe('Design approved, 2/17/27');
    // an event has no scope; an unschedulable project says so; a project with no start shows a dash
    expect(await cellText(page, 'eta-reporting', 'scope')).toBe('—');
    expect(await cellText(page, 'eta-reporting', 'end')).toBe('9/30/27 entered');
    expect(await cellText(page, 'zeta-portal-refresh', 'end')).toContain('No schedule');
    expect(await cellText(page, 'kappa-vendor-review', 'start')).toBe('—');
    await expect(page.getByTestId('projects-row-alpha-upgrade').getByRole('link', { name: 'Alpha Upgrade' })).toHaveAttribute('href', '/projects/alpha-upgrade');

    // the Legacy Bases view: exactly these seven columns, in this order, sorted by Title
    await page.getByTestId('projects-select-preset').selectOption('legacy');
    await expect(page).toHaveURL(/preset=legacy/);
    expect(await headers(page)).toEqual(['Title', 'Status', 'Start date', 'End date', 'Deadline', 'Scope (days)', 'People (rate)']);
    expect(await headers(page)).toHaveLength(7);
    const titles = await page.locator('[data-testid^="projects-cell-"][data-testid$="-title"]').evaluateAll((nodes) => nodes.map((n) => (n.textContent ?? '').trim()));
    expect(titles).toEqual([...titles].sort((a, b) => a.localeCompare(b)));
    await expect(page.getByTestId('projects-button-columns')).toHaveCount(0); // the preset selects its columns exactly
    await page.getByTestId('projects-select-preset').selectOption('default');
    expect(await headers(page)).toHaveLength(12); // the ten of UI-300, Select and Actions (OWN-D112)

    // Group by Group: heading rows (groups by their earliest start, No group last), members by start date (OWN-D93), contiguous groups of the plan
    await page.getByTestId('projects-select-groupby').selectOption('group');
    const groupHeadings = page.locator('[data-testid="projects-table"] tr.table-group');
    await expect(groupHeadings).toHaveText(['▾Data services (2)', '▾Platform renewal (2)', '▾No group (5)']);
    expect(await rowKeys(page)).toEqual(GROUPED_ORDER);
    // rows are collapsible
    await page.getByTestId('projects-group-platform-renewal').getByRole('button').click();
    await expect(page.getByTestId('projects-group-platform-renewal').getByRole('button')).toHaveAttribute('aria-expanded', 'false');
    expect(await rowKeys(page)).not.toContain('alpha-upgrade');
    await page.getByTestId('projects-group-platform-renewal').getByRole('button').click();
    await expect.poll(() => rowKeys(page)).toContain('alpha-upgrade'); // UC-45 (OWN-D63): the collapse state is in the address, so the rows follow a navigation

    // Group by Goal: goals in sortOrder, a multi-goal project under each goal with an "also in" chip; None restores the flat order
    await page.getByTestId('projects-select-groupby').selectOption('goal');
    await expect(groupHeadings).toHaveText(['▾Security first (3)', '▾Member experience (2)', '▾Operational efficiency (3)', '▾Platform health (2)']);
    const alphaRows = page.locator('[data-testid="projects-table"] tr', { hasText: 'Alpha Upgrade' });
    await expect(alphaRows).toHaveCount(2);
    await expect(alphaRows.nth(0)).toContainText('also in Platform health');
    await expect(alphaRows.nth(1)).toContainText('also in Security first');
    await page.getByTestId('projects-select-groupby').selectOption('lifecycle');
    await expect(groupHeadings).toHaveText(['▾Proposed (1)', '▾Active (7)', '▾Paused (1)']);
    await page.getByTestId('projects-select-groupby').selectOption('none');
    await expect(groupHeadings).toHaveCount(0);
    expect(await rowKeys(page)).toEqual(PLAN_ORDER);
    expect(new URL(page.url()).searchParams.get('groupBy')).toBe('none');
  });

  test('sorting and the column chooser: a header click sorts client-side and writes sort to the URL; the chosen columns persist in cols= and in this browser', async ({ page, site }) => {
    await open(page, site, '/projects?view=table');
    await page.getByRole('button', { name: 'End date' }).click();
    await expect(page).toHaveURL(/sort=end/);
    await expect(page.locator('th', { hasText: 'End date' })).toHaveAttribute('aria-sort', 'ascending');
    // scheduled end dates ascending, the rest last
    await expect.poll(async () => (await rowKeys(page)).slice(0, 3)).toEqual(['restricted-delta', 'gamma-hand-over', 'alpha-upgrade']);
    await page.getByRole('button', { name: 'End date' }).click();
    await expect(page).toHaveURL(/sort=-end/);
    await expect.poll(async () => (await rowKeys(page))[0]).toBe('eta-reporting');
    await page.getByRole('button', { name: 'End date' }).click();
    await expect(page).not.toHaveURL(/sort=/);
    await expect.poll(() => rowKeys(page)).toEqual(PLAN_ORDER);

    await page.getByTestId('projects-button-columns').click();
    await page.getByTestId('projects-column-key').click();
    await page.getByTestId('projects-column-group').click();
    await expect(page).toHaveURL(/cols=/);
    await expect.poll(() => headers(page)).toEqual(['Select all projects shown', 'Title', 'Key', 'Goals', 'Status', 'Start date', 'End date', 'Deadline', 'Scope (days)', 'People (rate)', 'Next milestone', 'Actions']);
    expect(await cellText(page, 'alpha-upgrade', 'key')).toBe('alpha-upgrade');
    await page.goto(`${site.api.baseUrl}/projects?view=table`); // no cols= in the URL: the browser's choice applies (UI-914)
    await expect(page.getByTestId('projects-ready')).toBeAttached();
    expect(await headers(page)).toContain('Key');
    expect(await headers(page)).not.toContain('Group');
    await page.getByTestId('projects-button-columns').click();
    await page.getByTestId('projects-columns-reset').click();
    await expect.poll(() => headers(page)).toContain('Group');
    await expect(page).not.toHaveURL(/cols=/);
    await expectNoSeriousViolations(page, 'the table with the column menu open');
  });
});

test.describe('Projects cards', () => {
  test('P03-AC-18 [e2e] cards: projects-card-<key> with goal chips, the Event chip on an event and the group chip; the dates, scope, People, Who and deadline chips; Expand all and Collapse all', async ({ page, site }) => {
    await open(page, site);
    const rows = await api<ApiRow[]>(page, site, '/plan/projects');
    expect(await keysIn(page, 'projects-card-link-')).toHaveLength(9);
    expect(new Set(await keysIn(page, 'projects-card-link-'))).toEqual(new Set(rows.map((row) => row.key)));
    // default grouping is Group by Group with the goal legend above
    await expect(page.getByTestId('projects-legend')).toContainText('Security first');
    await expect(page.getByText('Bar colour = first goal', { exact: true }).first()).toBeVisible();
    await expect(page.locator('[data-testid="projects-cards"] h2')).toHaveText(['Data services (2)', 'Platform renewal (2)', 'No group (5)']);

    const alpha = page.getByTestId('projects-card-alpha-upgrade');
    await expect(alpha.getByTestId('projects-chip-goals-alpha-upgrade')).toContainText('Security first');
    await expect(alpha.getByTestId('projects-chip-goals-alpha-upgrade')).toContainText('Platform health');
    await expect(alpha.getByTestId('projects-chip-dates-alpha-upgrade')).toHaveText('Feb 2027 → Feb 2027 (calculated)');
    await expect(alpha.getByTestId('projects-chip-group-alpha-upgrade')).toHaveText('Group: Platform renewal');
    await expect(alpha.getByTestId('projects-chip-scope-alpha-upgrade')).toHaveText('S · 10 days');
    await expect(alpha.getByTestId('projects-chip-people-alpha-upgrade')).toHaveText('People 56%');
    await expect(alpha.getByTestId('projects-chip-who-alpha-upgrade')).toHaveText('Who: Avery, Blake, Devon');
    await expect(alpha.getByTestId('projects-chip-deadline-alpha-upgrade')).toHaveText('⚑ Hard deadline 3/31/27');
    await expect(alpha.getByRole('link', { name: 'Alpha Upgrade' })).toHaveAttribute('href', '/projects/alpha-upgrade');
    await expect(page.getByTestId('projects-card-beta-migration').getByTestId('projects-chip-deadline-beta-migration')).toHaveText('⚑ Soft deadline 2/19/27');
    await expect(page.getByTestId('projects-card-beta-migration').getByTestId('projects-chip-status-beta-migration')).toHaveText('At risk');
    // the Event chip appears on the event only; an event has no scope chip
    expect(await keysIn(page, 'projects-chip-event-')).toEqual(['eta-reporting']);
    await expect(page.getByTestId('projects-chip-scope-eta-reporting')).toHaveCount(0);
    await expect(page.getByTestId('projects-chip-dates-eta-reporting')).toHaveText('Oct 2026 → Sep 2027 (entered)');
    await expect(page.getByTestId('projects-chip-group-eta-reporting')).toHaveText('Group: Data services');
    await expect(page.getByTestId('projects-chip-group-gamma-hand-over')).toHaveCount(0); // no group, no chip
    await expect(page.getByTestId('projects-chip-dates-kappa-vendor-review')).toContainText('No start date');
    await expect(page.getByTestId('projects-chip-dates-zeta-portal-refresh')).toContainText('No schedule');
    await expectNoSeriousViolations(page, 'Projects cards');

    // one card expands by itself and loads its body lazily (projects.get and plan.project)
    await expect(page.getByTestId('projects-card-body-alpha-upgrade')).toHaveCount(0);
    await page.getByTestId('projects-card-toggle-alpha-upgrade').click();
    const body = page.getByTestId('projects-card-body-alpha-upgrade');
    await expect(body).toBeVisible();
    await expect(page.getByTestId('projects-card-toggle-alpha-upgrade')).toHaveAttribute('aria-expanded', 'true');
    await expect(body.getByTestId('projects-peek-lifecycle-alpha-upgrade')).toHaveText('Lifecycle: Active');
    await expect(body.getByTestId('projects-peek-brief-alpha-upgrade')).toContainText('Upgrade the Alpha platform to the supported release.');
    await expect(body.getByTestId('projects-peek-milestones-alpha-upgrade')).toContainText('Design approved, 2/17/27');
    await expect(body.getByTestId('projects-peek-people-alpha-upgrade')).toContainText('Avery');
    await expect(body.getByTestId('projects-peek-people-alpha-upgrade')).toContainText('Allocation 50%, Capacity 80%'); // OWN-D46
    await expect(body.getByTestId('projects-peek-dependencies-alpha-upgrade')).toContainText('needed by 12/18/26');
    await expect(body.getByTestId('projects-peek-dated-alpha-upgrade')).toContainText('Vendor support ends');
    await expect(body.getByTestId('projects-peek-milestones-alpha-upgrade').getByRole('link').first()).toHaveAttribute('href', /^\/projects\/alpha-upgrade#project-row-/); // UC-46 (OWN-D63): a peek link lands on its row
    await expect(body.getByTestId('projects-open-alpha-upgrade')).toHaveAttribute('href', '/projects/alpha-upgrade');
    await expectNoSeriousViolations(page, 'an expanded Projects card');

    // Expand all opens every card; Collapse all closes them; the open cards are in the URL (UI-110 `open`)
    await page.getByTestId('projects-expand-all').click();
    // UC-44 (OWN-D63): an open card reads its body when it comes near the viewport, so the planner scrolls down the list
    for (const key of PLAN_ORDER) {
      await page.getByTestId(`projects-card-${key}`).scrollIntoViewIfNeeded();
      await expect(page.getByTestId(`projects-card-body-${key}`)).toBeAttached();
    }
    await expect(page.locator('[data-testid^="projects-card-body-"]')).toHaveCount(9);
    expect(new Set((new URL(page.url()).searchParams.get('open') ?? '').split(','))).toEqual(new Set(PLAN_ORDER));
    await expect(page.getByTestId('projects-card-body-eta-reporting').getByTestId('projects-peek-milestones-eta-reporting')).toBeVisible();
    await page.getByTestId('projects-collapse-all').click();
    await expect(page.locator('[data-testid^="projects-card-body-"]')).toHaveCount(0);
    await expect(page).not.toHaveURL(/open=/);
  });

  test('the Closed chip reads projects.list: Theta (complete, actual end) and Iota (deferred) join the cards with the figures the list carries; there is no Unranked check box and no rank (OWN-D22, OWN-D24)', async ({ page, site }) => {
    await open(page, site);
    await expect(page.getByTestId('projects-input-unranked')).toHaveCount(0); // OWN-D22: unranked projects are in the plan, there is nothing to tick
    await page.getByTestId('projects-input-closed').click();
    await expect(page).toHaveURL(/closed=1/);
    await expect(page.getByTestId('projects-card-theta-legacy-retire')).toBeVisible();
    expect(await keysIn(page, 'projects-card-link-')).toHaveLength(11);
    await expect(page.getByTestId('projects-status-theta-legacy-retire')).toHaveText('Complete');
    await expect(page.getByTestId('projects-status-iota-chat-pilot')).toHaveText('Deferred');
    await expect(page.getByTestId('projects-chip-dates-theta-legacy-retire')).toHaveText('Jun 2026 → Oct 2026 (actual)');
    await expect(page.getByTestId('projects-chip-scope-theta-legacy-retire')).toHaveText('M · 20 days');
    // a deferred project has no schedule, so its cells read a dash (UI 4.3)
    await expect(page.getByTestId('projects-chip-dates-iota-chat-pilot')).toHaveText('No start date → —');
    await expect(page.getByTestId('projects-chip-scope-iota-chat-pilot')).toHaveCount(0);
    await expect(page.getByTestId('projects-card-theta-legacy-retire')).not.toContainText('#'); // no rank anywhere
    await page.getByTestId('projects-view-table').click();
    await expect.poll(() => rowKeys(page)).toEqual(['theta-legacy-retire', 'eta-reporting', 'beta-migration', 'restricted-delta', 'gamma-hand-over', 'epsilon-data-cleanse', 'restricted-sigma', 'alpha-upgrade', 'zeta-portal-refresh', 'iota-chat-pilot', 'kappa-vendor-review']); // one start-date order for the open and the closed
    expect(await cellText(page, 'iota-chat-pilot', 'end')).toBe('—');
    expect(await cellText(page, 'theta-legacy-retire', 'end')).toBe('10/30/26 actual');
    expect(await cellText(page, 'theta-legacy-retire', 'next')).toBe('—');
    await page.getByTestId('projects-input-closed').click();
    await expect.poll(() => rowKeys(page)).toEqual(PLAN_ORDER); 
    // the Lifecycle filter names a closed value: the same list read, no plan.projects request for it
    await page.goto(`${site.api.baseUrl}/projects?view=table&lifecycle=complete`);
    await expect(page.getByTestId('projects-ready')).toBeAttached();
    expect(await rowKeys(page)).toEqual(['theta-legacy-retire']);
    await expect(page.getByTestId('filter-count')).toHaveText('1 of 10 projects');
  });
});

test.describe('Projects filters', () => {
  test('P03-AC-22 [e2e] the filter bar: URL-encoded state, AND across kinds, OR within a kind, removable chips, Clear all and the result count, Back restores the previous filter', async ({ page, site }) => {
    await open(page, site);
    const goals = await api<{ id: string; name: string }[]>(page, site, '/goals');
    const goal = (name: string): string => goals.find((g) => g.name === name)?.id ?? '';
    // the cards are grouped by Group, so their DOM order is the group order; the order of the rows is asserted on the table (P03-AC-16)
    const cards = async (): Promise<string[]> => (await keysIn(page, 'projects-card-link-')).sort();
    await expect(page.getByTestId('filter-count')).toHaveText('9 projects');

    // OR within a kind: two goals
    await page.getByTestId('filter-button-goal').click();
    await page.getByTestId(`filter-option-goal-${goal('Security first')}`).click();
    await page.getByTestId(`filter-option-goal-${goal('Member experience')}`).click();
    await page.keyboard.press('Escape');
    // the server's answer for the filter, in its plan order (a group stays together, BR-ORDER)
    const expected = (await api<ApiRow[]>(page, site, `/plan/projects?goal=${goal('Security first')},${goal('Member experience')}`)).map((row) => row.key);
    expect(new Set(expected)).toEqual(new Set(['alpha-upgrade', 'gamma-hand-over', 'restricted-delta', 'zeta-portal-refresh', 'restricted-sigma']));
    await expect.poll(cards).toEqual([...expected].sort());
    expect(new URL(page.url()).searchParams.get('goal')).toBe(`${goal('Security first')},${goal('Member experience')}`);
    await expect(page.getByTestId('filter-count')).toHaveText('5 of 9 projects');
    await expect(page.getByTestId(`filter-chip-goal-${goal('Security first')}`)).toContainText('Goal: Security first');

    // AND across kinds: a group as well
    const groups = await api<{ id: string; name: string }[]>(page, site, '/groups');
    const dataServices = groups.find((g) => g.name === 'Data services')?.id ?? '';
    await page.getByTestId('filter-button-group').click();
    await page.getByTestId(`filter-option-group-${dataServices}`).click();
    await page.keyboard.press('Escape');
    await expect.poll(cards).toEqual(['zeta-portal-refresh']);
    await expect(page.getByTestId('filter-count')).toHaveText('1 of 9 projects');

    // the text filter: debounced, replaces the history entry, keeps the caret
    await page.getByTestId('filter-button-clear').click();
    await expect.poll(cards).toHaveLength(9);
    expect(new URL(page.url()).search).toBe('');
    const historyBefore = await page.evaluate('history.length');
    await page.getByTestId('filter-input-q').pressSequentially('beta');
    await expect.poll(cards).toEqual(['beta-migration']);
    expect(new URL(page.url()).searchParams.get('q')).toBe('beta');
    expect(await page.evaluate('history.length')).toBe(historyBefore); // replace, not push
    await expect(page.getByTestId('filter-input-q')).toBeFocused();
    await expect(page.getByTestId('filter-count')).toHaveText('1 of 9 projects');

    // a chip removes its value; Back restores the previous filter
    await page.getByTestId('filter-button-clear').click();
    await page.getByTestId('filter-button-goal').click();
    await page.getByTestId(`filter-option-goal-${goal('Platform health')}`).click();
    await page.keyboard.press('Escape');
    await expect.poll(cards).toEqual(['alpha-upgrade', 'kappa-vendor-review']);
    await page.getByTestId('filter-button-goal').click();
    await page.getByTestId(`filter-option-goal-${goal('Security first')}`).click();
    await page.keyboard.press('Escape');
    await expect.poll(cards).toEqual(['alpha-upgrade', 'kappa-vendor-review', 'restricted-delta', 'restricted-sigma']);
    await page.goBack();
    await expect.poll(cards).toEqual(['alpha-upgrade', 'kappa-vendor-review']);
    await page.getByRole('button', { name: `Remove Goal: Platform health` }).click();
    await expect.poll(cards).toHaveLength(9);
    await expect(page.locator('[data-testid^="filter-chip-"]')).toHaveCount(0);

    // a link reproduces the state (UI-110), on the table as well; the view and the filter are both in the URL
    await page.goto(`${site.api.baseUrl}/projects?view=table&goal=${goal('Member experience')}&lifecycle=proposed`);
    await expect(page.getByTestId('projects-ready')).toBeAttached();
    expect(await rowKeys(page)).toEqual(['zeta-portal-refresh']);
    await expect(page.getByTestId('filter-count')).toHaveText('1 of 9 projects');
    await expectNoSeriousViolations(page, 'the filtered Projects table');
  });

  test('writes from the page start from the live URL (R1P6A-D8): choosing a view, a group and a sort keeps the filters', async ({ page, site }) => {
    await open(page, site, '/projects?view=table&q=a&sort=title');
    await page.getByTestId('projects-select-groupby').selectOption('lifecycle');
    await page.getByRole('button', { name: 'Start date' }).click();
    const params = new URL(page.url()).searchParams;
    expect(params.get('q')).toBe('a');
    expect(params.get('view')).toBe('table');
    expect(params.get('groupBy')).toBe('lifecycle');
    expect(params.get('sort')).toBe('start');
    await page.getByTestId('projects-view-cards').click();
    expect(new URL(page.url()).searchParams.get('q')).toBe('a');
    expect(new URL(page.url()).searchParams.get('groupBy')).toBe('lifecycle');
  });
});

test.describe('Projects is read-only', () => {
  // OWN-D112: read-only is what a role that may not write sees; the owner's screen carries the controls of R2-PROJECTS (e2e/r2-projects)
  test('P03-AC-33 [e2e] for somebody who may not write the Projects screen issues no write and no changes.* request but the feed check of the refresh: it only reads (cards, expanded cards, table, groups, filters, Closed); no Undo toast, no ⌘Z binding and no editing control', async ({ page, site }) => {
    const requests: Request[] = [];
    page.on('request', (request) => { if (new URL(request.url()).pathname.startsWith('/api/')) requests.push(request); });
    await asRole(page, 'viewer');
    await open(page, site);
    const afterSignIn = requests.length; // the sign-in's own POST /auth/login is before this point
    await page.getByTestId('projects-expand-all').click();
    await expect(page.getByTestId('projects-peek-milestones-eta-reporting')).toBeVisible();
    await page.getByTestId('projects-view-table').click();
    await page.getByTestId('projects-select-groupby').selectOption('goal');
    await page.getByRole('button', { name: 'Scope (days)' }).click();
    await page.getByTestId('projects-input-closed').click();
    await page.getByTestId('filter-input-q').fill('Alpha');
    await expect(page.getByTestId('filter-count')).toContainText('of');
    await page.getByTestId('projects-row-alpha-upgrade').getByRole('link', { name: 'Alpha Upgrade' }).first().focus();
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Meta+z');
    await expect(page.getByTestId('projects-ready')).toBeAttached();

    // OWN-D17: the refresh asks the change feed about every 30 s, on every screen; that read is the one changes.* request allowed (OWN-D134)
    const during = requests.slice(afterSignIn).map((request) => `${request.method()} ${new URL(request.url()).pathname}`).filter((line) => line !== 'GET /api/v1/changes/feed');
    expect(during.length).toBeGreaterThan(5); // the screen did read
    expect(during.filter((line) => !line.startsWith('GET '))).toEqual([]); // no write of any kind
    expect(during.filter((line) => /\/changes(\/|$)/.test(line))).toEqual([]); // no changes.get|list|preview|apply|undo|redo
    // only the reads UI-922 lists for Release 1 (plan.projects, projects.list|get, plan.project and the shell's own reads)
    expect(during.filter((line) => !/^GET \/api\/v1\/(plan\/projects(\/[^/]+)?|projects(\/[^/]+)?|goals|groups|people|settings|plan\/summary|auth\/session)$/.test(line))).toEqual([]);
    await expect(page.locator('[data-testid^="toast-"]')).toHaveCount(0); // no Undo toast
    await expect(page.getByText('Undo', { exact: false })).toHaveCount(0);

    // no editing control: the table holds no input, select, textarea or editable element, and no row checkbox, drag handle or ⋮ menu
    const table = page.getByTestId('projects-table');
    await expect(table.locator('input, select, textarea, [contenteditable], [draggable="true"]')).toHaveCount(0);
    await expect(table.locator('[aria-readonly], [role="checkbox"], [role="menu"]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /new|delete|edit|bulk/i })).toHaveCount(0);
    await page.getByTestId('projects-view-cards').click();
    await expect(page.getByTestId('projects-cards').locator('input, select, textarea, [contenteditable]')).toHaveCount(0);
  });
});

test.describe('Projects states', () => {
  test('loading, empty, filtered-empty and error states: skeleton while loading, "No projects yet", "No projects match the filters." with Clear filters, and a problem with Retry that reads again', async ({ page, site }) => {
    await page.clock.setFixedTime(FIXED_TIME);
    let mode: 'hold' | 'empty' | 'fail' | 'real' = 'hold';
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    await page.route('**/api/v1/plan/projects*', async (route) => {
      const url = new URL(route.request().url());
      if (url.searchParams.get('fields') === 'id') return route.continue();
      if (mode === 'hold') {
        await gate;
        return route.continue();
      }
      if (mode === 'empty') {
        const response = await route.fetch();
        const body = (await response.json()) as { data: unknown[] };
        body.data = [];
        return route.fulfill({ response, json: body });
      }
      if (mode === 'fail') return route.fulfill({ status: 500, contentType: 'application/problem+json', body: JSON.stringify({ type: 'about:blank', title: 'Something went wrong', status: 500, detail: 'The projects could not be read.', code: 'internal_error' }) });
      return route.continue();
    });
    await signedIn(page, site, '/projects');
    const loading = page.getByTestId('state-loading-projects');
    await expect(loading).toBeVisible();
    await expect(loading).toHaveAttribute('aria-busy', 'true');
    release();
    await expect(page.getByTestId('projects-ready')).toBeAttached();

    mode = 'empty';
    await page.goto(`${site.api.baseUrl}/projects`);
    await expect(page.getByTestId('state-empty-projects')).toContainText('No projects yet');
    await expect(page.getByTestId('state-empty-projects').getByRole('button', { name: 'New project' })).toBeVisible(); // OWN-D112 (UI-926 Entry)
    await expectNoSeriousViolations(page, 'the empty Projects page');
    await page.goto(`${site.api.baseUrl}/projects?q=zzzz-nothing`);
    const filtered = page.getByTestId('state-filtered-empty-projects');
    await expect(filtered).toContainText('No projects match the filters.');
    await expect(filtered).toContainText('Text: zzzz-nothing');
    await expectNoSeriousViolations(page, 'the filtered-empty Projects page');

    mode = 'fail';
    await page.goto(`${site.api.baseUrl}/projects`);
    const error = page.getByTestId('state-error-projects');
    await expect(error).toBeVisible();
    await expect(error).toContainText('Something went wrong');
    await expectNoSeriousViolations(page, 'the Projects error state');
    mode = 'real';
    await error.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByTestId('projects-ready')).toBeAttached();
    await expect(page.getByTestId('state-error-projects')).toHaveCount(0);
    await page.goto(`${site.api.baseUrl}/projects?q=zzzz-nothing`);
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(page.locator('[data-testid^="projects-card-link-"]')).toHaveCount(9);
  });

  test('the controls of the screen are reachable with Tab in a sensible order and the grouped table passes axe', async ({ page, site }) => {
    await open(page, site, '/projects?view=table&groupBy=group');
    await expectNoSeriousViolations(page, 'the grouped Projects table');
    await page.getByTestId('projects-view-table').focus();
    const reached: (string | null)[] = [];
    for (let step = 0; step < 7; step += 1) {
      await page.keyboard.press('Tab');
      reached.push(await page.evaluate<string | null>("document.activeElement && (document.activeElement.getAttribute('data-testid') || document.activeElement.getAttribute('id'))"));
    }
    expect(reached.slice(0, 4)).toEqual(['projects-select-groupby', 'projects-select-preset', 'projects-button-columns', 'projects-input-closed']);
  });
});

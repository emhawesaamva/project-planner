// P8 (R1.23): the Dependencies screen at /dependencies on the synthetic `plan` fixture with the fixed clock (UI-921: the
// server runs with PP_TEST_NOW and the browser with page.clock, today 2026-12-04, soon window 30 days, so "soon" ends 2027-01-03).
// Figures are asserted against the API's own `plan.dependencyTracker` answer and against the numbers of Part 9 / QA-208. This
// file writes nothing (its database is shared): the writes are in `e2e/p08-dependencies-entry` (R2-DEPS, OWN-D127). The explain popover
// (P08-AC-09: retired with R3-EXPLAIN, OWN-D138), the project page section (R1-PAGE: P08-AC-08) and roles (R4-ACCOUNTS: P08-AC-10, S08-3, -6) are other slices.
import { test, expect, expectNoSeriousViolations, signedIn, FIXED_TIME } from '../support/site.ts';
import type { Page, Route } from '@playwright/test';

type Site = Parameters<typeof signedIn>[1];

interface ApiRow { dependencyId: string; projectKey: string; projectTitle: string; milestoneNumber: number | null; need: string | null; needFrom: string; owner: string; notes: string[]; landsLate: boolean }
interface ApiGroup { key: string; name: string; type: string; state: string; need: string | null; owners: string[]; firstDependencyId: string | null; rows: ApiRow[] }
interface ApiTracker { today: string; soonUntil: string; groups: ApiGroup[]; counts: { rows: number; open: number; overdue: number; soon: number; later: number; nodate: number; done: number; noOwner: number } }

const slug = (key: string): string => key.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

async function readTracker(page: Page, site: Site, query = ''): Promise<ApiTracker> {
  const response = await page.request.get(`${site.api.baseUrl}/api/v1/plan/dependency-tracker${query}`);
  expect(response.status()).toBe(200);
  return ((await response.json()) as { data: ApiTracker }).data;
}

async function open(page: Page, site: Site, path = '/dependencies'): Promise<void> {
  await page.clock.setFixedTime(FIXED_TIME);
  await signedIn(page, site, path);
  await expect(page.getByTestId('deps-ready')).toBeAttached();
}

const namesIn = async (page: Page, section: string): Promise<string[]> => page.getByTestId(`deps-section-${section}`).locator('button[data-line-button]').evaluateAll((nodes) => nodes.map((node) => (node.textContent ?? '').replace(/^[▸▾]/, '').trim()));
const focusedLine = (page: Page): Promise<string | null> => page.locator(':focus').getAttribute('data-line-button');

test.describe('Dependencies', () => {
  test('P08-AC-01 [e2e] the KPI tiles equal plan.dependencyTracker.counts for the fixture clock: Overdue 1, Due in the next 30 days 3, Later 2, No date 3, Tied to finished work 0, no owner 2', async ({ page, site }) => {
    await open(page, site);
    const tracker = await readTracker(page, site);
    expect(tracker.counts).toEqual({ rows: 12, open: 9, overdue: 1, soon: 3, later: 2, nodate: 3, done: 0, noOwner: 2 }); // the QA-208 worksheet
    const value = async (tile: string): Promise<number> => Number(await page.getByTestId(`deps-kpi-value-${tile}`).innerText());
    expect(await value('open')).toBe(tracker.counts.open);
    expect(await value('overdue')).toBe(1);
    expect(await value('soon')).toBe(3);
    expect(await value('nodate')).toBe(3);
    expect(await value('noOwner')).toBe(2);
    expect(await value('done')).toBe(0);
    await expect(page.getByTestId('deps-kpi-soon')).toContainText('Due in 30 days');
    // Later has no tile in UI-520; its count is the heading count of its section
    await expect(page.getByTestId('deps-section-count-later')).toHaveText('2');
    // the tiles are buttons with aria-pressed; "Open" is pressed until a tile narrows the view
    await expect(page.getByTestId('deps-kpi-open')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('deps-kpi-noOwner').click();
    await expect(page).toHaveURL(/show=noOwner/);
    await expect(page.getByTestId('deps-kpi-noOwner')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('deps-kpi-open')).toHaveAttribute('aria-pressed', 'false');
    expect([...(await namesIn(page, 'soon')), ...(await namesIn(page, 'nodate'))]).toEqual(['Year-end change freeze', 'Backfill for Devon']);
    await expect(page.getByTestId('deps-section-overdue')).toHaveCount(0);
    expect(await value('overdue')).toBe(1); // the tiles keep the plan's counts while a view is chosen
    await page.getByTestId('deps-kpi-noOwner').click(); // a second click clears the view
    await expect(page).not.toHaveURL(/show=/);
    await expect(page.getByTestId('deps-section-overdue')).toBeVisible();
    await page.getByTestId('deps-kpi-overdue').click();
    expect(await namesIn(page, 'overdue')).toEqual(['Vendor licence key']);
    await expect(page.getByTestId('deps-section-soon')).toHaveCount(0);
    await page.getByTestId('deps-kpi-open').click();
    await expect(page).not.toHaveURL(/show=/);
  });

  test('P08-AC-02 [e2e] sections appear in the order Overdue, Due in the next 30 days, Later, No date (Tied to finished work is hidden while empty); the "Vendor licence key" line is Overdue with two rows (Alpha, Beta) owned by Quinn', async ({ page, site }) => {
    await open(page, site);
    const sections = await page.locator('[data-testid^="deps-section-"][data-testid$="overdue"], [data-testid^="deps-section-"]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-testid') ?? '').filter((id) => /^deps-section-(overdue|soon|later|nodate|done)$/.test(id)));
    expect(sections).toEqual(['deps-section-overdue', 'deps-section-soon', 'deps-section-later', 'deps-section-nodate']); // empty sections are hidden (UI-521)
    await expect(page.getByTestId('deps-section-overdue').getByRole('heading', { level: 2 })).toContainText('Overdue · 1');
    await expect(page.getByTestId('deps-section-soon').getByRole('heading', { level: 2 })).toContainText('Due in the next 30 days · 3');
    await expect(page.getByTestId('deps-section-later').getByRole('heading', { level: 2 })).toContainText('Later · 2');
    await expect(page.getByTestId('deps-section-nodate').getByRole('heading', { level: 2 })).toContainText('No date · 3');
    await expect(page.getByTestId('deps-hint-overdue')).toHaveText('The needed-by date has passed and the dependency is still open.');
    await expect(page.getByTestId('deps-hint-nodate')).toHaveText('No needed-by date and no milestone with a date to take one from. Add a date or tie it to a milestone.');

    // the order inside the fixture's sections is the engine's (need ascending, null last, then first appearance; OWN-D24 dropped the rank tie-break)
    expect(await namesIn(page, 'soon')).toEqual(['Trainer availability', 'Choose hosting option', 'Year-end change freeze']);
    expect(await namesIn(page, 'later')).toEqual(['Gamma Hand-over milestone 3', 'Alpha Upgrade milestone 1']);
    expect(await namesIn(page, 'nodate')).toEqual(['Delta', 'Reporting platform choice', 'Backfill for Devon']);

    const tracker = await readTracker(page, site);
    const vendor = tracker.groups.find((group) => group.name === 'Vendor licence key');
    expect(vendor?.state).toBe('overdue');
    const vendorLine = page.getByTestId(`deps-line-${slug(vendor?.key ?? '')}`);
    expect(await namesIn(page, 'overdue')).toEqual(['Vendor licence key']);
    await expect(vendorLine.getByTestId(`deps-chip-projects-${slug(vendor?.key ?? '')}`)).toHaveText('2 projects');
    await expect(vendorLine.getByTestId(`deps-owner-${slug(vendor?.key ?? '')}`)).toContainText('Quinn');
    await expect(vendorLine.getByRole('link')).toHaveText(['Beta Migration', 'Alpha Upgrade']);
    // expanding it shows one row per project, each with its own project link
    await page.getByTestId(`deps-toggle-${slug(vendor?.key ?? '')}`).click();
    const detail = page.getByTestId(`deps-detail-${slug(vendor?.key ?? '')}`);
    await expect(detail.locator('[data-testid^="deps-row-"]')).toHaveCount(2);
    await expect(detail.getByRole('link')).toHaveText(['Beta Migration', 'Alpha Upgrade']);
    await expect(detail.getByRole('link').first()).toHaveAttribute('href', /^\/projects\/beta-migration#project-row-dependency-dep_/); // UC-46 (OWN-D63)
    // a line without an owner shows the critical chip, not an empty cell
    await expect(page.getByTestId('deps-section-soon').getByText('No owner')).toHaveCount(1);
  });

  test('P08-AC-03 [e2e] each line shows its needed-by date and the source of it; a line without a date reads "No date"; Beta\'s row on Alpha milestone 1 carries "Lands late"', async ({ page, site }) => {
    await open(page, site);
    const tracker = await readTracker(page, site);
    const group = (name: string): ApiGroup => {
      const found = tracker.groups.find((g) => g.name === name);
      if (!found) throw new Error(`no line ${name}`);
      return found;
    };
    const need = (name: string) => page.getByTestId(`deps-need-${slug(group(name).key)}`);
    await expect(need('Vendor licence key')).toContainText('12/1/26');
    await expect(need('Vendor licence key')).toContainText('needed-by date on the dependency'); // the earliest row's date is a date typed on the dependency
    await expect(need('Trainer availability')).toContainText('12/11/26');
    await expect(need('Year-end change freeze')).toContainText('12/21/26');
    await expect(need('Year-end change freeze')).toContainText('window'); // an event line takes the start of its window (this one has no `windowFinish`, so the text is just "window")
    await expect(need('Alpha Upgrade milestone 1')).toContainText('2/15/27');
    await expect(need('Backfill for Devon')).toContainText('No date');
    await expect(need('Backfill for Devon')).not.toContainText('Feb');
    // the source text is the engine's `needFrom` of the row `firstDependencyId` names, in the words of UI-522
    for (const g of tracker.groups.filter((x) => x.need !== null)) {
      const first = g.rows.find((r) => r.dependencyId === g.firstDependencyId);
      const text = first?.needFrom === 'window' ? 'window' : first?.needFrom === 'milestone' ? `date of ${first.projectTitle} milestone ${first.milestoneNumber}` : 'needed-by date on the dependency';
      await expect(page.getByTestId(`deps-need-from-${slug(g.key)}`), g.name).toContainText(text);
    }

    // Beta's row on Alpha milestone 1: Lands late, with the engine's note; Zeta's row is not flagged
    const alphaKey = slug(group('Alpha Upgrade milestone 1').key);
    const alphaLine = page.getByTestId(`deps-line-${alphaKey}`);
    await expect(alphaLine.getByText('Lands late', { exact: true })).toHaveCount(1);
    await expect(alphaLine.getByTestId(`deps-waiting-${alphaKey}`).locator('li', { hasText: 'Beta Migration' })).toContainText('Lands late');
    await expect(alphaLine.getByTestId(`deps-waiting-${alphaKey}`).locator('li', { hasText: 'Zeta Portal Refresh' })).not.toContainText('Lands late');
    await expect(page.getByTestId(`deps-notes-${alphaKey}`)).toContainText('Lands late for Beta Migration: Alpha Upgrade milestone 1 is due 2/17/27');
    await page.getByTestId(`deps-toggle-${alphaKey}`).click();
    const betaRow = group('Alpha Upgrade milestone 1').rows.find((r) => r.projectKey === 'beta-migration');
    await expect(page.getByTestId(`deps-chip-lands-late-${betaRow?.dependencyId}`)).toBeVisible();
    // the conflict row of the Reporting platform choice line shows its note and no date
    await expect(page.getByTestId(`deps-notes-${slug(group('Reporting platform choice').key)}`)).toContainText('Conflict to resolve');
    // OWN-D14: a dependency has no internal notes any more, so the name carries no hover text
    await expect(page.getByTestId(`deps-toggle-${slug(group('Vendor licence key').key)}`)).not.toHaveAttribute('title', /.+/);
  });

  test('P08-AC-06 [e2e] filters Goal, Person and Type apply as the legacy tracker (server-side, in the URL); Quinn keeps the Vendor line first, and Quinn with Type Vendor shows only the Vendor line', async ({ page, site }) => {
    await open(page, site);
    const people = (await (await page.request.get(`${site.api.baseUrl}/api/v1/people`)).json()) as { data: { id: string; name: string }[] };
    const quinn = people.data.find((person) => person.name === 'Quinn');
    expect(quinn, 'the fixture has a person named Quinn').toBeDefined();
    // OWN-D98, owner 2026-12-30: the People filter offers team members and project managers, and no consultant (Quinn) or stakeholder (Riley); a link to one works
    const riley = people.data.find((person) => person.name === 'Riley');
    expect(riley, 'the fixture has a person named Riley').toBeDefined();
    await page.getByTestId('filter-button-person').click();
    await expect(page.getByTestId(`filter-option-person-${riley?.id}`)).toHaveCount(0);
    await expect(page.getByTestId(`filter-option-person-${quinn?.id}`)).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.goto(`${site.api.baseUrl}/dependencies?person=${quinn?.id}`);
    await expect(page.getByTestId(`filter-chip-person-${quinn?.id}`)).toContainText('Person: Quinn');
    await expect(page.getByTestId('deps-ready')).toBeAttached();
    // The filter is the server's (API 4.6: `person` keeps the projects the person holds an assignment, milestone or dependency in,
    // BR-GEN-11), so Quinn, who owns only the Vendor line but through it belongs to Alpha and Beta, keeps those projects' lines too
    // (R1P8-D5 records the difference from the wording of this criterion). The Vendor line is first and owned by Quinn.
    const quinnOnly = await readTracker(page, site, `?person=${quinn?.id}`);
    expect(quinnOnly.groups.map((group) => group.name)).toEqual(['Vendor licence key', 'Choose hosting option', 'Year-end change freeze', 'Alpha Upgrade milestone 1']);
    await expect(page.locator('button[data-line-button]')).toHaveCount(4);
    expect(await namesIn(page, 'overdue')).toEqual(['Vendor licence key']);
    await expect(page.getByTestId('deps-section-nodate')).toHaveCount(0);
    await expect(page.getByTestId('deps-kpi-value-open')).toHaveText(String(quinnOnly.counts.open));
    await expect(page.getByTestId('filter-count')).toHaveText('4 dependencies');
    await page.keyboard.press('Escape');

    // Type: a second filter written after the first one keeps it (every URL write starts from the live URL)
    await page.getByTestId('deps-filter-button-type').click();
    await page.getByTestId('deps-filter-option-type-vendor').click();
    await expect(page).toHaveURL(/type=vendor/);
    await expect(page).toHaveURL(new RegExp(`person=${quinn?.id}`));
    await expect(page.getByTestId('deps-chip-type-vendor')).toBeVisible();
    // Quinn and Vendor leave only the Vendor line
    await expect(page.locator('button[data-line-button]')).toHaveCount(1);
    expect(await namesIn(page, 'overdue')).toEqual(['Vendor licence key']);
    await expect(page.getByTestId('deps-section-soon')).toHaveCount(0);
    await expect(page.getByTestId('deps-kpi-value-open')).toHaveText('1');
    await page.getByTestId('deps-filter-option-type-vendor').click();
    await expect(page).not.toHaveURL(/type=/);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Clear all' }).click();
    await expect(page.locator('button[data-line-button]')).toHaveCount(9);

    // Type alone narrows the groups server-side
    await page.goto(`${site.api.baseUrl}/dependencies?type=decision`);
    await expect(page.getByTestId('deps-ready')).toBeAttached();
    const decisions = await readTracker(page, site, '?type=decision');
    expect((await page.locator('button[data-line-button]').allTextContents()).map((text) => text.replace(/^[▸▾]/, '').trim()).sort()).toEqual(decisions.groups.map((group) => group.name).sort());
    await expect(page.getByTestId('deps-kpi-value-open')).toHaveText(String(decisions.counts.open));
    // Goal: the shared filter bar
    const goals = (await (await page.request.get(`${site.api.baseUrl}/api/v1/goals`)).json()) as { data: { id: string; name: string }[] };
    const goal = goals.data[0];
    await page.goto(`${site.api.baseUrl}/dependencies?goal=${goal?.id}`);
    await expect(page.getByTestId('deps-ready')).toBeAttached();
    const byGoal = await readTracker(page, site, `?goal=${goal?.id}`);
    await expect(page.locator('button[data-line-button]')).toHaveCount(byGoal.groups.length);
  });

  test('P08-AC-07 [e2e] the empty texts: "No dependencies match the filters." with the filters on and "No dependencies recorded" when the plan has none', async ({ page, site }) => {
    await open(page, site);
    const people = (await (await page.request.get(`${site.api.baseUrl}/api/v1/people`)).json()) as { data: { id: string; name: string }[] };
    const quinn = people.data.find((person) => person.name === 'Quinn');
    // Quinn's projects have no staffing line, so Quinn and Staffing leave nothing
    await page.goto(`${site.api.baseUrl}/dependencies?person=${quinn?.id}&type=staffing`);
    const filtered = page.getByTestId('state-filtered-empty-deps');
    await expect(filtered).toBeVisible();
    await expect(filtered).toContainText('No dependencies match the filters.');
    await expect(filtered).toContainText('Type: Staffing');
    await expect(page.getByTestId('state-empty-deps')).toHaveCount(0);
    await expectNoSeriousViolations(page, 'the filtered-empty state');
    await filtered.getByRole('button', { name: 'Clear filters' }).click();
    await expect(page.locator('button[data-line-button]')).toHaveCount(9);
    await expect(page).not.toHaveURL(/person=|type=/);

    // a tile whose count is zero ("Tied to finished work") shows the same text
    await page.getByTestId('deps-kpi-done').click();
    await expect(page.getByTestId('state-filtered-empty-deps')).toContainText('No dependencies match the filters.');
    await page.getByTestId('deps-kpi-open').click();

    // the plan has no dependency at all
    const none = async (route: Route) => {
      const response = await route.fetch();
      const body = (await response.json()) as { data: ApiTracker };
      body.data.groups = [];
      body.data.counts = { rows: 0, open: 0, overdue: 0, soon: 0, later: 0, nodate: 0, done: 0, noOwner: 0 };
      await route.fulfill({ response, json: body });
    };
    await page.route('**/api/v1/plan/dependency-tracker*', none);
    await page.goto(`${site.api.baseUrl}/dependencies`);
    await expect(page.getByTestId('state-empty-deps')).toContainText('No dependencies recorded');
    await expect(page.getByTestId('state-filtered-empty-deps')).toHaveCount(0);
    await expect(page.locator('#main').locator('button, input, textarea, select', { hasNot: page.locator('nothing') }).filter({ hasText: /Add|Create|New/ })).toHaveCount(0); // a dependency is added on its project page; the header's Add (R3-NAV) adds no dependency
    await expectNoSeriousViolations(page, 'the empty state');
  });

  test('P08-AC-11 [e2e] keyboard: arrows move across the lines (one tab stop), Enter expands, Esc closes and focus returns to the line; `v` opens Resolve for the focused line and Esc closes it with nothing sent; axe scan finds nothing serious', async ({ page, site }) => {
    await open(page, site);
    await expectNoSeriousViolations(page, 'the Dependencies screen');
    const tracker = await readTracker(page, site);
    const keys = tracker.groups.map((group) => group.key);

    // one tab stop for all lines: only the first line button is tabbable
    await expect(page.locator('button[data-line-button][tabindex="0"]')).toHaveCount(1);
    await page.getByTestId(`deps-toggle-${slug(keys[0] ?? '')}`).focus();
    expect(await focusedLine(page)).toBe(keys[0]);
    await page.keyboard.press('ArrowDown');
    expect(await focusedLine(page)).toBe(keys[1]);
    await page.keyboard.press('ArrowDown');
    expect(await focusedLine(page)).toBe(keys[2]); // across the section boundary too (overdue -> soon -> ...)
    await page.keyboard.press('End');
    expect(await focusedLine(page)).toBe(keys[keys.length - 1]);
    await page.keyboard.press('ArrowDown');
    expect(await focusedLine(page)).toBe(keys[keys.length - 1]); // stops at the last line
    await page.keyboard.press('Home');
    expect(await focusedLine(page)).toBe(keys[0]);
    await page.keyboard.press('ArrowUp');
    expect(await focusedLine(page)).toBe(keys[0]);
    await expect(page.locator('button[data-line-button][tabindex="0"]')).toHaveCount(1); // the tab stop follows the focus

    // Enter expands; the button reports it; Esc collapses and focus is on the line again
    await page.keyboard.press('Enter');
    const first = page.getByTestId(`deps-toggle-${slug(keys[0] ?? '')}`);
    await expect(first).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByTestId(`deps-detail-${slug(keys[0] ?? '')}`)).toBeVisible();
    await expectNoSeriousViolations(page, 'the Dependencies screen with a line expanded');
    await page.keyboard.press('Escape');
    await expect(first).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByTestId(`deps-detail-${slug(keys[0] ?? '')}`)).toHaveCount(0);
    await expect.poll(() => focusedLine(page)).toBe(keys[0]);
    // Esc on a collapsed line does nothing
    await page.keyboard.press('Escape');
    await expect(first).toBeFocused();

    // R2-DEPS: `v` opens the Resolve dialog of the focused line; Esc closes it, the line has the keyboard again and nothing was sent. With a modifier it is not ours.
    const writes: string[] = [];
    page.on('request', (request) => { if (request.method() !== 'GET') writes.push(request.url()); });
    const resolve = page.getByRole('dialog', { name: 'Resolve dependency' });
    await page.keyboard.press('Control+v');
    await expect(resolve).toHaveCount(0);
    await page.keyboard.press('v');
    await expect(resolve).toContainText(tracker.groups[0]?.name ?? '');
    await page.keyboard.press('Escape');
    await expect(resolve).toHaveCount(0);
    await expect(first).toBeFocused();
    expect(writes).toEqual([]);

    // the section headings are buttons too: Enter collapses a section and its lines leave the arrow order
    await page.getByTestId('deps-section-toggle-soon').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('deps-section-toggle-soon')).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByTestId('deps-section-soon').locator('button[data-line-button]')).toHaveCount(0);
    await page.getByTestId(`deps-toggle-${slug(keys[0] ?? '')}`).focus();
    await page.keyboard.press('ArrowDown');
    expect(await focusedLine(page)).toBe(tracker.groups.find((group) => group.state === 'later')?.key);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Space');
    await expect(page.getByTestId('deps-section-soon')).toBeVisible();
  });

  test('S08-4 [e2e] keyboard: on the Alpha-milestone-1 line only ↓, Enter, `v` and Esc are used: the shared line expands to Beta\'s and Zeta\'s rows, `v` offers to resolve both, and focus returns to the line on Esc', async ({ page, site }) => {
    await open(page, site);
    const tracker = await readTracker(page, site);
    const keys = tracker.groups.map((group) => group.key);
    const alpha = tracker.groups.find((group) => group.name === 'Alpha Upgrade milestone 1');
    const target = keys.indexOf(alpha?.key ?? '');
    expect(target).toBeGreaterThan(0);
    await page.getByTestId(`deps-toggle-${slug(keys[0] ?? '')}`).focus();
    for (let step = 0; step < target; step += 1) await page.keyboard.press('ArrowDown');
    expect(await focusedLine(page)).toBe(alpha?.key);
    await page.keyboard.press('Enter');
    const detail = page.getByTestId(`deps-detail-${slug(alpha?.key ?? '')}`);
    await expect(detail.locator('[data-testid^="deps-row-"]')).toHaveCount(2);
    await expect(detail.locator('[data-testid^="deps-row-"]').nth(0)).toContainText('Beta Migration');
    await expect(detail.locator('[data-testid^="deps-row-"]').nth(0)).toContainText('milestone 2');
    await expect(detail.locator('[data-testid^="deps-row-"]').nth(1)).toContainText('Zeta Portal Refresh');
    await expect(detail.locator('[data-testid^="deps-row-"]').nth(1)).toContainText('no milestone');
    // R2-DEPS: `v` offers both projects; Esc closes the dialog only, and the line stays expanded
    await page.keyboard.press('v');
    await expect(page.getByRole('dialog', { name: 'Resolve dependency' }).getByRole('checkbox')).toHaveCount(2);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(await focusedLine(page)).toBe(alpha?.key);
    await expect(detail).toBeVisible();
    // focus may be anywhere inside the expanded line; Esc still closes it and returns to the line
    await detail.getByRole('link', { name: 'Zeta Portal Refresh' }).focus();
    await page.keyboard.press('Escape');
    await expect(detail).toHaveCount(0);
    await expect.poll(() => focusedLine(page)).toBe(alpha?.key);
    await expectNoSeriousViolations(page, 'the Dependencies screen after Esc');
  });
});

test.describe('Dependencies states', () => {
  test('loading, error and Retry each have their test id; the lines have Edit and Resolve and no field until one is opened', async ({ page, site }) => {
    // loading: a slow answer shows the skeleton region first
    await page.route('**/api/v1/plan/dependency-tracker*', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 700));
      await route.continue();
    });
    await page.clock.setFixedTime(FIXED_TIME);
    await signedIn(page, site, '/dependencies');
    await expect(page.getByTestId('state-loading-deps')).toBeVisible();
    await expect(page.getByTestId('state-loading-deps')).toHaveAttribute('aria-busy', 'true');
    await expect(page.getByTestId('deps-ready')).toBeAttached();
    await page.unroute('**/api/v1/plan/dependency-tracker*');

    // R2-DEPS: one Edit and one Resolve per line; the fields are in their dialogs
    await expect(page.getByRole('button', { name: /^Resolve dependency/ })).toHaveCount(9);
    await expect(page.getByRole('button', { name: /^Edit dependency/ })).toHaveCount(9);
    await expect(page.getByTestId('deps-sections').locator('input, textarea, select')).toHaveCount(0);

    // error: a 500 problem shows the problem, its request id and Retry
    let failing = true;
    await page.route('**/api/v1/plan/dependency-tracker*', async (route) => {
      if (!failing) { await route.continue(); return; }
      await route.fulfill({ status: 500, headers: { 'content-type': 'application/problem+json', 'x-request-id': 'req_stub0000000000000000000000' }, body: JSON.stringify({ type: 'urn:pp:problem:internal', title: 'Something went wrong', status: 500, detail: 'The tracker could not be read.', instance: '/', code: 'internal', requestId: 'req_stub0000000000000000000000' }) });
    });
    await page.goto(`${site.api.baseUrl}/dependencies`);
    const error = page.getByTestId('state-error-deps');
    await expect(error).toBeVisible();
    await expect(error).toContainText('Something went wrong');
    await expectNoSeriousViolations(page, 'the error state');
    failing = false;
    await error.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByTestId('deps-ready')).toBeAttached();
    await expect(page.locator('button[data-line-button]')).toHaveCount(9);
  });
});

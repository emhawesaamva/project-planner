// P7 (R1.22): the read-only Workload page at /workload on the synthetic `plan` fixture with the fixed clock (UI-921: the server runs
// with PP_TEST_NOW and the browser with page.clock, today 2026-12-04). Figures are asserted against the API's own `plan.load`
// answer read through the page's cookie session, and against the numbers of the specification where it names them. The
// capacity dialog is tested in e2e/p07-capacity (OWN-D132), the Person page in e2e/p07-person and the saves of the cell drawer in e2e/r3-load-drawer
// (OWN-D141): nothing here writes. The drawer kept the test ids `load-popover*` of the popover it replaced. The quarter grain (R4-QGRAIN) is not built.
import { test, expect, expectNoSeriousViolations, signedIn, FIXED_TIME } from '../support/site.ts';
import type { Page } from '@playwright/test';

type Site = Parameters<typeof signedIn>[1];

interface ApiRow { personId: string; name: string; kind: string; allocated: number[]; assigned: boolean[]; band: string[]; over: boolean[]; cell: string[]; availability: (number | null)[]; workDays: number[]; availableDays: number[] }
interface ApiContribution { rowKey: string; ym: string; label: string; projectId: string | null; projectKey?: string; allocationPercent: number | null; assignmentId: string | null; activeDays: number | null; weekdays: number; workDays: number; allocated: number; restricted: boolean }
interface ApiLoad { months: { ym: string; label: string }[]; rows: ApiRow[]; team: number[]; teamAvailableDays: number[]; contributions: ApiContribution[]; unownedProjectIds: string[] }

async function readLoad(page: Page, site: Site, query = ''): Promise<ApiLoad> {
  const response = await page.request.get(`${site.api.baseUrl}/api/v1/plan/load${query}`);
  expect(response.status()).toBe(200);
  return ((await response.json()) as { data: ApiLoad }).data;
}
const byName = (load: ApiLoad, name: string): ApiRow => {
  const found = load.rows.find((row) => row.name === name);
  if (!found) throw new Error(`no row for ${name}`);
  return found;
};
const monthIndex = (load: ApiLoad, ym: string): number => load.months.findIndex((month) => month.ym === ym);
const cell = (page: Page, row: ApiRow, ym: string) => page.getByTestId(`load-cell-${row.personId}-${ym}`);
const shown = (value: number): string => String(Number(value.toFixed(3)));

async function open(page: Page, site: Site, path = '/workload'): Promise<void> {
  await page.clock.setFixedTime(FIXED_TIME);
  await signedIn(page, site, path);
  await expect(page.getByTestId('load-ready')).toBeAttached();
}

test.describe('Load', () => {
  // OWN-D38: the load of a work project is the work its End date counts: the people stop where the work ends and the last day is only partly used.
  // On the plan fixture (today 2026-12-04; derived in fixtures/synthetic/test/p05/load.test.ts): Alpha's work ends Feb 24 (17 6/7 days), Beta's Feb 4,
  // Gamma's Dec 30 (21 46/53 December days), Delta's Dec 15 (10 1/7 December days), Epsilon's Jan 12. OWN-D40: New Hire is on the event Eta from its start.
  // These figures follow the API-level numbers checked there; this spec was updated without a browser run.
  test('P07-AC-02 [e2e] Avery in February reads 47% (47.0) in band light, Blake in December 57% (57.0: Delta 70 x 7 1/7 / 22 + Gamma 40 x 18 46/53 / 22, from today Dec 4, OWN-D49) in band light with no ▲ mark, Devon in December 48% with his availability unset', async ({ page, site }) => {
    await open(page, site);
    const load = await readLoad(page, site);
    const avery = byName(load, 'Avery');
    const blake = byName(load, 'Blake');
    const devon = byName(load, 'Devon');
    const feb = monthIndex(load, '2027-02');
    const dec = monthIndex(load, '2026-12');
    expect(avery.allocated[feb]).toBeCloseTo((50 * (18 - 1 / 7)) / 19, 9); // 46.992481 (February has 19 working days, OWN-D99)
    await expect(cell(page, avery, '2027-02')).toHaveText(`${Math.round(avery.allocated[feb] as number)}%`);
    await expect(cell(page, avery, '2027-02')).toHaveText('47%');
    await expect(cell(page, avery, '2027-02')).toHaveAttribute('data-band', 'light');
    await expect(page.getByTestId(`load-marks-${avery.personId}-2027-02`)).toHaveCount(0);
    expect(blake.allocated[dec]).toBeCloseTo((70 * (8 - 6 / 7)) / 22 + (40 * (19 - 7 / 53)) / 22, 9); // 57.033 (December has 22 working days, OWN-D99)
    await expect(cell(page, blake, '2026-12')).toHaveText('57%');
    await expect(cell(page, blake, '2026-12')).toHaveAttribute('data-band', 'light'); // was 110% and heavy before OWN-D38: nobody on the fixture is over 100% now
    await expect(page.getByTestId(`load-marks-${blake.personId}-2026-12`)).toHaveCount(0);
    expect(devon.allocated[dec]).toBeCloseTo((55 * 19) / 22, 9); // Beta 30 + Epsilon 25 on Dec 4-31, 19 of 22 working days (OWN-D49, OWN-D99) = 47.5
    await expect(cell(page, devon, '2026-12')).toHaveText('48%');
    await expect(cell(page, devon, '2026-12')).toHaveAttribute('data-band', 'light');
    // his unset availability counts as 100%: the percentage is untouched and the row says so (UI-477, BR-LOAD-9)
    expect(devon.availability[dec]).toBeNull();
    await expect(page.getByTestId(`load-availability-${devon.personId}`)).toHaveText('not set (counted 100%)');
    await expect(page.getByTestId(`load-availability-${blake.personId}`)).toHaveText('80% capacity'); // OWN-D46
    // every cell of the table is the API's figure and the API's band
    for (const row of load.rows) {
      for (const [index, month] of load.months.entries()) {
        const locator = cell(page, row, month.ym);
        await expect(locator).toHaveAttribute('data-band', row.band[index] as string);
        await expect(locator).toHaveText(row.assigned[index] ? `${Math.round(row.allocated[index] as number)}%` : '—');
      }
    }
  });

  test('P07-AC-03 [e2e] the cell drawer lists the engine\'s contributions: Blake in December Delta 70% on 8 of 22 working days and Gamma 40% on 19 of 22 (from today Dec 4, OWN-D49), 57.0% in all, 10.04 days of work, with the days after the work of a project as days with no work left; Avery in February Alpha 50% on 18 of 20 weekdays = 44.6% (OWN-D38); 25 typed over Gamma\'s 40 changes the cell to the figure of the server\'s preview, before any save', async ({ page, site }) => {
    await open(page, site);
    const load = await readLoad(page, site);
    const blake = byName(load, 'Blake');
    const avery = byName(load, 'Avery');
    await cell(page, blake, '2026-12').click();
    const popover = page.getByTestId('load-popover');
    await expect(popover).toBeVisible();
    await expect(popover).toHaveAttribute('data-month', '2026-12');
    await expect(page.getByTestId('load-popover-allocated')).toContainText('57% of their available working days'); // OWN-D46, OWN-D49
    await expect(page.getByTestId('load-popover-work')).toContainText('10.04 days of work'); // Delta 7 1/7 x 0.56 = 4 + Gamma 18 46/53 x 0.32 = 6.0377 (OWN-D49)
    await expect(page.getByTestId('load-popover-availability')).toHaveText('80% capacity'); // OWN-D46
    const expected = load.contributions.filter((c) => c.rowKey === blake.personId && c.ym === '2026-12');
    expect(expected.map((c) => [c.label, c.allocationPercent, c.activeDays, c.weekdays]).sort()).toEqual([['Delta', 70, 8, 22], ['Gamma Hand-over', 40, 19, 22]]); // OWN-D38: the days up to where each project's work ends (23 and 23 before); OWN-D49: from today Dec 4 (11 and 22 before)
    await expect(popover.locator('[data-testid^="load-popover-item-"]')).toHaveCount(expected.length);
    await expect(page.getByTestId('load-popover-item-restricted-delta')).toHaveText('Delta — 70% allocated · 8 of 22 working days · 4 days of work · no work left on 11 days'); // owner 2026-12-30 ("paused" before): an entitled caller sees Delta by name; Dec 4-15 (OWN-D49: Dec 1-3 are before today and carry nothing), and Dec 16-31 after its work is done
    await expect(page.getByTestId('load-popover-item-gamma-hand-over')).toHaveText('Gamma Hand-over — 40% allocated · 19 of 22 working days · 6.04 days of work'); // Dec 4-31 (6.0377 days, OWN-D49); OWN-D99: without Dec 25 its work ends on Dec 31, so no day is paused
    // the entered allocations still add to 70 + 40 = 110; the contributions add up to the cell (57.0)
    expect(expected.reduce((sum, c) => sum + (c.allocationPercent as number), 0)).toBe(110);
    expect(expected.reduce((sum, c) => sum + c.allocated, 0)).toBeCloseTo(blake.allocated[monthIndex(load, '2026-12')] as number, 9);
    await page.keyboard.press('Escape');
    await expect(popover).toHaveCount(0);

    // editing Gamma's allocation: the new cell text is the server's (OWN-D123), and nothing is written
    const writes: string[] = [];
    page.on('request', (request) => { if (request.method() !== 'GET' && !request.url().endsWith('/changes/preview')) writes.push(request.url()); });
    await cell(page, blake, '2026-12').click();
    const gamma = expected.find((c) => c.projectKey === 'gamma-hand-over')?.assignmentId;
    await page.getByTestId(`load-allocation-${gamma}`).click();
    const answer = page.waitForResponse((response) => response.url().endsWith('/changes/preview') && response.ok());
    await page.getByTestId(`load-allocation-${gamma}-input`).fill('25');
    const changed = ((await (await answer).json()) as { data: { impact: { load: { changedCells: { personId: string; ym: string; after: number }[] } } } }).data.impact.load.changedCells.find((c) => c.personId === blake.personId && c.ym === '2026-12');
    expect(changed?.after).toBeLessThan(57);
    await expect(cell(page, blake, '2026-12')).toHaveText(`${Math.round(changed?.after ?? 0)}%`);
    await expect(page.getByTestId('load-popover-after')).toHaveText(`→ ${Math.round(changed?.after ?? 0)}% after the change`);
    await page.keyboard.press('Escape');
    await page.getByTestId('dialog-unsaved-leave').click();
    await expect(cell(page, blake, '2026-12')).toHaveText('57%');
    await page.getByTestId('load-popover-close').click();
    await expect(popover).toHaveCount(0);
    expect(writes).toEqual([]);

    await cell(page, avery, '2027-02').click();
    await expect(page.getByTestId('load-popover-allocated')).toContainText('47% of their available working days'); // OWN-D46
    await expect(page.getByTestId('load-popover-item-alpha-upgrade')).toHaveText('Alpha Upgrade — 50% allocated · 18 of 19 working days · 7.14 days of work'); // 0.4 x 17 6/7 (7.2 before OWN-D38)
    // a month without an assignment says so
    await page.keyboard.press('Escape');
    await cell(page, avery, '2027-04').click();
    await expect(page.getByTestId('load-popover-empty')).toHaveText('No assignments this month');
  });

  test('P07-AC-04 [e2e] rows are Avery, Blake, Casey, Devon, New Hire with no "Unowned" row; Zeta, Kappa and Sigma are in the "No one allocated" list; Delta is a named contribution for the owner', async ({ page, site }) => {
    await open(page, site);
    const load = await readLoad(page, site);
    const order = await page.locator('[data-testid^="load-row-"]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-testid')?.replace('load-row-', '')));
    expect(order).toEqual(load.rows.map((row) => row.personId));
    expect(load.rows.map((row) => row.name)).toEqual(['Avery', 'Blake', 'Casey', 'Devon', 'New Hire']);
    await expect(page.locator('.load-person-name')).toHaveText(['Avery', 'Blake', 'Casey', 'Devon', 'New Hire']);
    await expect(page.getByTestId('load-heatmap')).not.toContainText('Unowned');
    await expect(page.getByTestId(`load-row-${byName(load, 'New Hire').personId}`)).toContainText('planned hire');
    const list = page.getByTestId('load-no-one-allocated');
    await expect(list).toContainText('No one allocated:');
    expect(load.unownedProjectIds).toHaveLength(3);
    await expect(list.locator('a')).toHaveText(['Sigma', 'Zeta Portal Refresh', 'Kappa Vendor Review']) // OWN-D24: start-date order;
    await expect(page.getByTestId('load-unowned-zeta-portal-refresh')).toHaveAttribute('href', '/projects/zeta-portal-refresh');
    // the list adds nothing to any cell or bar: every row is a person
    expect(load.rows.every((row) => row.personId.startsWith('per_'))).toBe(true);
    // Delta is named for the owner
    await cell(page, byName(load, 'Blake'), '2026-12').click();
    await expect(page.getByTestId('load-popover-item-restricted-delta')).toContainText('Delta');
    await expect(page.getByTestId('load-popover')).not.toContainText('Restricted project');
  });

  test('P07-AC-05 [e2e] non-colour cues: a number in every cell and no ▲ mark anywhere (owner decision, 2026-12-20), a count per column, and the legend "Under 75%, 75–90%, 90–110%, 110–130%, 130–150%, Over 150%" (OWN-D72)', async ({ page, site }) => {
    await open(page, site);
    const load = await readLoad(page, site);
    await expect(page.getByTestId('load-legend').locator('li')).toHaveText(['Under 75%', '75–90%', '90–110%', '110–130%', '130–150%', 'Over 150%']);
    await expect(page.getByTestId('load-legend-note')).toHaveCount(0); // owner 2026-12-23: the sentence under the legend is removed
    await expect(page.getByTestId('load-heatmap')).not.toContainText('▲');
    await expect(page.locator('[data-testid^="load-marks-"]')).toHaveCount(0);
    // the count per column is the number of over-allocated rows (OWN-D38: none on the fixture; Blake was over in December and January while his load ran to the milestones of Jan 29)
    for (const [index, month] of load.months.entries()) {
      const count = load.rows.filter((row) => row.over[index]).length;
      await expect(page.getByTestId(`load-over-${month.ym}`)).toHaveAttribute('data-count', String(count));
      await expect(page.getByTestId(`load-over-${month.ym}`)).toHaveText(count > 0 ? `${count} over-allocated` : '—');
    }
    await expect(page.getByTestId('load-over-2026-12')).toHaveAttribute('data-count', '0');
    await expect(page.getByTestId('load-over-2026-12')).toHaveText('—');
    await expect(page.getByTestId('load-over-2027-02')).toHaveAttribute('data-count', '0');
    // a cell has an accessible name that says what colour alone would
    await expect(cell(page, byName(load, 'Blake'), '2026-12')).toHaveAccessibleName('Blake, Dec 26: 57% allocated, under 75%'); // OWN-D49 (69% before)
    await expect(cell(page, byName(load, 'Avery'), '2027-05')).toHaveAccessibleName('Avery, May 27: no assignment');
    // today's month is marked
    await expect(page.getByTestId('load-month-2026-12')).toHaveAttribute('data-today', 'true');
    await expect(page.getByTestId('load-month-2027-01')).not.toHaveAttribute('data-today', 'true');
  });

  test('P07-AC-09 [e2e] the global unit toggle changes only the days-of-work figures of the drawer (10.04 days, 75.3 hours at 7.5 a day for Blake in December, OWN-D49) while every percentage stays', async ({ page, site }) => {
    await open(page, site);
    const load = await readLoad(page, site);
    const blake = byName(load, 'Blake');
    await cell(page, blake, '2026-12').click();
    await expect(page.getByTestId('load-popover-work')).toContainText('10.04 days of work');
    await expect(page.getByTestId('load-popover-item-restricted-delta')).toContainText('4 days of work');
    await page.keyboard.press('Escape');
    await page.getByTestId('shell-user-menu').click();
    await page.getByTestId('shell-input-units-hours').check();
    await page.keyboard.press('Escape');
    await cell(page, blake, '2026-12').click();
    // (4 + 6.037736) x 7.5 = 75.283 (OWN-D49), and hours are shown with 1 decimal (BR-UNITS-1, `toDisplayHours`; unit test UI-461 in load.test.ts):
    // "75.3". The pattern /75\.28\d*/ written with OWN-D49 never matched what the rule shows (the suite was not run then).
    await expect(page.getByTestId('load-popover-work')).toContainText('75.3 hours of work (capacity 132 hours)');
    await expect(page.getByTestId('load-popover-item-restricted-delta')).toContainText('30 hours of work'); // 4 x 7.5
    // every percentage is as before
    await expect(page.getByTestId('load-popover-allocated')).toContainText('57% of their available working days'); // OWN-D46, OWN-D49
    await expect(page.getByTestId('load-popover-item-restricted-delta')).toContainText('70% allocated');
    await expect(cell(page, blake, '2026-12')).toHaveText('57%');
    await expect(page.getByTestId('load-bar-2026-12')).toHaveAttribute('data-value', String(load.team[0])); // the days behind the bar
    // owner 2026-12-30: the chart is in hours too: its axis, its tooltip and its table
    await page.keyboard.press('Escape');
    const hours = (days: number | undefined): string => String(Math.round((days ?? 0) * 7.5 * 10) / 10);
    await expect(page.getByTestId('load-chart')).toContainText('hours of work');
    await page.getByTestId('load-bar-2026-12').hover();
    await expect(page.getByTestId('load-chart-tooltip')).toContainText(`Dec 26 · Project work ${hours(load.team[0])} hours of ${hours(load.teamAvailableDays[0])} hours of capacity`);
    await expect(page.getByTestId('load-chart-tooltip')).not.toContainText('days');
    await page.getByTestId('load-chart-button-table').click();
    await expect(page.getByTestId('load-chart-table')).toContainText('Hours of capacity');
    await expect(page.getByTestId('load-chart-table').locator('tbody tr').first()).toContainText(`Dec 26${hours(load.team[0])}${hours(load.teamAvailableDays[0])}`);
    await page.getByTestId('shell-user-menu').click();
    await page.getByTestId('shell-input-units-days').check();
  });

  test('P07-AC-10 [e2e] the utilisation chart tooltip lists the month\'s contributions and clicking a bar highlights that month\'s heatmap column', async ({ page, site }) => {
    await open(page, site);
    const load = await readLoad(page, site);
    expect(load.team).toHaveLength(12);
    const bars = page.locator('[data-testid^="load-bar-"]');
    await expect(bars).toHaveCount(12);
    expect(await bars.evaluateAll((nodes) => nodes.map((node) => Number(node.getAttribute('data-value'))))).toEqual(load.team);
    // hover shows "Dec 26 · Project work 36.2 days of 98.9 days of capacity" (OWN-D46; 42.38 before OWN-D49, 47.38 before OWN-D38 and OWN-D40) and the work of each project
    await page.getByTestId('load-bar-2026-12').hover();
    const tip = page.getByTestId('load-chart-tooltip');
    await expect(tip).toBeVisible();
    await expect(tip).toContainText(`Dec 26 · Project work ${shown(load.team[0] as number)} days of ${shown(load.teamAvailableDays[0] as number)} days of capacity`); // OWN-D46
    const byProject = new Map<string, { label: string; days: number }>();
    for (const c of load.contributions.filter((entry) => entry.ym === '2026-12')) {
      const key = c.projectId ?? c.label;
      const entry = byProject.get(key) ?? { label: c.label, days: 0 };
      entry.days += c.workDays;
      byProject.set(key, entry);
    }
    expect(byProject.size).toBeGreaterThan(2);
    for (const entry of byProject.values()) await expect(tip).toContainText(`${entry.label} — ${shown(entry.days)} days`);
    await expect(tip.locator('li')).toHaveCount(byProject.size);
    await page.mouse.move(0, 0);
    await expect(tip).toHaveCount(0);
    // a click highlights the column; a second click clears it
    await expect(page.getByTestId('load-month-2027-02')).not.toHaveAttribute('data-highlight', 'true');
    await page.getByTestId('load-bar-2027-02').click();
    await expect(page.getByTestId('load-bar-2027-02')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('load-month-2027-02')).toHaveAttribute('data-highlight', 'true');
    await expect(cell(page, byName(load, 'Avery'), '2027-02').locator('xpath=..')).toHaveAttribute('data-highlight', 'true');
    await expect(page.getByTestId('load-month-2027-03')).not.toHaveAttribute('data-highlight', 'true');
    await page.getByTestId('load-bar-2027-02').click();
    await expect(page.getByTestId('load-month-2027-02')).not.toHaveAttribute('data-highlight', 'true');
    // the table twin carries the same numbers
    await page.getByTestId('load-chart-button-table').click();
    const rows = page.getByTestId('load-chart-table').locator('tbody tr');
    await expect(rows).toHaveCount(12);
    await expect(rows.nth(2)).toContainText(`Feb 27${shown(load.team[2] as number)}${shown(load.teamAvailableDays[2] as number)}`);
    await expect(page.getByTestId('load-chart-caption')).toHaveText('Project work, all people');
  });

  test('S07-4 [e2e] arrows move across the heat cells, Enter opens the drawer, Esc closes it and focus returns to the cell; ←/→ and Enter work on the chart bars', async ({ page, site }) => {
    await open(page, site);
    const load = await readLoad(page, site);
    const avery = byName(load, 'Avery');
    const blake = byName(load, 'Blake');
    // one tab stop for the whole grid (roving tabindex)
    await expect(page.locator('[data-testid^="load-cell-"][tabindex="0"]')).toHaveCount(1);
    await cell(page, avery, '2026-12').focus();
    await page.keyboard.press('ArrowRight');
    await expect(cell(page, avery, '2027-01')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(cell(page, blake, '2027-01')).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(cell(page, blake, '2026-12')).toBeFocused();
    await page.keyboard.press('End');
    await expect(cell(page, blake, '2027-11')).toBeFocused();
    await page.keyboard.press('Home');
    await expect(cell(page, blake, '2026-12')).toBeFocused();
    await page.keyboard.press('Enter');
    const popover = page.getByTestId('load-popover');
    await expect(popover).toBeVisible();
    await expect(cell(page, blake, '2026-12')).toHaveAttribute('aria-expanded', 'true');
    await expect(popover).toHaveAttribute('data-person', blake.personId);
    await page.keyboard.press('Escape');
    await expect(popover).toHaveCount(0);
    await expect(cell(page, blake, '2026-12')).toBeFocused();
    await expect(cell(page, blake, '2026-12')).toHaveAttribute('aria-expanded', 'false');
    // Space opens it too; the keyboard is in the drawer, so an arrow does not move in the table. Back in the table an arrow leaves the drawer (it is not modal)
    await page.keyboard.press('Space');
    await expect(popover).toBeVisible();
    await expect(popover.getByRole('heading', { name: 'Blake · Dec 26' })).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(popover).toHaveAttribute('data-month', '2026-12');
    await cell(page, blake, '2026-12').focus();
    await page.keyboard.press('ArrowRight');
    await expect(cell(page, blake, '2027-01')).toBeFocused();
    await expect(popover).toHaveAttribute('data-month', '2026-12');
    await page.keyboard.press('Enter'); // the next cell in the same drawer
    await expect(popover).toHaveAttribute('data-month', '2027-01');
    await page.keyboard.press('Escape');
    await expect(popover).toHaveCount(0);
    await expect(cell(page, blake, '2027-01')).toBeFocused();
    // the chart: one tab stop, arrows between months, Enter selects
    const first = page.getByTestId('load-bar-2026-12');
    await first.focus();
    await expect(page.getByTestId('load-chart-tooltip')).toBeVisible(); // focus shows what hover shows
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('load-bar-2027-01')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('load-month-2027-01')).toHaveAttribute('data-highlight', 'true');
    await page.keyboard.press('Space');
    await expect(page.getByTestId('load-month-2027-01')).not.toHaveAttribute('data-highlight', 'true');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('load-chart-tooltip')).toHaveCount(0);
  });

  test('P07-AC-13 [e2e] @visual the heatmap at 1440x900 on the plan fixture matches its snapshot (stored per platform, QA-121), and /workload and /team/:id pass the axe scan', async ({ page, site }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, site);
    await expectNoSeriousViolations(page, 'the Workload page');
    await cell(page, byName(await readLoad(page, site), 'Blake'), '2026-12').click();
    await expectNoSeriousViolations(page, 'the Workload page with a breakdown open');
    await page.keyboard.press('Escape');
    await page.getByTestId('load-bar-2026-12').click();
    await expectNoSeriousViolations(page, 'the Workload page with a column highlighted');
    await page.getByTestId('load-bar-2026-12').click();
    await page.getByTestId('load-chart-button-table').click();
    await expectNoSeriousViolations(page, 'the Workload page with the chart as a table');
    await page.getByTestId('load-chart-button-table').click();
    await page.goto(`${site.api.baseUrl}/team/${byName(await readLoad(page, site), 'Casey').personId}`);
    await expect(page.getByTestId('person-ready')).toBeAttached();
    await expectNoSeriousViolations(page, 'the Person page');
    await page.goto(`${site.api.baseUrl}/workload`);
    await expect(page.getByTestId('load-ready')).toBeAttached();
    testInfo.skip(process.platform !== 'darwin', 'visual snapshots are stored per platform and created on the owner\'s Mac (QA-121); skipped on ' + process.platform);
    await page.mouse.move(0, 0);
    await expect(page.getByTestId('load-heatmap')).toHaveScreenshot('load-heatmap.png', { maxDiffPixelRatio: 0.002, animations: 'disabled' });
  });
});

test.describe('Load range, filters and states', () => {
  test('earlier and later pan the months by three, Window returns to the default, an invalid range falls back with the notice, and the person filter keeps one row', async ({ page, site }) => {
    const ranges: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.pathname.endsWith('/plan/load')) ranges.push(`${url.searchParams.get('from') ?? ''}..${url.searchParams.get('to') ?? ''}`);
    });
    await open(page, site);
    await expect(page.locator('[data-testid^="load-month-"]')).toHaveCount(12);
    await expect(page.getByTestId('load-month-2026-12')).toBeAttached();
    await page.getByTestId('load-button-later').click();
    await expect(page).toHaveURL(/from=2027-03&to=2028-02/);
    await expect(page.getByTestId('load-month-2028-02')).toBeAttached();
    await expect(page.getByTestId('load-month-2026-12')).toHaveCount(0);
    await expect(page.getByTestId('load-ready')).toBeAttached();
    expect(ranges).toContain('2027-03..2028-02');
    await page.getByTestId('load-button-earlier').click();
    await page.getByTestId('load-button-earlier').click();
    await expect(page).toHaveURL(/from=2026-09&to=2027-08/);
    await page.getByTestId('load-button-window').click();
    await expect(page.getByTestId('load-month-2026-12')).toBeAttached();
    await expect(page).not.toHaveURL(/from=/);
    // an invalid range is never sent
    ranges.length = 0;
    await page.goto(`${site.api.baseUrl}/workload?from=2027-13`);
    await expect(page.getByTestId('load-banner-range')).toContainText("That range isn't valid — showing the default");
    await expect(page.getByTestId('load-ready')).toBeAttached();
    expect(ranges.every((range) => range === '..')).toBe(true);
    // the person filter restricts the rows
    const load = await readLoad(page, site);
    const casey = byName(load, 'Casey');
    await page.goto(`${site.api.baseUrl}/workload?person=${casey.personId}`);
    await expect(page.getByTestId('load-ready')).toBeAttached();
    await expect(page.locator('[data-testid^="load-row-"]')).toHaveCount(1);
    await expect(page.getByTestId(`load-row-${casey.personId}`)).toBeVisible();
    // owner 2026-12-30: the bars and the capacity lines are Casey's, as the tooltip is; no project is left out, so there is no note
    const values = (id: string) => page.locator(`[data-testid^="${id}-"][data-value]`).evaluateAll((nodes) => nodes.map((node) => Number(node.getAttribute('data-value'))));
    expect(await values('load-bar')).toEqual(casey.workDays);
    expect(await values('load-capacity')).toEqual(casey.availableDays);
    await expect(page.getByTestId('load-chart-caption')).toHaveText('Project work, the people shown');
    await expect(page.getByTestId('load-filter-note')).toHaveCount(0);
    // OWN-D55: no "Team and planned hires only" checkbox; an old ?kinds= link is ignored and the caption has one form
    await page.goto(`${site.api.baseUrl}/workload?kinds=team,placeholder`);
    await expect(page.getByTestId('load-ready')).toBeAttached();
    await expect(page.getByTestId('load-checkbox-kinds')).toHaveCount(0);
    await expect(page.getByTestId('load-chart-caption')).toHaveText('Project work, all people');
    await expect(page.locator('[data-testid^="load-row-"]')).toHaveCount(5);
    // OWN-D51: no "capacity is not set" note
    await expect(page.getByTestId('load-missing-capacity')).toHaveCount(0);
    // owner 2026-12-30: the page is titled Workload (OWN-D56: People)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Workload');
  });

  test('loading, empty, filtered-empty and error states, each with its test id; Retry reloads; the page has no field to type in and one Capacity action a person (OWN-D132)', async ({ page, site }) => {
    // loading: a slow answer shows the skeleton region first
    await page.route('**/api/v1/plan/load*', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 700));
      await route.continue();
    });
    await page.clock.setFixedTime(FIXED_TIME);
    await signedIn(page, site, '/workload');
    await expect(page.getByTestId('state-loading-load')).toBeVisible();
    await expect(page.getByTestId('load-ready')).toBeAttached();
    await page.unroute('**/api/v1/plan/load*');

    // nothing is edited in the table itself (no allocation field, no draft); the capacity of a person opens in a dialog (OWN-D132, e2e/p07-capacity)
    await expect(page.getByRole('button', { name: /^Capacity… of/ })).toHaveCount(5);
    await expect(page.getByRole('textbox', { name: /allocation|percent/i })).toHaveCount(0);
    await expect(page.locator('[data-testid^="load-cell-"]').first()).toHaveJSProperty('tagName', 'BUTTON');
    await expect(page.getByTestId('draft-banner')).toHaveCount(0);

    // empty: the API answers no rows and no unowned projects
    const emptyAnswer = async (route: Parameters<Parameters<Page['route']>[1]>[0]) => {
      const response = await route.fetch();
      const body = (await response.json()) as { data: { rows: unknown[]; contributions: unknown[]; unownedProjectIds: string[]; team: number[]; teamAvailableDays: number[] } };
      body.data.rows = [];
      body.data.contributions = [];
      body.data.unownedProjectIds = [];
      await route.fulfill({ response, json: body });
    };
    await page.route('**/api/v1/plan/load*', emptyAnswer);
    await page.goto(`${site.api.baseUrl}/workload`);
    await expect(page.getByTestId('state-empty-load')).toContainText('No one is allocated to any project yet');
    await expect(page.getByTestId('load-heatmap')).toHaveCount(0);
    await expectNoSeriousViolations(page, 'the empty state');

    // filtered-empty: the same answer with a filter on
    await page.goto(`${site.api.baseUrl}/workload?q=zzzz-no-such-text`);
    await expect(page.getByTestId('state-filtered-empty-load')).toBeVisible();
    await expectNoSeriousViolations(page, 'the filtered-empty state');
    await page.unroute('**/api/v1/plan/load*', emptyAnswer);
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(page.getByTestId('load-heatmap')).toBeVisible();

    // error: a 500 problem shows the problem, its request id, and Retry
    let failing = true;
    await page.route('**/api/v1/plan/load*', async (route) => {
      if (!failing) { await route.continue(); return; }
      await route.fulfill({ status: 500, headers: { 'content-type': 'application/problem+json', 'x-request-id': 'req_stub0000000000000000000000' }, body: JSON.stringify({ type: 'urn:pp:problem:internal', title: 'Something went wrong', status: 500, detail: 'The load could not be read.', instance: '/', code: 'internal_error', requestId: 'req_stub0000000000000000000000' }) });
    });
    await page.goto(`${site.api.baseUrl}/workload`);
    const error = page.getByTestId('state-error-load');
    await expect(error).toBeVisible();
    await expect(error).toContainText('Something went wrong');
    await expectNoSeriousViolations(page, 'the error state');
    failing = false;
    await error.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByTestId('load-ready')).toBeAttached();
    await expect(page.locator('[data-testid^="load-row-"]')).toHaveCount(5);
  });
});

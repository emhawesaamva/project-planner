// UC-16 (R2-JOURNEYS close-out, 2026-12-22): a person's capacity today and a capacity change later in the window, as a planner meets them on Workload.
// A person at 80% today whose capacity drops to 50% on the 16th of the month three months ahead. The planner pans Workload three months forward with the
// screen's own arrow: the figure under the name is still today's capacity (it used to follow the first month on screen), it is the figure Team calls
// "Capacity today", and the cell of the month with the change says both figures and the day the second one starts.
// The plan is built through the API on a database of its own. Today of the site is Friday 2026-12-04. Synthetic names only.
import type { Locator } from '@playwright/test';
import { entryTest, expect, read, write, visit, expectNoSeriousViolations } from '../support/entry.ts';

const test = entryTest('jp');
const KEY = 'close-capacity';
const flat = async (locator: Locator): Promise<string> => (await locator.innerText()).replace(/\s+/g, ' ').trim();
const percent = (text: string): number => Number.parseFloat(/(\d+(?:\.\d+)?)%/.exec(text)?.[1] ?? 'NaN');

interface Load { months: { ym: string }[]; rows: { personId: string; availabilityToday: number | null; availability: (number | null)[] }[] }

test.describe('Capacity today and a capacity change (UC-16)', () => {
  test('UC-16-AC-01 [e2e] Workload panned three months forward still shows today\'s capacity under the name, the same figure as Team\'s "Capacity today"; the cell of the month with the change reads "80% capacity, 50% from 3/16/27"', async ({ page, request, entrySite, bearer }) => {
    const person = await write<{ id: string }>(request, entrySite, bearer, 'post', '/people', { name: 'Bea Capacity', kind: 'team', capacity: [{ from: '2026-12-01', percent: 80 }, { from: '2027-03-16', percent: 50 }] });
    const steady = await write<{ id: string }>(request, entrySite, bearer, 'post', '/people', { name: 'Sol Steady', kind: 'team', capacity: [{ from: '2026-12-01', percent: 100 }] });
    await write(request, entrySite, bearer, 'post', '/projects', { key: KEY, title: 'Close Capacity', startDate: '2026-12-07', sizeDays: 160, lifecycle: 'active' }); // long enough to have work in every month on screen
    await write(request, entrySite, bearer, 'post', `/projects/${KEY}/assignments`, { personId: person.id, allocationPercent: 50 });
    await write(request, entrySite, bearer, 'post', `/projects/${KEY}/assignments`, { personId: steady.id, allocationPercent: 50 });

    // the window as it opens: this month first, 80% under the name
    await visit(page, entrySite, '/workload', 'load-ready');
    const underName = page.getByTestId(`load-availability-${person.id}`);
    await expect(page.locator('[data-testid^="load-month-"]').first()).toHaveAttribute('data-month-ym', '2026-12');
    const opened = await flat(underName);
    expect(opened).toBe('80% capacity');

    // three months forward with the screen's own arrow: the first month on screen is the month of the change
    await page.getByTestId('load-button-later').click();
    await expect(page.getByTestId('load-ready')).toBeAttached();
    await expect(page.locator('[data-testid^="load-month-"]').first()).toHaveAttribute('data-month-ym', '2027-03');
    expect(new URL(page.url()).searchParams.get('from')).toBe('2027-03');
    await expect(underName).toHaveText(opened); // still today's capacity, not the first month's
    await expect(page.getByTestId(`load-availability-${steady.id}`)).toHaveText('100% capacity');
    const panned = await flat(underName);

    // the cell of the month with the change: the capacity on its first day, then the change with its day
    await page.getByTestId(`load-cell-${person.id}-2027-03`).click();
    await expect(page.getByTestId('load-popover-availability')).toHaveText('80% capacity, 50% from 3/16/27');
    await expectNoSeriousViolations(page, 'Workload with the breakdown of the month of a capacity change');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('load-popover')).toHaveCount(0);
    // the month after reads the new capacity only; the steady person has one figure in every month
    await page.getByTestId(`load-cell-${person.id}-2027-04`).click();
    await expect(page.getByTestId('load-popover-availability')).toHaveText('50% capacity');
    await page.getByTestId('load-popover-close').click();
    await page.getByTestId(`load-cell-${steady.id}-2027-03`).click();
    await expect(page.getByTestId('load-popover-availability')).toHaveText('100% capacity');
    await page.getByTestId('load-popover-close').click();

    // the API of the panned window agrees: today's capacity is not the window's first month once that month has the change behind it
    const load = await read<Load>(request, entrySite, bearer, '/plan/load?from=2027-04&to=2028-03');
    const row = load.rows.find((candidate) => candidate.personId === person.id);
    expect([row?.availabilityToday, row?.availability[0]]).toEqual([80, 50]);
    await page.getByTestId('load-button-later').click(); // one more pan: every month on screen is at 50% now
    await expect(page.locator('[data-testid^="load-month-"]').first()).toHaveAttribute('data-month-ym', '2027-06');
    await expect(underName).toHaveText(opened);

    // Team: "Capacity today" is the same figure, and the change is listed with the same day
    await visit(page, entrySite, '/team', 'team-table');
    const team = await flat(page.getByTestId(`team-person-${person.id}-capacity`));
    expect({ people: percent(panned), team: percent(team) }, `Workload says "${panned}", Team says "${team}"`).toEqual({ people: 80, team: 80 });
    await expect(page.getByTestId(`team-person-${person.id}-changes`)).toContainText('From 3/16/27: 50%');
  });
});

// OWN-D54 and OWN-D56 (2026-12-20): the Team screen at `/team` lists every person with their capacity; the rail labels it Team (the load
// screen at `/workload` is labelled Workload). This spec only reads the plan
// fixture; the edits of OWN-D132 are in `e2e/p02-people` and `e2e/p07-capacity`.
import { test, expect, visit, expectNoSeriousViolations } from '../support/screens.ts';

test.describe('Team screen (OWN-D54)', () => {
  test('OWN-D54 [e2e] the Team page lists every person in people order with kind, status, capacity today and capacity changes; nothing is edited in the table itself (OWN-D132) and there is no e-mail; axe is clean', async ({ page, site }) => {
    await visit(page, site, '/team', 'team-table');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Team');
    await expect(page.getByTestId('nav-rail').getByRole('link', { name: 'Team', exact: true })).toHaveAttribute('aria-current', 'page');
    const table = page.getByTestId('team-table');
    await expect(table.locator('thead th')).toHaveText(['Name', 'Company', 'Kind', 'Status', 'Capacity today', 'Capacity changes', 'Actions']); // OWN-D59 adds Company, OWN-D132 the actions
    await expect(page.getByTestId('team-note')).toHaveCount(0); // OWN-D60: no read-only note
    // the fixture's people, in settings.peopleOrder then name
    await expect(table.locator('[data-testid$="-name"]')).toHaveText(['Avery', 'Blake', 'Casey', 'Devon', 'New Hire', 'Quinn', 'Riley']);
    // Devon's one capacity row has no percentage (the fixture: from the start, null, note "not agreed"), so Capacity today reads "Not set (counted as 100%)"
    // and the row is listed under Capacity changes (OWN-D54: the column lists the person's capacity rows; OWN-D51 keeps "not set" as a plain reading, not a
    // finding). "None" is for a person with no capacity row at all: Riley and Quinn. New Hire has a dated row.
    const devon = table.locator('tr', { hasText: 'Devon' });
    await expect(devon.locator('[data-testid$="-capacity"]')).toHaveText('Not set (counted as 100%)');
    await expect(devon.locator('[data-testid$="-changes"]')).toHaveText('From start: Not set (counted as 100%) — not agreed');
    for (const name of ['Riley', 'Quinn']) await expect(table.locator('tr', { hasText: name }).locator('[data-testid$="-changes"]'), name).toHaveText('None');
    const hire = table.locator('tr', { hasText: 'New Hire' });
    await expect(hire).toContainText('Planned hire');
    await expect(hire).toContainText('From 3/1/27');
    // OWN-D132: people are edited in dialogs, each opened by a button of the row; a stakeholder has no capacity to set. No e-mail address on the page
    expect(await table.locator('input, select, textarea').count()).toBe(0);
    await expect(devon.getByRole('button')).toHaveText(['Capacity…', 'Edit…', 'Delete…']);
    await expect(table.locator('tr', { hasText: 'Riley' }).getByRole('button')).toHaveText(['Edit…', 'Delete…']);
    expect(await page.locator('main').innerText()).not.toMatch(/@/);
    await expectNoSeriousViolations(page, 'the Team page');
  });
});

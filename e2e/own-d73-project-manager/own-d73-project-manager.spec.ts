// OWN-D73 (2026-12-22): a person of the kind Project manager. The Team page names the kind; on Workload every cell of the row is light grey with its real percentage, the
// accessible name says the row is not measured, and "People over 110%" does not count it; the project page treats the person like a team member and shows no warning.
// Two events over the same full months give exact percentages. A team member at the same 160% is the control. Today of the site is Friday 2026-12-04. Synthetic names only.
import { entryTest, expect, read, write, visit, expectNoSeriousViolations } from '../support/entry.ts';

const test = entryTest('pm');
const LIGHT = 'rgb(222, 222, 217)';
const SAID = 'project manager, not measured against the load colours';

test.describe('A project manager (OWN-D73)', () => {
  test('OWN-D73 [e2e] Team shows the kind; every Workload cell is light grey with the real percentage and is not counted as over 110%; the project page shows no over-allocation or team warning', async ({ page, request, entrySite, bearer }) => {
    for (const key of ['manager-first', 'manager-second']) {
      await write(request, entrySite, bearer, 'post', '/projects', { key, title: key === 'manager-first' ? 'Manager First' : 'Manager Second', type: 'event', startDate: '2027-01-01', finishDate: '2027-02-28', lifecycle: 'active' });
    }
    await write(request, entrySite, bearer, 'post', '/projects', { key: 'manager-work', title: 'Manager Work', startDate: '2027-03-01', sizeDays: 10, lifecycle: 'active' });
    const ids: Record<string, string> = {};
    for (const [name, kind] of [['Morgan Manager', 'project-manager'], ['Taylor Team', 'team'], ['Noor Next', 'project-manager']] as const) {
      ids[name] = (await write<{ id: string }>(request, entrySite, bearer, 'post', '/people', { name, kind, capacity: [{ from: '2026-12-01', percent: 100 }] })).id;
    }
    const morgan = ids['Morgan Manager'] as string;
    const taylor = ids['Taylor Team'] as string;
    for (const personId of [morgan, taylor]) {
      await write(request, entrySite, bearer, 'post', '/projects/manager-first/assignments', { personId, allocationPercent: 100 });
      await write(request, entrySite, bearer, 'post', '/projects/manager-second/assignments', { personId, allocationPercent: 60 });
    }
    await write(request, entrySite, bearer, 'post', '/projects/manager-work/assignments', { personId: morgan, allocationPercent: 50 });

    await visit(page, entrySite, '/team', 'team-table');
    await expect(page.getByTestId(`team-person-${morgan}-kind`)).toHaveText('Project manager');
    await expect(page.getByTestId(`team-person-${taylor}-kind`)).toHaveText('Team member');

    // Workload, no filter set: the row is there
    const load = await read<{ months: { ym: string }[] }>(request, entrySite, bearer, '/plan/load');
    await visit(page, entrySite, '/workload', 'load-ready');
    const row = page.getByTestId(`load-row-${morgan}`);
    await expect(row.locator('th')).toContainText('project manager');
    await expect(page.getByTestId('load-legend-manager')).toHaveCount(0); // owner 2026-12-23: the sentence under the legend is removed
    const cells = row.locator('.load-cell');
    await expect(cells).toHaveCount(load.months.length);
    for (let i = 0; i < load.months.length; i += 1) {
      await expect(cells.nth(i)).toHaveAttribute('data-band', 'light');
      await expect(cells.nth(i)).toHaveCSS('background-color', LIGHT);
    }
    const cell = (id: string, ym: string) => page.getByTestId(`load-cell-${id}-${ym}`);
    await expect(cell(morgan, '2026-12')).toHaveText('—');
    await expect(cell(morgan, '2026-12')).toHaveAccessibleName(`Morgan Manager, Dec 26: no assignment, ${SAID}`);
    await expect(cell(morgan, '2027-01')).toHaveText('160%');
    await expect(cell(morgan, '2027-01')).toHaveAccessibleName(`Morgan Manager, Jan 27: 160% allocated, ${SAID}`);
    // the control: a team member with the same figure is red and is the only one counted
    await expect(cell(taylor, '2027-01')).toHaveAttribute('data-band', 'critical');
    await expect(cell(taylor, '2027-01')).toHaveAccessibleName('Taylor Team, Jan 27: 160% allocated, 150% or more, over-allocated');
    await expect(page.getByTestId('load-over-2027-01')).toHaveAttribute('data-count', '1');
    // the breakdown keeps the figures
    await cell(morgan, '2027-01').click();
    await expect(page.getByTestId('load-popover-allocated')).toHaveText('160% of their available working days');
    await page.keyboard.press('Escape');
    await expectNoSeriousViolations(page, 'Workload with a project manager');

    // the project page: a line under People with no "Not on the team", no over-allocation words, and another project manager can be added
    await visit(page, entrySite, '/projects/manager-work', 'project-ready');
    await expect(page.getByTestId(`project-triangle-person-${morgan}`)).toContainText('Morgan Manager');
    await expect(page.locator('main')).not.toContainText('Not on the team');
    await expect(page.locator('main')).not.toContainText(/over-allocated|allocated over/i);
    await page.getByRole('button', { name: 'Add person' }).click();
    await expect(page.getByTestId('dialog-assignment-form').getByLabel('Person').locator('option')).toHaveText(['Choose…', 'Noor Next', 'Taylor Team']);
  });
});

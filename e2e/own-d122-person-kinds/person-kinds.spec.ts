// OWN-D122 (2026-12-26): a consultant is shown and counted as a team member; a stakeholder has no capacity, may be listed on a project and counts for nothing.
// The plan is built through the API on a database of its own. Today of the site is Friday 2026-12-04. Synthetic names only.
import { entryTest, expect, read, write, visit, expectNoSeriousViolations } from '../support/entry.ts';

const test = entryTest('pk');

test.describe('Consultants and stakeholders (OWN-D122)', () => {
  test('OWN-D122-AC-08 [e2e] Team, the project page, People and the People filter show a consultant as a team member and a stakeholder with no capacity; adding a stakeholder moves no End date and warns of nothing (OWN-D151-AC-04)', async ({ page, request, entrySite, bearer }) => {
    await write(request, entrySite, bearer, 'post', '/projects', { key: 'kinds-work', title: 'Kinds Work', startDate: '2027-01-04', sizeDays: 10, lifecycle: 'active' });
    const person = async (body: Record<string, unknown>): Promise<string> => (await write<{ id: string }>(request, entrySite, bearer, 'post', '/people', body)).id;
    const casey = await person({ name: 'Casey Consultant', kind: 'consultant', capacity: [{ from: null, percent: 50 }] });
    const sam = await person({ name: 'Sam Stake', kind: 'stakeholder' });
    await write(request, entrySite, bearer, 'post', '/projects/kinds-work/assignments', { personId: casey, allocationPercent: 100 });

    await visit(page, entrySite, '/team', 'team-table');
    await expect(page.getByTestId(`team-person-${casey}-kind`)).toHaveText('Consultant');
    await expect(page.getByTestId(`team-person-${casey}-capacity`)).toHaveText('50%');
    await expect(page.getByTestId(`team-person-${sam}-kind`)).toHaveText('Stakeholder');
    await expect(page.getByTestId(`team-person-${sam}-capacity`)).toHaveText('None');

    await visit(page, entrySite, '/projects/kinds-work', 'project-ready');
    const end = (await page.getByTestId('project-header-end').textContent()) ?? '';
    await expect(page.getByTestId(`project-triangle-person-${casey}`)).toContainText('Allocation 100% × Capacity 50% = 50%');
    await page.getByRole('button', { name: 'Add person' }).click();
    const form = page.getByTestId('dialog-assignment-form');
    await form.getByLabel('Person').selectOption({ label: 'Sam Stake' });
    await form.getByLabel(/^Allocation/).fill('100');
    await expect(page.getByTestId('project-assignmentform-preview')).toHaveText('No load changes. No End date moves.');
    await page.getByTestId('project-assignmentform-save').click();
    await expect(form).toBeHidden();
    await expect(page.getByTestId('toast-assignment')).toContainText('Sam Stake added to the project.');
    await expect(page.getByTestId('toast-assignment')).not.toContainText('has no capacity'); // OWN-D151: expected, so no warning (before, OWN-D122: assignment.person_stakeholder)
    await expect(page.getByTestId('toast-assignment')).not.toContainText('stakeholder');
    await expect(page.getByTestId('toast-warning')).toHaveCount(0);
    const rows = await read<{ id: string; personId: string }[]>(request, entrySite, bearer, '/projects/kinds-work/assignments');
    const own = rows.find((row) => row.personId === sam)?.id ?? '';
    await expect(page.getByTestId(`project-assignment-${own}-person`)).toHaveText('Sam Stake Stakeholder');
    await expect(page.getByTestId(`project-assignment-${own}-allocation`)).toContainText('100%');
    await expect(page.getByTestId(`project-assignment-${own}-availability`)).toHaveText('None');
    await expect(page.getByTestId(`project-assignment-${own}-contribution`)).toHaveText('—');
    await expect(page.getByTestId(`project-triangle-person-${sam}`)).toHaveCount(0);
    await expect(page.locator('main')).not.toContainText('Not on the team');
    await expect(page.getByTestId('project-header-end')).toHaveText(end);
    await expectNoSeriousViolations(page, 'the project page with a stakeholder');

    await visit(page, entrySite, '/people', 'load-ready');
    await expect(page.getByTestId(`load-row-${casey}`)).toBeVisible();
    await expect(page.getByTestId(`load-row-${sam}`)).toHaveCount(0);
    await page.getByTestId('filter-button-person').click();
    await expect(page.getByTestId('filter-menu-person')).toContainText('Casey Consultant');
    await expect(page.getByTestId('filter-menu-person')).not.toContainText('Sam Stake');
  });
});

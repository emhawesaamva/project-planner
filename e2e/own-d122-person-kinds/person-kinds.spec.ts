// OWN-D122 (2026-12-26): a consultant is shown and counted as a team member (owner 2026-12-30: but is not offered in a filter); a stakeholder has no capacity, may be listed on a project and counts for nothing.
// The plan is built through the API on a database of its own. Today of the site is Friday 2026-12-04. Synthetic names only.
import { entryTest, expect, read, write, visit, expectNoSeriousViolations } from '../support/entry.ts';

const test = entryTest('pk');

test.describe('Consultants and stakeholders (OWN-D122)', () => {
  test('OWN-D122-AC-08 [e2e] Team, the project page and Workload show a consultant as a team member and a stakeholder with no capacity, and the People filter offers neither; adding a stakeholder moves no End date and warns of nothing (OWN-D151-AC-04)', async ({ page, request, entrySite, bearer }) => {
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

    await visit(page, entrySite, '/workload', 'load-ready');
    await expect(page.getByTestId(`load-row-${casey}`)).toBeVisible();
    await expect(page.getByTestId(`load-row-${sam}`)).toHaveCount(0);
    await page.getByTestId('filter-button-person').click();
    await expect(page.getByTestId('filter-menu-person')).not.toContainText('Casey Consultant');
    await expect(page.getByTestId('filter-menu-person')).not.toContainText('Sam Stake');
  });

  test('[e2e] no Person filter offers a consultant; a link that filters by one works, names them and is taken off for good (owner 2026-12-30)', async ({ page, request, entrySite, bearer }) => {
    const add = async (path: string, body: Record<string, unknown>): Promise<string> => (await write<{ id: string }>(request, entrySite, bearer, 'post', path, body)).id;
    const cleo = await add('/people', { name: 'Cleo Contract', kind: 'consultant', capacity: [{ from: null, percent: 100 }] });
    const tara = await add('/people', { name: 'Tara Team', kind: 'team', capacity: [{ from: null, percent: 100 }] });
    for (const [key, title, personId] of [['cleo-work', 'Cleo Work', cleo], ['tara-work', 'Tara Work', tara]] as const) {
      await add('/projects', { key, title, startDate: '2026-12-07', sizeDays: 10, lifecycle: 'active' });
      await add(`/projects/${key}/assignments`, { personId, allocationPercent: 100 });
    }
    await add('/projects/tara-work/dependencies', { type: 'decision', title: 'Budget approved' }); // or Dependencies has no filters to show
    const menu = page.getByTestId('filter-menu-person');
    const option = (id: string) => page.getByTestId(`filter-option-person-${id}`);
    const chip = page.getByTestId(`filter-chip-person-${cleo}`);
    const at = [['/', 'projects-ready'], ['/projects', 'projects-ready'], ['/workload', 'load-ready'], ['/roadmap', 'roadmap-ready'], ['/quarters', 'quarters-ready'], ['/goals', 'goals-ready'], ['/dependencies', 'deps-ready']] as const;
    for (const [path, ready] of at) {
      await visit(page, entrySite, path, ready);
      await page.getByTestId('filter-button-person').click();
      await expect(option(tara), path).toBeVisible();
      await expect(menu, path).not.toContainText('Cleo Contract');
    }

    for (const [path, ready, own, other] of [
      ['/projects', 'projects-ready', page.getByText('Cleo Work'), page.getByText('Tara Work')],
      ['/workload', 'load-ready', page.getByTestId(`load-row-${cleo}`), page.getByTestId(`load-row-${tara}`)],
    ] as const) {
      await visit(page, entrySite, path, ready);
      await expect(own.first(), 'the rows keep the consultant').toBeVisible();
      await visit(page, entrySite, `${path}?person=${cleo}`, ready);
      await expect(own.first()).toBeVisible();
      await expect(other).toHaveCount(0);
      await expect(chip).toContainText('Person: Cleo Contract');
      await expectNoSeriousViolations(page, `${path} filtered by a consultant`);
      await chip.getByRole('button').click();
      await expect(chip).toHaveCount(0);
      await expect(other.first()).toBeVisible();
      await page.getByTestId('filter-button-person').click();
      await expect(option(tara)).toBeVisible();
      await expect(option(cleo)).toHaveCount(0);
    }

    // the Roadmap has no chips: the menu lists the consultant while the filter is on; by the keyboard, whose place is not lost when the row goes
    await visit(page, entrySite, `/roadmap?person=${cleo}`, 'roadmap-ready');
    await page.getByTestId('filter-button-person').click();
    await expect(option(cleo)).toBeChecked();
    await expectNoSeriousViolations(page, 'the Person menu with a consultant chosen');
    await option(cleo).focus();
    await page.keyboard.press('Space');
    await expect(page).not.toHaveURL(/person=/);
    await expect(option(cleo)).toHaveCount(0);
    expect(await menu.evaluate((el) => el.contains(el.ownerDocument.activeElement))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(page.getByTestId('filter-button-person')).toBeFocused();
  });
});

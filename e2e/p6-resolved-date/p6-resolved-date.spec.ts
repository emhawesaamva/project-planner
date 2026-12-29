// P6 (OWN-D77): a resolved dependency holds the day it was really resolved. In the Resolve dialog a day in the past is read as one; afterwards the day can
// be corrected in the Edit dialog. The page does the writes under test. Today of the site is Friday 2026-12-04. Synthetic names only.
import type { Page } from '@playwright/test';
import { entryTest, expect, read, write, visit, writesOf, expectNoSeriousViolations } from '../support/entry.ts';

const test = entryTest('rd');
test.describe.configure({ mode: 'serial' });

const KEY = 'resolved-date';
interface Row { id: string; title: string; status: string; resolvedOn: string | null }
const resolveDialog = (page: Page) => page.getByRole('dialog', { name: 'Resolve dependency' });
const editDialog = (page: Page) => page.getByTestId('dialog-dependency-form');

test.describe('The resolved date of a dependency (P6)', () => {
  test('OWN-D77 [e2e] resolve with a day in the past typed without a year; a day after today is refused with how it was read', async ({ page, request, entrySite, bearer }) => {
    await write(request, entrySite, bearer, 'post', '/projects', { key: KEY, title: 'Resolved Date', startDate: '2026-12-07', sizeDays: 5, lifecycle: 'active' });
    const made = await write<Row>(request, entrySite, bearer, 'post', `/projects/${KEY}/dependencies`, { type: 'decision', title: 'Budget approved' });
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    await page.getByRole('button', { name: 'Resolve dependency Budget approved' }).click();
    const field = resolveDialog(page).getByLabel(/^Resolved on/);
    await field.fill('12/7/26');
    await field.press('Enter');
    await expect(page.getByTestId('project-dependencyform-resolve-error-resolvedOn')).toHaveText('The resolved date cannot be after today. This reads as Mon 12/7/26.');
    expect(sent).toEqual([]);
    await field.fill('11/20');
    await expect(page.getByTestId('project-dependencyform-resolve-note-resolvedOn')).toHaveText('Fri 11/20/26');
    await field.press('Enter');
    await expect(resolveDialog(page)).toBeHidden();
    expect(sent.map((one) => one.body)).toEqual([{ resolvedOn: '2026-11-20' }]);
    await expect(page.getByTestId(`project-dependency-${made.id}`)).toContainText('11/20/26');
  });

  test('OWN-D77 [e2e] the day is corrected in the Edit dialog of a resolved dependency; it cannot be emptied; an open one has no such field', async ({ page, request, entrySite, bearer }) => {
    await write(request, entrySite, bearer, 'post', `/projects/${KEY}/dependencies`, { type: 'vendor', title: 'Still open' });
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    await page.getByRole('button', { name: 'Edit dependency Still open' }).click();
    await expect(editDialog(page).getByLabel('Depends on')).toHaveValue('Still open');
    await expect(editDialog(page).getByLabel(/^Resolved on/)).toHaveCount(0);
    await page.getByTestId('project-dependencyform-cancel').click();

    const edit = page.getByRole('button', { name: 'Edit dependency Budget approved' });
    await edit.click();
    const field = editDialog(page).getByLabel(/^Resolved on/);
    await expect(field).toHaveValue('11/20/26');
    await expectNoSeriousViolations(page, 'the edit dialog of a resolved dependency');
    await field.fill('');
    await page.getByTestId('project-dependencyform-save').click();
    await expect(page.getByTestId('project-dependencyform-error-resolvedOn')).toHaveText('Enter the day it was resolved.');
    expect(sent).toEqual([]);
    await field.fill('11/13');
    await expect(page.getByTestId('project-dependencyform-note-resolvedOn')).toHaveText('Fri 11/13/26');
    await page.getByTestId('project-dependencyform-save').click();
    await expect(editDialog(page)).toBeHidden();
    expect(sent.map((one) => [one.method, one.body])).toEqual([['PATCH', { resolvedOn: '2026-11-13' }]]);
    await expect(edit).toBeFocused();
    const row = (await read<Row[]>(request, entrySite, bearer, `/projects/${KEY}/dependencies`)).find((one) => one.title === 'Budget approved');
    expect(row).toMatchObject({ status: 'resolved', resolvedOn: '2026-11-13' });
    await expect(page.getByTestId(`project-dependency-${row?.id ?? ''}`)).toContainText('11/13/26');
  });
});

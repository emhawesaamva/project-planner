// OWN-D82 (2026-12-22): each person under Assignments has an Edit button that opens "Edit person on project": the person is shown and cannot be changed,
// the allocation % and the role follow the rules of the Add person dialog, only what changed is sent, with If-Match. The cells stay editable in place. The
// plan is built through the API on a database of its own; the page does every write under test. Today is Friday 2026-12-04. Synthetic names only.
import type { Page } from '@playwright/test';
import { entryTest, expect, read, write, visit, writesOf, problem, asRole, expectNoSeriousViolations, discardEdit } from '../support/entry.ts';

const test = entryTest('ae');
test.describe.configure({ mode: 'serial' });

const KEY = 'edit-assignment';
interface Row { id: string; version: number; personId: string; allocationPercent: number | null; role: string | null }
let id = '';
const dlg = (page: Page) => page.getByTestId('dialog-assignment-edit');
const part = (page: Page, name: string) => page.getByTestId(`project-assignmentform-edit-${name}`);
const button = (page: Page) => page.getByRole('button', { name: 'Edit Devon Dale on the project' });
const stored = async (request: Parameters<typeof read>[0], site: Parameters<typeof read>[1], bearer: string): Promise<Row> => {
  const row = (await read<Row[]>(request, site, bearer, `/projects/${KEY}/assignments`)).find((one) => one.id === id);
  if (!row) throw new Error('no assignment');
  return row;
};

test.describe('Edit person on project (OWN-D82)', () => {
  test('OWN-D82-AC-01 [e2e] Edit comes before Remove and opens the dialog with the person shown and not changeable; only the changed field is sent, with If-Match; focus returns to Edit', async ({ page, request, entrySite, bearer }) => {
    const devon = await write<{ id: string }>(request, entrySite, bearer, 'post', '/people', { name: 'Devon Dale', kind: 'team', capacity: [{ from: '2026-12-01', percent: 100 }] });
    await write(request, entrySite, bearer, 'post', '/projects', { key: KEY, title: 'Edit Assignment', startDate: '2026-12-07', sizeDays: 10, lifecycle: 'active' });
    id = (await write<{ id: string }>(request, entrySite, bearer, 'post', `/projects/${KEY}/assignments`, { personId: devon.id, allocationPercent: 50, role: 'Tester' })).id;
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    await expect(page.getByTestId(`project-assignment-${id}`).locator('.row-actions').getByRole('button')).toHaveText(['Edit', 'Hand over…', 'Remove']); // R4-HANDOVER (OWN-D156): Hand over stands between them
    await expect(page.getByTestId(`project-assignment-edit-${id}`)).toHaveText('Edit');
    await button(page).click();
    const dialog = page.getByRole('dialog', { name: 'Edit person on project' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAccessibleDescription(/^Devon Dale/);
    await expect(part(page, 'person')).toHaveText('Devon DaleTo put someone else in this person\'s place, use Hand over… on their row.');
    await expect(dialog.getByRole('combobox')).toHaveCount(0); // the person cannot be changed
    await expect(dialog.getByRole('textbox')).toHaveCount(2);
    await expect(part(page, 'allocation')).toHaveValue('50%');
    await expect(part(page, 'allocation')).toBeFocused();
    await expect(part(page, 'role')).toHaveValue('Tester');
    for (const name of ['allocation', 'role']) await expect(part(page, name)).toHaveAttribute('autocomplete', 'off'); // OWN-D78
    await expect(part(page, 'preview')).toHaveCount(0); // nothing changed yet
    await part(page, 'allocation').fill('100');
    await expect(part(page, 'preview')).toContainText('End date');
    const before = (await stored(request, entrySite, bearer)).version;
    await page.keyboard.press('Enter');
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId('toast-assignment')).toContainText('Changes to Devon Dale saved.');
    await expect(button(page)).toBeFocused();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: 'PATCH', path: `/assignments/${id}`, ifMatch: `"${before}"`, body: { allocationPercent: 100 } });
    await expect(page.getByTestId(`project-assignment-${id}-allocation`)).toContainText('100%');

    // the role alone moves no date: no preview line, and the allocation is not sent
    await button(page).click();
    await part(page, 'role').fill('Test lead');
    await expect(part(page, 'preview')).toHaveCount(0);
    await part(page, 'save').click();
    await expect(dialog).toBeHidden();
    expect(sent[1]?.body).toEqual({ role: 'Test lead' });
    // both emptied: no allocation and no role
    await button(page).click();
    await part(page, 'allocation').fill('');
    await part(page, 'role').fill('');
    await part(page, 'save').click();
    await expect(dialog).toBeHidden();
    expect(sent[2]?.body).toEqual({ allocationPercent: null, role: null });
    await expect(page.getByTestId(`project-assignment-${id}-allocation`)).toContainText('No allocation');
    // nothing changed: Save closes and sends nothing
    await button(page).click();
    await part(page, 'save').click();
    await expect(dialog).toBeHidden();
    await expect(button(page)).toBeFocused();
    expect(sent).toHaveLength(3);
  });

  test('OWN-D82-AC-02 [e2e] the allocation is checked as in the cell and in Add person; Cancel and Esc on a changed form ask before the edit is dropped', async ({ page, entrySite }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    await button(page).click();
    for (const [typed, said] of [['120', "An allocation can't be more than 100%."], ['10-20', 'Allocation is a single number from 0 to 100']] as const) {
      await part(page, 'allocation').fill(typed);
      await part(page, 'save').click();
      await expect(part(page, 'error-allocation')).toHaveText(said);
      await expect(part(page, 'allocation')).toBeFocused();
    }
    await part(page, 'allocation').fill('0');
    await expect(part(page, 'note-allocation')).toHaveText('An allocation of 0 counts nothing; clear it instead?');
    await part(page, 'cancel').click();
    await discardEdit(page); // OWN-D71
    await expect(dlg(page)).toBeHidden();
    await expect(button(page)).toBeFocused();
    await button(page).click();
    await part(page, 'role').fill('Someone else');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('dialog-unsaved')).toBeVisible();
    await page.keyboard.press('Escape'); // keep editing
    await expect(page.getByTestId('dialog-unsaved')).toBeHidden();
    await expect(part(page, 'role')).toHaveValue('Someone else');
    await page.keyboard.press('Escape');
    await discardEdit(page);
    await expect(dlg(page)).toBeHidden();
    expect(sent).toEqual([]);
  });

  test('OWN-D82-AC-03 [e2e] refusals keep the dialog open with what was typed: a version conflict, a rate limit that is waited out, and a role that may not change it', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    // someone else saves first
    await button(page).click();
    await part(page, 'role').fill('Mine');
    await write(request, entrySite, bearer, 'patch', `/assignments/${id}`, { allocationPercent: 40 }, (await stored(request, entrySite, bearer)).version);
    await part(page, 'save').click();
    await expect(part(page, 'error')).toContainText('Someone changed this since you opened it.');
    await expect(part(page, 'role')).toHaveValue('Mine');
    expect(await stored(request, entrySite, bearer)).toMatchObject({ allocationPercent: 40, role: null }); // nothing was overwritten
    await part(page, 'cancel').click();
    await discardEdit(page);
    await button(page).click();
    await expect(part(page, 'allocation')).toHaveValue('40%'); // the page was read again
    // a 429 is waited out and the same save goes again (OWN-D68)
    let refusals = 1;
    await page.route(`**/api/v1/assignments/${id}`, async (route) => {
      if (refusals === 0) { await route.continue(); return; }
      refusals -= 1;
      await route.fulfill({ ...problem(429, 'rate_limited'), headers: { 'retry-after': '1' } });
    });
    await part(page, 'role').fill('Later');
    await part(page, 'save').click();
    await expect(part(page, 'retrying')).toBeVisible();
    await expect(dlg(page)).toBeHidden();
    expect((await stored(request, entrySite, bearer)).role).toBe('Later');
    await page.unroute(`**/api/v1/assignments/${id}`);
    // a 403
    await page.route(`**/api/v1/assignments/${id}`, (route) => route.fulfill(problem(403, 'forbidden')));
    await button(page).click();
    await part(page, 'role').fill('Not allowed');
    await part(page, 'save').click();
    await expect(part(page, 'error')).toHaveText('You do not have permission to change this assignment.');
    await expect(part(page, 'role')).toHaveValue('Not allowed');
  });

  test('OWN-D82-AC-04 [e2e] the cells are still edited in place, a role that may not write sees no Edit, and axe finds no serious violation at 1440, 900 and 390 px', async ({ page, entrySite }) => {
    for (const width of [1440, 900, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
      await button(page).click();
      await expect(dlg(page)).toBeVisible();
      const box = await dlg(page).boundingBox();
      expect((box?.x ?? -1) >= 0 && (box?.x ?? 0) + (box?.width ?? 0) <= width, `the dialog at ${width} px`).toBe(true);
      expect(await page.locator('html').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      await expectNoSeriousViolations(page, `the Edit person dialog at ${width} px`);
      await page.keyboard.press('Escape');
      await expect(button(page)).toBeFocused();
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByTestId(`project-assignment-role-${id}`).click();
    await expect(page.getByTestId(`project-assignment-role-${id}-input`)).toBeFocused();
    await page.keyboard.press('Escape');
    await asRole(page, 'viewer');
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await expect(page.getByTestId('project-section-people')).toContainText('Devon Dale');
    await expect(page.getByTestId('project-section-people').getByRole('button')).toHaveCount(0);
  });
});

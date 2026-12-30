// R2-PAGE step 5: people on the project page: add a person, edit the allocation % and the role in place, remove. No dates (OWN-D128),
// no capacity editing (OWN-D54). The plan is built through the API on a database of its own; the page does every write under test, with real
// keyboard and pointer input. Today of the site is Friday 2026-12-04. Synthetic names only.
import type { Page } from '@playwright/test';
import { entryTest, expect, read, write, visit, writesOf, problem, asRole, expectNoSeriousViolations, discardEdit } from '../support/entry.ts';

const test = entryTest('pp');
test.describe.configure({ mode: 'serial' });

const KEY = 'entry-people';
interface Row { id: string; version: number; personId: string; allocationPercent: number | null; role: string | null }
const section = (page: Page) => page.getByTestId('project-section-people');
const dlg = (page: Page) => page.getByTestId('dialog-assignment-form');
const rows = (request: Parameters<typeof read>[0], site: Parameters<typeof read>[1], bearer: string) => read<Row[]>(request, site, bearer, `/projects/${KEY}/assignments`);
let devon = '';
let avery = '';
const cell = (page: Page, field: 'allocation' | 'role', id: string) => page.getByTestId(`project-assignment-${field}-${id}`);

test.describe('People on the project (R2-PAGE)', () => {
  test('R2-PAGE [e2e] the owner adds a person with an allocation and a role: the picker leaves out who is already on the project, the preview line shows before the save, no from or to is sent', async ({ page, request, entrySite, bearer }) => {
    const a = await write<{ id: string }>(request, entrySite, bearer, 'post', '/people', { name: 'Avery Able', kind: 'team', capacity: [{ from: '2026-12-01', percent: 80 }] });
    const d = await write<{ id: string }>(request, entrySite, bearer, 'post', '/people', { name: 'Devon Dale', kind: 'team', capacity: [{ from: '2026-12-01', percent: 100 }] });
    await write(request, entrySite, bearer, 'post', '/people', { name: 'Sam Stake', kind: 'stakeholder' });
    await write(request, entrySite, bearer, 'post', '/projects', { key: KEY, title: 'Entry People', startDate: '2026-12-07', sizeDays: 10, lifecycle: 'active' });
    avery = (await write<{ id: string }>(request, entrySite, bearer, 'post', `/projects/${KEY}/assignments`, { personId: a.id, allocationPercent: 100 })).id;

    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const endBefore = (await page.getByTestId('project-header-end').innerText()).trim();
    const sent = writesOf(page);
    const add = page.getByRole('button', { name: 'Add person' });
    await add.click();
    await expect(page.getByRole('dialog', { name: 'Add person' })).toBeVisible();
    await expect(dlg(page).getByLabel('Person')).toBeFocused();
    await expect(dlg(page).getByLabel('Person').locator('option')).toHaveText(['Choose…', 'Devon Dale', 'Sam Stake']); // Avery is on the project already
    await expect(dlg(page).getByLabel(/From|To|Capacity/)).toHaveCount(0); // OWN-D40, OWN-D54
    await dlg(page).getByLabel(/^Allocation/).fill('120');
    await page.getByTestId('project-assignmentform-save').click();
    await expect(page.getByTestId('project-assignmentform-error-personId')).toHaveText('Choose a person.');
    await expect(page.getByTestId('project-assignmentform-error-allocation')).toHaveText("An allocation can't be more than 100%.");
    expect(sent).toEqual([]);
    await dlg(page).getByLabel('Person').selectOption({ label: 'Devon Dale' });
    await dlg(page).getByLabel(/^Allocation/).fill('20%');
    await dlg(page).getByLabel(/^Role/).fill('Tester');
    await expect(page.getByTestId('project-assignmentform-preview')).toContainText('End date'); // the allocation moves the End date
    await expect(page.getByTestId('project-assignmentform-preview')).toContainText(/^Load changes: .*Devon Dale, /); // OWN-D165: whose load, before the End date
    await page.getByTestId('project-assignmentform-save').click();
    await expect(dlg(page)).toBeHidden();
    await expect(page.getByTestId('toast-assignment')).toContainText('Devon Dale added to the project.');
    await expect(add).toBeFocused();
    expect(sent.map((w) => w.body)).toEqual([{ personId: d.id, allocationPercent: 20, role: 'Tester' }]);
    devon = (await rows(request, entrySite, bearer)).find((row) => row.personId === d.id)?.id ?? '';
    await expect(page.getByTestId(`project-assignment-${devon}-allocation`)).toContainText('20%');
    await expect(section(page)).toContainText('Tester');
    await expect(page.getByTestId('project-header-end')).not.toHaveText(endBefore); // the page was read again
    await expect(section(page).getByRole('columnheader')).toHaveText(['Person', 'Role', 'Allocation %', 'Capacity', 'Contribution', 'Actions']);
  });

  test('P04/AC-17 [e2e] the allocation cell: 120 and a range are refused inline and never sent; 0 stores 0 with the hint; empty reads "No allocation"; 20% stores 20', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    const allocation = cell(page, 'allocation', devon);
    const input = page.getByTestId(`project-assignment-allocation-${devon}-input`);
    const error = page.getByTestId(`project-assignment-allocation-${devon}-error`);
    await allocation.click();
    await expect(input).toHaveValue('20%');
    await input.fill('120');
    await expect(error).toHaveText("An allocation can't be more than 100%.");
    await page.keyboard.press('Enter');
    await expect(input).toHaveValue('120');
    await input.fill('10-20');
    await expect(error).toHaveText('Allocation is a single number from 0 to 100');
    await page.keyboard.press('Enter');
    expect(sent).toEqual([]);
    await input.fill('0');
    await expect(page.getByTestId(`project-assignment-allocation-${devon}-note`)).toHaveText('An allocation of 0 counts nothing; clear it instead?');
    await page.keyboard.press('Enter');
    await expect(allocation).toContainText('0%');
    expect((await rows(request, entrySite, bearer)).find((row) => row.id === devon)?.allocationPercent).toBe(0);
    await allocation.click();
    await input.fill('');
    await page.keyboard.press('Enter');
    await expect(allocation).toContainText('No allocation');
    expect((await rows(request, entrySite, bearer)).find((row) => row.id === devon)?.allocationPercent).toBeNull();
    await allocation.click();
    await input.fill('20%');
    await expect(page.getByTestId(`project-assignment-allocation-${devon}-preview`)).toContainText('End date'); // read before the save
    await expect(page.getByTestId(`project-assignment-allocation-${devon}-preview`)).toContainText(/^Load changes: /); // OWN-D165
    await page.keyboard.press('Enter');
    await expect(allocation).toContainText('20%');
    expect(sent.map((w) => w.body)).toEqual([{ allocationPercent: 0 }, { allocationPercent: null }, { allocationPercent: 20 }]);
    for (const w of sent) { expect(w.method).toBe('PATCH'); expect(w.ifMatch).toMatch(/^"\d+"$/); }
    // the Capacity column is read-only (OWN-D54)
    await expect(page.getByTestId(`project-assignment-${avery}-availability`)).toContainText('80%');
    await expect(page.getByTestId(`project-assignment-${avery}-availability`).getByRole('button')).toHaveCount(0);
  });

  test('S04-4 [e2e] with keys only, Devon\'s allocation is set to 15%: the row stores 15 and focus returns to the cell', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const allocation = cell(page, 'allocation', devon);
    await page.getByRole('button', { name: 'Add person' }).focus();
    for (let presses = 0; presses < 40; presses += 1) { // Tab to the cell
      if ((await page.evaluate('document.activeElement ? document.activeElement.getAttribute("data-testid") : null')) === `project-assignment-allocation-${devon}`) break; // a string: the e2e project has no DOM lib
      await page.keyboard.press('Tab');
    }
    await expect(allocation).toBeFocused();
    await page.keyboard.press('Enter');
    const input = page.getByTestId(`project-assignment-allocation-${devon}-input`);
    await expect(input).toBeFocused();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('15%');
    await page.keyboard.press('Enter');
    await expect(allocation).toContainText('15%');
    await expect(allocation).toBeFocused();
    expect((await rows(request, entrySite, bearer)).find((row) => row.id === devon)?.allocationPercent).toBe(15);
  });

  test('S04-5 [e2e] two saves on one allocation: the second says "Someone changed this since you opened it", shows both values and offers Keep mine and Take theirs; each does what it says', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const allocation = cell(page, 'allocation', devon);
    await allocation.click();
    await page.getByTestId(`project-assignment-allocation-${devon}-input`).fill('30');
    const row = (await rows(request, entrySite, bearer)).find((r) => r.id === devon);
    await write(request, entrySite, bearer, 'patch', `/assignments/${devon}`, { allocationPercent: 40 }, row?.version); // the other context saves first
    await page.keyboard.press('Enter');
    const error = page.getByTestId(`project-assignment-allocation-${devon}-error`);
    await expect(error).toContainText('Someone changed this since you opened it.');
    await expect(error).toContainText('It is now 40%.');
    await expect(error).toHaveAttribute('role', 'alert');
    await expect(page.getByTestId(`project-assignment-allocation-${devon}-mine`)).toHaveText('Yours: 30.');
    await expect(section(page).getByRole('button', { name: 'Take theirs' })).toBeVisible();
    await expectNoSeriousViolations(page, 'the conflict message on an allocation');
    await page.getByTestId(`project-assignment-allocation-${devon}-reload`).click();
    await expect(allocation).toContainText('40%');
    await expect(allocation).toBeFocused();
    expect((await rows(request, entrySite, bearer)).find((r) => r.id === devon)?.allocationPercent).toBe(40); // nothing was overwritten

    // the same again, and Keep mine: what was typed is saved on top of the version read then
    await allocation.click();
    await page.getByTestId(`project-assignment-allocation-${devon}-input`).fill('30');
    const again = (await rows(request, entrySite, bearer)).find((r) => r.id === devon);
    await write(request, entrySite, bearer, 'patch', `/assignments/${devon}`, { allocationPercent: 50 }, again?.version);
    await page.keyboard.press('Enter');
    await expect(error).toContainText('It is now 50%.');
    await page.getByTestId(`project-assignment-allocation-${devon}-keep`).click();
    await expect(allocation).toContainText('30%');
    await expect(page.getByTestId(`project-assignment-allocation-${devon}-conflict`)).toHaveCount(0);
    expect((await rows(request, entrySite, bearer)).find((r) => r.id === devon)?.allocationPercent).toBe(30);
  });

  test('R2-PAGE [e2e] the role is edited in place; a stakeholder is added and their allocation changed with no warning and no End date moving (OWN-D151-AC-04); a refusal rolls back with the error under the cell', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    const role = cell(page, 'role', devon);
    await role.click();
    await page.getByTestId(`project-assignment-role-${devon}-input`).fill('Test lead');
    await page.keyboard.press('Enter');
    await expect(role).toContainText('Test lead');
    await expect(role).toBeFocused();
    expect(sent.map((w) => w.body)).toEqual([{ role: 'Test lead' }]);
    await expect(page.getByTestId(`project-assignment-role-${devon}-preview`)).toHaveCount(0); // a role moves no date

    // a 403 (a faked answer): the cell is back in edit with what was typed and the error under it
    await page.route('**/api/v1/assignments/*', (route) => route.request().method() === 'PATCH' ? route.fulfill(problem(403, 'forbidden')) : route.continue());
    await role.click();
    await page.getByTestId(`project-assignment-role-${devon}-input`).fill('Not allowed');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId(`project-assignment-role-${devon}-error`)).toHaveText('You do not have permission to change this assignment.');
    await expect(page.getByTestId(`project-assignment-role-${devon}-input`)).toHaveValue('Not allowed');
    await page.unroute('**/api/v1/assignments/*');
    await page.keyboard.press('Escape');
    await discardEdit(page); // OWN-D71
    await expect(role).toContainText('Test lead');

    await page.getByRole('button', { name: 'Add person' }).click();
    await dlg(page).getByLabel('Person').selectOption({ label: 'Sam Stake' });
    // OWN-D151: a stakeholder on a project is expected: no warning in the preview line, the toast or the page, and no End date moves
    const quiet = async (where: ReturnType<Page['getByTestId']>): Promise<void> => {
      for (const words of ['has no capacity', 'counts for nothing', 'is a stakeholder', 'Warning']) await expect(where).not.toContainText(words);
    };
    const endBefore = (await page.getByTestId('project-header-end').textContent()) ?? '';
    expect(endBefore).toMatch(/\d+\/\d+\/\d+/);
    await dlg(page).getByLabel(/^Allocation/).fill('10');
    await expect(page.getByTestId('project-assignmentform-preview')).toHaveText('No load changes. No End date moves.');
    await quiet(dlg(page));
    await page.getByTestId('project-assignmentform-save').click();
    await expect(dlg(page)).toBeHidden();
    const toast = page.getByTestId('toast-assignment');
    await expect(toast).toContainText('Sam Stake added to the project.');
    await quiet(toast);
    await expect(page.getByTestId('toast-warning')).toHaveCount(0);
    await expect(page.getByTestId('project-header-end')).toHaveText(endBefore);
    const all = await rows(request, entrySite, bearer);
    const sam = all.find((r) => r.id !== devon && r.id !== avery)?.id ?? '';
    expect(all.find((r) => r.id === sam)?.allocationPercent).toBe(10);
    // the allocation of the stakeholder is changed in place: the same
    const allocation = cell(page, 'allocation', sam);
    await allocation.click();
    await page.getByTestId(`project-assignment-allocation-${sam}-input`).fill('60');
    await expect(page.getByTestId(`project-assignment-allocation-${sam}-preview`)).toHaveText('No load changes. No End date moves.');
    await page.keyboard.press('Enter');
    await expect(allocation).toContainText('60%');
    expect((await rows(request, entrySite, bearer)).find((r) => r.id === sam)?.allocationPercent).toBe(60);
    await expect(page.getByTestId('toast-warning')).toHaveCount(0);
    for (const words of ['has no capacity', 'counts for nothing', 'is a stakeholder']) await expect(page.locator('body')).not.toContainText(words); // toasts included
    await quiet(section(page));
    await expect(page.getByTestId(`project-assignment-${sam}-availability`)).toHaveText('None'); // still no capacity and nothing added (OWN-D122)
    await expect(page.getByTestId(`project-assignment-${sam}-contribution`)).toHaveText('—');
    await expect(page.getByTestId('project-header-end')).toHaveText(endBefore);
    // and they have no load: no row on Workload
    const people = await read<{ rows: { personId: string }[] }>(request, entrySite, bearer, '/plan/load');
    expect(people.rows.map((r) => r.personId)).not.toContain(all.find((r) => r.id === sam)?.personId);
  });

  test('R2-PAGE [e2e] the owner removes a person through a confirmation that names them; Delete sends If-Match; focus goes to Add person', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    page.on('dialog', () => { throw new Error('a native dialog was opened'); });
    const remove = page.getByRole('button', { name: 'Remove Devon Dale from the project' });
    await remove.click();
    const confirm = page.getByRole('dialog', { name: 'Remove person' });
    await expect(confirm).toContainText('Devon Dale');
    await expect(page.getByTestId('project-assignmentform-delete-cancel')).toBeFocused();
    await expect(page.getByTestId('project-assignmentform-delete-preview')).toContainText('End date');
    await expect(page.getByTestId('project-assignmentform-delete-preview')).toContainText(/^Load changes: /); // OWN-D165
    await page.keyboard.press('Escape');
    await expect(confirm).toBeHidden();
    await expect(remove).toBeFocused();
    expect(sent).toEqual([]);
    await remove.click();
    await page.getByTestId('project-assignmentform-delete-confirm').click();
    await expect(confirm).toBeHidden();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: 'DELETE', path: `/assignments/${devon}` });
    expect(sent[0]?.ifMatch).toMatch(/^"\d+"$/);
    await expect(page.getByTestId('toast-assignment')).toContainText('Devon Dale removed from the project.');
    await expect(section(page)).not.toContainText('Devon Dale');
    await expect(page.getByRole('button', { name: 'Add person' })).toBeFocused();
    expect((await rows(request, entrySite, bearer)).some((row) => row.id === devon)).toBe(false);
  });

  test('R2-PAGE [e2e] a role that may not write sees the people with no control; axe finds no serious violation at 1440, 900 and 390 px', async ({ page, entrySite }) => {
    for (const width of [1440, 900, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
      await expectNoSeriousViolations(page, `the Assignments section with controls at ${width} px`);
      await cell(page, 'allocation', avery).click();
      await expectNoSeriousViolations(page, `an allocation cell in edit at ${width} px`);
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Add person' }).click();
      await expect(dlg(page)).toBeVisible();
      await expectNoSeriousViolations(page, `the Add person dialog at ${width} px`);
      await page.keyboard.press('Escape');
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const role of ['viewer', 'contributor']) {
      await asRole(page, role);
      await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
      await expect(section(page)).toContainText('Avery Able');
      await expect(section(page).getByRole('button')).toHaveCount(0);
      await expect(section(page).getByRole('columnheader')).toHaveText(['Person', 'Role', 'Allocation %', 'Capacity', 'Contribution']);
      await page.unroute('**/api/v1/auth/session');
    }
  });
});

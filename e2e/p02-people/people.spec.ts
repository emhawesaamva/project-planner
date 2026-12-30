// OWN-D132 (R2-PEOPLE): people and their capacity are edited on Team (OWN-D124; there is no People section in Settings, OWN-D111). The plan fixture on a
// database of its own; today of the site is Friday 2026-12-04. Synthetic names only.
import { asRole, expect, expectNoSeriousViolations, problem, read, visit, write, writesOf } from '../support/entry.ts';
import { personNamed, planTest, setCapacity } from '../p07-capacity/plan-site.ts';
import type { Person } from '../p07-capacity/plan-site.ts';

const test = planTest('ct');
test.describe.configure({ mode: 'serial' });

test.describe('People on Team (OWN-D132)', () => {
  test('S02-1 [e2e] on Team, Casey\'s capacity row 2027-03-01, 90 is edited to 85 and saved: the page shows 85%, the API shows 85 and the version is one higher', async ({ page, request, planSite, bearer }) => {
    const casey = await personNamed(request, planSite, bearer, 'Casey');
    const at = casey.capacity.findIndex((row) => row.from === '2027-03-01');
    expect(casey.capacity[at]?.percent).toBe(90);
    await visit(page, planSite, '/team', 'team-table');
    const sent = writesOf(page);
    const button = page.getByTestId(`team-person-${casey.id}-setcapacity`);
    await button.click();
    await expect(page.getByTestId(`person-capacityform-from-${at}`)).toHaveValue('3/1/27');
    await page.getByTestId(`person-capacityform-percent-${at}`).fill('85');
    await expect(page.getByTestId('person-capacityform-preview')).toContainText(/End date/);
    await expectNoSeriousViolations(page, 'the Capacity dialog on Team');
    await page.getByTestId('person-capacityform-save').click();
    await expect(page.getByTestId('dialog-capacity')).toBeHidden();
    await expect(button).toBeFocused();
    await expect(page.getByTestId(`team-person-${casey.id}-changes`)).toContainText('From 3/1/27: 85%');
    expect(sent).toHaveLength(1);
    const after = await read<Person>(request, planSite, bearer, `/people/${casey.id}`);
    expect(after.version).toBe(casey.version + 1);
    expect(after.capacity).toEqual(casey.capacity.map((row, index) => (index === at ? { ...row, percent: 85 } : row)));
  });

  test('OWN-D132-AC-05 [e2e] a person is added, edited and deleted; a name in use is said at the name; an unset capacity stays unset; a stakeholder has no Capacity action', async ({ page, request, planSite, bearer }) => {
    await visit(page, planSite, '/team', 'team-table');
    const sent = writesOf(page);
    await page.getByTestId('team-button-add').click();
    await page.getByTestId('person-addform-save').click();
    await expect(page.getByTestId('person-addform-error-name')).toHaveText('Enter a name.');
    await page.getByTestId('person-addform-name').fill('casey');
    await page.getByTestId('person-addform-save').click();
    await expect(page.getByTestId('person-addform-error-name')).toHaveText('This name is already used.');
    await expectNoSeriousViolations(page, 'the Add person dialog');
    await page.getByTestId('person-addform-name').fill('Sasha New');
    await page.getByTestId('person-addform-kind').selectOption({ label: 'Consultant' });
    await page.getByTestId('person-addform-company').fill('Example Corp');
    await page.getByTestId('person-addform-save').click();
    await expect(page.getByTestId('dialog-person-add')).toBeHidden();
    await expect(page.getByTestId('toast-person').last()).toContainText('Sasha New added.');
    const sasha = await personNamed(request, planSite, bearer, 'Sasha New');
    expect(sasha).toMatchObject({ kind: 'consultant', company: 'Example Corp', active: true, capacity: [] });
    await expect(page.getByTestId(`team-person-${sasha.id}-company`)).toHaveText('Example Corp');

    // someone changes the company while the dialog is open: Save again keeps the kind typed and their company
    await page.getByTestId(`team-person-${sasha.id}-edit`).click();
    await write(request, planSite, bearer, 'patch', `/people/${sasha.id}`, { company: 'Other Corp' }, sasha.version);
    await page.getByTestId('person-editform-kind').selectOption({ label: 'Stakeholder' });
    await page.getByTestId('person-editform-save').click();
    await expect(page.getByTestId('person-editform-error')).toHaveText('Someone changed this since you opened it. Save again to keep your values, or Cancel to see theirs.');
    await expect(page.getByTestId('person-editform-save')).toBeEnabled();
    await page.getByTestId('person-editform-save').click();
    await expect(page.getByTestId('dialog-person-edit')).toBeHidden();
    expect(sent.at(-1)?.body).toEqual({ kind: 'stakeholder' });
    expect(await personNamed(request, planSite, bearer, 'Sasha New')).toMatchObject({ kind: 'stakeholder', company: 'Other Corp' });
    await expect(page.getByTestId(`team-person-${sasha.id}-setcapacity`)).toHaveCount(0);
    await expect(page.getByTestId('team-stakeholder-line')).toHaveText('A stakeholder does no project work, so there is no capacity to set for them.');

    await page.getByTestId(`team-person-${sasha.id}-delete`).click();
    await expect(page.getByTestId('person-delete-cancel')).toBeFocused();
    await page.getByTestId('person-delete-confirm').click();
    await expect(page.getByTestId(`team-person-${sasha.id}`)).toHaveCount(0);
    await expect(page.getByTestId('toast-person').last()).toContainText('You can restore them in Settings, under Trash.');

    // Devon's one row has no percentage: it stays as it is when another row is added
    const devon = await personNamed(request, planSite, bearer, 'Devon');
    await page.getByTestId(`team-person-${devon.id}-setcapacity`).click();
    await page.getByTestId('person-capacityform-add').click();
    await page.getByTestId('person-capacityform-from-1').fill('10/1/27');
    await page.getByTestId('person-capacityform-percent-1').fill('80%');
    await page.getByTestId('person-capacityform-save').click();
    await expect(page.getByTestId('dialog-capacity')).toBeHidden();
    expect((await personNamed(request, planSite, bearer, 'Devon')).capacity).toEqual([...devon.capacity, { from: '2027-10-01', percent: 80, note: null }]);
    await setCapacity(request, planSite, bearer, devon.id, devon.capacity);
  });

  test('OWN-D165 [e2e] a person with an e-mail address is made a Planned hire on Team: the form says the address is removed, one save does both, and Undo brings both back; the address is never shown', async ({ page, request, planSite, bearer }) => {
    await write(request, planSite, bearer, 'post', '/people', { name: 'Hira Later', kind: 'team', email: 'hira@example.test' });
    const hira = await personNamed(request, planSite, bearer, 'Hira Later');
    await visit(page, planSite, '/team', 'team-table');
    const stored = async () => (await page.evaluate(`fetch('/api/v1/people/${hira.id}').then((r) => r.json()).then((b) => ({ kind: b.data.kind, email: b.data.email }))`)) as { kind: string; email: string | null }; // the session: a token never reads the address
    expect(await stored()).toEqual({ kind: 'team', email: 'hira@example.test' });
    const sent = writesOf(page);
    await page.getByTestId(`team-person-${hira.id}-edit`).click();
    const kind = page.getByTestId('person-editform-kind');
    const note = page.getByTestId('person-editform-note-kind');
    await expect(note).toHaveCount(0);
    await kind.selectOption({ label: 'Planned hire' });
    await expect(note).toHaveText('A planned hire has no e-mail address. Saving removes the one stored for this person.');
    await expect(kind).toHaveAccessibleDescription(/Saving removes the one stored/);
    await kind.selectOption({ label: 'Consultant' });
    await expect(note).toHaveCount(0);
    await kind.selectOption({ label: 'Planned hire' });
    await expect(page.getByTestId('person-editform-preview')).toContainText('No End date moves');
    for (const width of [1440, 900, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await expectNoSeriousViolations(page, `the Edit person dialog at ${width} px`);
      expect(await page.locator('html').evaluate((el) => el.scrollWidth - el.clientWidth), `${width}`).toBeLessThanOrEqual(0);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    expect(await page.locator('body').innerText()).not.toContain('@');
    await page.getByTestId('person-editform-save').click();
    await expect(page.getByTestId('dialog-person-edit')).toBeHidden();
    expect(sent.map((one) => [one.method, one.body])).toEqual([['PATCH', { kind: 'placeholder', email: null }]]);
    await expect(page.getByTestId('toast-person').last()).toContainText('Changes to Hira Later saved. Their e-mail address was removed.');
    await expect(page.getByTestId(`team-person-${hira.id}-kind`)).toHaveText('Planned hire');
    expect(await stored()).toEqual({ kind: 'placeholder', email: null });
    await page.getByTestId('toast-button-undo').last().click();
    await expect(page.getByTestId(`team-person-${hira.id}-kind`)).toHaveText('Team member');
    expect(await stored()).toEqual({ kind: 'team', email: 'hira@example.test' });
    await page.getByTestId(`team-person-${hira.id}-delete`).click(); // the specs below count the people
    await page.getByTestId('person-delete-confirm').click();
    await expect(page.getByTestId(`team-person-${hira.id}`)).toHaveCount(0);
  });

  test('OWN-D132-AC-06 [e2e] a person on a project cannot be deleted: Deactivate is offered instead and names the projects that lose them; Edit makes them active again', async ({ page, request, planSite, bearer }) => {
    const casey = await personNamed(request, planSite, bearer, 'Casey');
    await visit(page, planSite, '/team', 'team-table');
    const sent = writesOf(page);
    await page.getByTestId(`team-person-${casey.id}-delete`).click();
    await page.getByTestId('person-delete-confirm').click();
    await expect(page.getByTestId('person-delete-used')).toContainText('Casey was not deleted: they are on a project');
    await expect(page.getByTestId('person-delete-preview')).toContainText(/Casey is allocated on \d plan projects \(.*Gamma Hand-over/);
    await expect(page.getByTestId('person-delete-confirm')).toHaveText('Deactivate');
    await expectNoSeriousViolations(page, 'the refused delete');
    // a Deactivate that fails stays a Deactivate: the next press must never be a delete
    for (const [status, code, said] of [[500, 'internal', 'Try again.'], [409, 'version_conflict', 'Deactivate again to make them inactive']] as const) {
      await page.route(`**/api/v1/people/${casey.id}`, (route) => (route.request().method() === 'PATCH' ? route.fulfill(problem(status, code)) : route.continue()));
      await page.getByTestId('person-delete-confirm').click();
      await expect(page.getByTestId('person-delete-error')).toContainText(said);
      await expect(page.getByTestId('person-delete-confirm')).toHaveText('Deactivate');
      await expect(page.getByTestId('person-delete-confirm')).toBeEnabled();
      await page.unroute(`**/api/v1/people/${casey.id}`);
    }
    await page.getByTestId('person-delete-confirm').click();
    await expect(page.getByTestId('dialog-person-delete')).toBeHidden();
    await expect(page.getByTestId('toast-person').last()).toContainText('Casey is now inactive.');
    await expect(page.getByTestId('toast-person').last()).toContainText('Gamma Hand-over');
    await expect(page.getByTestId(`team-person-${casey.id}-status`)).toHaveText('Inactive');
    expect(sent.map((one) => [one.method, one.body])).toEqual([['DELETE', null], ['PATCH', { active: false }], ['PATCH', { active: false }], ['PATCH', { active: false }]]);

    await page.getByTestId(`team-person-${casey.id}-edit`).click();
    await page.getByTestId('person-editform-status').selectOption({ label: 'Active' });
    await expect(page.getByTestId('person-editform-preview')).toContainText(/Casey Dec 26 0% → \d+%/);
    await page.getByTestId('person-editform-save').click();
    await expect(page.getByTestId(`team-person-${casey.id}-status`)).toHaveText('Active');
  });

  test('OWN-D132-AC-07 [e2e] a planner edits people and capacity and has no Delete; a contributor and a viewer only read', async ({ page, planSite }) => {
    await asRole(page, 'planner');
    await visit(page, planSite, '/team', 'team-table');
    await expect(page.getByTestId('team-button-add')).toBeVisible();
    await expect(page.getByTestId('team-table').getByRole('button', { name: /^Capacity…/ })).toHaveCount(6);
    await expect(page.getByTestId('team-table').getByRole('button', { name: /^Delete/ })).toHaveCount(0);
    for (const role of ['contributor', 'viewer']) {
      await page.unroute('**/api/v1/auth/session');
      await asRole(page, role);
      await visit(page, planSite, '/team', 'team-table');
      // the buttons that are left sort and filter (owner 2026-12-30): three menus and six headings
      await expect(page.getByTestId('team-page').getByRole('button')).toHaveText(['Kind', 'Company', 'Status', 'Name', 'Company', 'Kind', 'Status', 'Capacity today', 'Capacity changes']);
      await expect(page.getByTestId('team-table').locator('tbody').getByRole('button')).toHaveCount(0);
    }
  });
});

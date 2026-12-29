// R2-PAGE step 6: dependencies on the project page: add, edit, resolve, delete (OWN-D66); the type and target pickers. The plan is built through the API on a
// database of its own; the page does every write under test, with real keyboard and pointer input. Today of the site is Friday 2026-12-04.
// Synthetic names only. Not covered here: the "Restricted project" clause of P04-AC-18 needs a second user (planner-b), which simple access mode
// does not have (Part 12 REL-044 carries it to R4-RESTRICTED); the picker's handling of a restricted target is unit-tested (`dependencyForm.test.ts`).
import type { Page } from '@playwright/test';
import { entryTest, expect, read, write, visit, writesOf, asRole, expectNoSeriousViolations, discardEdit } from '../support/entry.ts';

const test = entryTest('dp');
test.describe.configure({ mode: 'serial' });

const KEY = 'entry-deps';
interface Row { id: string; version: number; title: string; status: string; resolvedOn: string | null; needBy: string | null }
const section = (page: Page) => page.getByTestId('project-section-dependencies');
const dlg = (page: Page) => page.getByTestId('dialog-dependency-form');
const rows = (request: Parameters<typeof read>[0], site: Parameters<typeof read>[1], bearer: string) => read<Row[]>(request, site, bearer, `/projects/${KEY}/dependencies`);
const ids = { person: '', platform: '', release: '', cutover: '' };

test.describe('Dependencies (R2-PAGE)', () => {
  test('P04-AC-18 [e2e] the owner adds, edits and resolves dependencies on the project page, with the type and target pickers', async ({ page, request, entrySite, bearer }) => {
    await test.step('add: the type and target pickers; the target project and milestone, the milestone it is needed for, a needed-by date and an owner', async () => {
      ids.person = (await write<{ id: string }>(request, entrySite, bearer, 'post', '/people', { name: 'Dana Deps', kind: 'team', capacity: [{ from: '2026-12-01', percent: 100 }] })).id;
      await write(request, entrySite, bearer, 'post', '/projects', { key: KEY, title: 'Entry Deps', startDate: '2026-12-07', sizeDays: 10, lifecycle: 'active' });
      ids.cutover = (await write<{ id: string }>(request, entrySite, bearer, 'post', `/projects/${KEY}/milestones`, { name: 'Cutover', date: '2027-01-15' })).id;
      ids.platform = (await write<{ id: string }>(request, entrySite, bearer, 'post', '/projects', { key: 'entry-platform', title: 'Platform Release', startDate: '2026-12-07', sizeDays: 5, lifecycle: 'active' })).id;
      ids.release = (await write<{ id: string }>(request, entrySite, bearer, 'post', '/projects/entry-platform/milestones', { name: 'Release 12', date: '2027-01-08' })).id;

      await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
      await expect(section(page)).toContainText('No dependencies yet');
      const sent = writesOf(page);
      const add = page.getByRole('button', { name: 'Add dependency' });
      await add.click();
      await expect(page.getByRole('dialog', { name: 'Add dependency' })).toBeVisible();
      await expect(dlg(page).getByLabel('Type')).toBeFocused();
      await expect(dlg(page).getByLabel('Type').locator('option')).toHaveCount(8);
      await expect(dlg(page).getByLabel('Type')).toHaveValue('project');
      await dlg(page).getByLabel('Depends on').fill('Platform release 12');
      await expect(dlg(page).getByLabel(/^Target project/).locator('option')).toHaveText(['No target project', 'Platform Release']); // never the project itself
      await expect(dlg(page).getByLabel(/^Target milestone/)).toHaveCount(0); // until a target project is chosen
      await dlg(page).getByLabel(/^Target project/).selectOption({ label: 'Platform Release' });
      await expect(dlg(page).getByLabel(/^Target milestone/).locator('option')).toHaveText(['The whole project', '1. Release 12']);
      await dlg(page).getByLabel(/^Target milestone/).selectOption({ label: '1. Release 12' });
      await dlg(page).getByLabel(/^Needed for milestone/).selectOption({ label: '1. Cutover' });
      await dlg(page).getByLabel(/^Needed by/).fill('+2w');
      await expect(page.getByTestId('project-dependencyform-note-needBy')).toHaveText('Fri 12/18/26');
      await dlg(page).getByLabel(/^Owner/).selectOption({ label: 'Dana Deps' });
      await page.getByTestId('project-dependencyform-save').click();
      await expect(dlg(page)).toBeHidden();
      await expect(page.getByTestId('toast-dependency')).toContainText('Dependency "Platform release 12" added.');
      await expect(add).toBeFocused();
      expect(sent).toHaveLength(1);
      expect(sent[0]?.method).toBe('POST');
      expect(sent[0]?.body).toEqual({ type: 'project', title: 'Platform release 12', milestoneId: ids.cutover, needBy: '2026-12-18', ownerId: ids.person, ownerText: null, target: { projectId: ids.platform, milestoneId: ids.release } });
      const [row] = await rows(request, entrySite, bearer);
      await expect(page.getByTestId(`project-dependency-${row?.id ?? ''}-target`)).toContainText('Platform Release, 1. Release 12');
      await expect(page.getByTestId(`project-dependency-${row?.id ?? ''}-need`)).toContainText('12/18/26');
      await expect(section(page)).toContainText('Dana Deps');
    });
    await test.step('another type has no target fields; its owner can be a name typed as text; a blank title sends nothing', async () => {
      await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
      const sent = writesOf(page);
      await page.getByRole('button', { name: 'Add dependency' }).click();
      await dlg(page).getByLabel('Type').selectOption('decision');
      await expect(dlg(page).getByLabel(/^Target project/)).toHaveCount(0);
      await page.getByTestId('project-dependencyform-save').click();
      await expect(page.getByTestId('project-dependencyform-error-title')).toHaveText('Enter what this project depends on.');
      await expect(dlg(page).getByLabel('Depends on')).toBeFocused();
      expect(sent).toEqual([]);
      await expectNoSeriousViolations(page, 'the dependency dialog with an error');
      await dlg(page).getByLabel('Depends on').fill('Budget approved');
      await dlg(page).getByLabel(/^Owner/).selectOption({ label: 'Someone else (type the name)' });
      await dlg(page).getByLabel("Owner's name").fill('Finance office');
      await dlg(page).getByLabel("Owner's name").press('Enter');
      await expect(dlg(page)).toBeHidden();
      expect(sent.map((w) => w.body)).toEqual([{ type: 'decision', title: 'Budget approved', milestoneId: null, needBy: null, ownerId: null, ownerText: 'Finance office', target: null }]);
      await expect(section(page)).toContainText('Finance office');
    });
    await test.step('edit: the dialog opens with the stored values and sends only what changed with If-Match; focus returns to Edit', async () => {
      await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
      const sent = writesOf(page);
      const edit = page.getByRole('button', { name: 'Edit dependency Platform release 12' });
      await edit.click();
      await expect(page.getByRole('dialog', { name: 'Edit dependency' })).toBeVisible();
      await expect(dlg(page).getByLabel('Depends on')).toHaveValue('Platform release 12');
      await expect(dlg(page).getByLabel(/^Target project/)).toHaveValue(ids.platform);
      await expect(dlg(page).getByLabel(/^Target milestone/)).toHaveValue(ids.release);
      await expect(dlg(page).getByLabel(/^Needed by/)).toHaveValue('12/18/26');
      await expect(dlg(page).getByLabel(/^Owner/)).toHaveValue(ids.person);
      await dlg(page).getByLabel('Depends on').fill('Platform release 12.1');
      await page.getByTestId('project-dependencyform-save').click();
      await expect(dlg(page)).toBeHidden();
      expect(sent).toHaveLength(1);
      expect(sent[0]?.method).toBe('PATCH');
      expect(sent[0]?.ifMatch).toMatch(/^"\d+"$/);
      expect(sent[0]?.body).toEqual({ title: 'Platform release 12.1' });
      const again = page.getByRole('button', { name: 'Edit dependency Platform release 12.1' });
      await expect(again).toBeFocused();
      // the target milestone alone
      await again.click();
      await dlg(page).getByLabel(/^Target milestone/).selectOption({ label: 'The whole project' });
      await page.getByTestId('project-dependencyform-save').click();
      await expect(dlg(page)).toBeHidden();
      expect(sent[1]?.body).toEqual({ target: { projectId: ids.platform, milestoneId: null } });
      // Save with nothing changed sends nothing
      await again.click();
      await page.getByTestId('project-dependencyform-save').click();
      await expect(dlg(page)).toBeHidden();
      expect(sent).toHaveLength(2);
    });
    await test.step('resolve: with a date typed in the grammar, and with none (the server uses today); a resolved dependency offers no Resolve', async () => {
      await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
      const sent = writesOf(page);
      const all = await rows(request, entrySite, bearer);
      const platform = all.find((row) => row.title === 'Platform release 12.1');
      const budget = all.find((row) => row.title === 'Budget approved');
      const resolve = page.getByRole('button', { name: 'Resolve dependency Platform release 12.1' });
      await resolve.click();
      const dialog = page.getByRole('dialog', { name: 'Resolve dependency' });
      await expect(dialog).toContainText('Platform release 12.1');
      await expect(dialog.getByLabel(/^Resolved on/)).toBeFocused();
      await dialog.getByLabel(/^Resolved on/).fill('whenever');
      await page.getByTestId('project-dependencyform-resolve-save').click();
      await expect(page.getByTestId('project-dependencyform-resolve-error-resolvedOn')).toHaveText('Not a date — try +2w, mon, eom or 2/17/27');
      expect(sent).toEqual([]);
      await dialog.getByLabel(/^Resolved on/).fill('yesterday');
      await expect(page.getByTestId('project-dependencyform-resolve-note-resolvedOn')).toHaveText('Thu 12/3/26');
      await dialog.getByLabel(/^Resolved on/).press('Enter');
      await expect(dialog).toBeHidden();
      await expect(page.getByTestId('toast-dependency')).toContainText('Dependency "Platform release 12.1" resolved.');
      expect(sent[0]).toMatchObject({ method: 'POST', path: `/dependencies/${platform?.id ?? ''}/resolve`, body: { resolvedOn: '2026-12-03' } });
      expect(sent[0]?.ifMatch).toMatch(/^"\d+"$/);
      await expect(page.getByTestId(`project-dependency-${platform?.id ?? ''}-status`)).toHaveText('Resolved');
      await expect(resolve).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Add dependency' })).toBeFocused(); // the Resolve button is gone

      await page.getByRole('button', { name: 'Resolve dependency Budget approved' }).click();
      await page.getByTestId('project-dependencyform-resolve-save').click();
      await expect(dialog).toBeHidden();
      expect(sent[1]).toMatchObject({ path: `/dependencies/${budget?.id ?? ''}/resolve`, body: {} });
      const after = await rows(request, entrySite, bearer);
      expect(after.find((row) => row.id === platform?.id)).toMatchObject({ status: 'resolved', resolvedOn: '2026-12-03' });
      expect(after.find((row) => row.id === budget?.id)).toMatchObject({ status: 'resolved', resolvedOn: '2026-12-04' }); // today
    });
  });

  test('R2-PAGE [e2e] a save after the dependency changed elsewhere stays in the dialog with the input kept and says so', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await page.getByRole('button', { name: 'Edit dependency Budget approved' }).click();
    await dlg(page).getByLabel('Depends on').fill('Budget approved (mine)');
    const row = (await rows(request, entrySite, bearer)).find((r) => r.title === 'Budget approved');
    await write(request, entrySite, bearer, 'patch', `/dependencies/${row?.id ?? ''}`, { title: 'Budget approved (theirs)' }, row?.version);
    await page.getByTestId('project-dependencyform-save').click();
    await expect(page.getByTestId('project-dependencyform-error')).toContainText('Someone changed this since you opened it.');
    await expect(dlg(page).getByLabel('Depends on')).toHaveValue('Budget approved (mine)');
    await page.getByTestId('project-dependencyform-cancel').click();
    await discardEdit(page); // OWN-D71
    await expect(section(page)).toContainText('Budget approved (theirs)');
  });

  test('OWN-D66 [e2e] delete: a dependency added by mistake is removed after a confirmation that names it, open or resolved; Escape sends nothing; it leaves the tracker', async ({ page, request, entrySite, bearer }) => {
    const made = await write<{ id: string }>(request, entrySite, bearer, 'post', `/projects/${KEY}/dependencies`, { type: 'vendor', title: 'Added by mistake', needBy: '2026-12-11' });
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    page.on('dialog', () => { throw new Error('a native dialog was opened'); });
    const remove = page.getByRole('button', { name: 'Delete dependency Added by mistake' });
    await remove.click();
    const confirm = page.getByRole('dialog', { name: 'Delete dependency' });
    await expect(confirm).toContainText('Added by mistake');
    await expect(page.getByTestId('project-dependencyform-delete-cancel')).toBeFocused();
    await expectNoSeriousViolations(page, 'the delete dependency confirmation');
    await page.keyboard.press('Escape');
    await expect(confirm).toBeHidden();
    await expect(remove).toBeFocused();
    expect(sent).toEqual([]);
    await remove.click();
    await page.getByTestId('project-dependencyform-delete-confirm').click();
    await expect(confirm).toBeHidden();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: 'DELETE', path: `/dependencies/${made.id}` });
    expect(sent[0]?.ifMatch).toMatch(/^"\d+"$/);
    await expect(page.getByTestId('toast-dependency')).toContainText('Dependency "Added by mistake" deleted.');
    await expect(page.getByTestId(`project-dependency-${made.id}`)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Add dependency' })).toBeFocused();
    expect((await rows(request, entrySite, bearer)).some((row) => row.id === made.id)).toBe(false);
    const tracker = await read<{ groups: { rows: { dependencyId: string }[] }[] }>(request, entrySite, bearer, '/plan/dependency-tracker');
    expect(tracker.groups.flatMap((group) => group.rows).some((row) => row.dependencyId === made.id)).toBe(false);
    // a resolved dependency can be deleted too
    await expect(page.getByRole('button', { name: 'Delete dependency Platform release 12.1' })).toBeVisible();
  });

  test('OWN-D126 [e2e] a dependency changed elsewhere: Save again keeps mine and leaves their other field; Resolve again and Delete again use the version read then', async ({ page, request, entrySite, bearer }) => {
    const made = await write<Row>(request, entrySite, bearer, 'post', `/projects/${KEY}/dependencies`, { type: 'vendor', title: 'Licence renewed', needBy: '2026-12-11' });
    const stored = async () => (await rows(request, entrySite, bearer)).find((row) => row.id === made.id) as Row;
    const elsewhere = async (patch: Record<string, unknown>) => write(request, entrySite, bearer, 'patch', `/dependencies/${made.id}`, patch, (await stored()).version);
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    await page.getByRole('button', { name: 'Edit dependency Licence renewed' }).click();
    await dlg(page).getByLabel('Depends on').fill('Licence renewed (mine)');
    await elsewhere({ needBy: '2026-12-18' });
    await page.getByTestId('project-dependencyform-save').click();
    await expect(page.getByTestId('project-dependencyform-error')).toHaveText('Someone changed this since you opened it. Save again to keep your values, or Cancel to see theirs.');
    expect((await stored()).title).toBe('Licence renewed'); // nothing was overwritten unseen
    await page.getByTestId('project-dependencyform-save').click();
    await expect(dlg(page)).toBeHidden();
    expect(await stored()).toMatchObject({ title: 'Licence renewed (mine)', needBy: '2026-12-18' });
    expect(sent.map((one) => one.body)).toEqual([{ title: 'Licence renewed (mine)' }, { title: 'Licence renewed (mine)' }]);
    expect(sent[1]?.ifMatch).not.toBe(sent[0]?.ifMatch);

    // both change the owner: a typed name here, a person elsewhere
    await page.getByRole('button', { name: 'Edit dependency Licence renewed (mine)' }).click();
    await dlg(page).getByLabel(/^Owner/).selectOption({ label: 'Someone else (type the name)' });
    await dlg(page).getByLabel("Owner's name").fill('Finance office');
    await elsewhere({ ownerId: ids.person });
    await page.getByTestId('project-dependencyform-save').click();
    await expect(page.getByTestId('project-dependencyform-error')).toContainText('Save again to keep your values');
    await page.getByTestId('project-dependencyform-save').click();
    await expect(dlg(page)).toBeHidden();
    expect(await stored()).toMatchObject({ ownerId: null, ownerText: 'Finance office', title: 'Licence renewed (mine)' });

    await page.getByRole('button', { name: 'Resolve dependency Licence renewed (mine)' }).click();
    await elsewhere({ needBy: '2026-12-21' });
    await page.getByTestId('project-dependencyform-resolve-save').click();
    await expect(page.getByTestId('project-dependencyform-resolve-error')).toContainText('Resolve again to resolve it as it is now, or Cancel.');
    await page.getByTestId('project-dependencyform-resolve-save').click();
    await expect(page.getByTestId('dialog-dependency-resolve')).toBeHidden();
    expect((await stored()).status).toBe('resolved');

    await page.getByRole('button', { name: 'Delete dependency Licence renewed (mine)' }).click();
    await elsewhere({ needBy: '2026-12-22' });
    await page.getByTestId('project-dependencyform-delete-confirm').click();
    await expect(page.getByTestId('project-dependencyform-delete-error')).toContainText('Delete again to delete it as it is now, or Cancel.');
    await page.getByTestId('project-dependencyform-delete-confirm').click();
    await expect(page.getByTestId('dialog-dependency-delete')).toBeHidden();
    expect((await rows(request, entrySite, bearer)).some((row) => row.id === made.id)).toBe(false);
  });

  test('R2-PAGE [e2e] a role that may not write sees the dependencies with no control; axe finds no serious violation at 1440, 900 and 390 px', async ({ page, entrySite }) => {
    for (const width of [1440, 900, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
      await expectNoSeriousViolations(page, `the Dependencies section with controls at ${width} px`);
      await page.getByRole('button', { name: 'Add dependency' }).click();
      await expect(dlg(page)).toBeVisible();
      await dlg(page).getByLabel(/^Target project/).selectOption({ label: 'Platform Release' });
      await expectNoSeriousViolations(page, `the dependency dialog at ${width} px`);
      const box = await dlg(page).boundingBox();
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
      await page.keyboard.press('Escape');
      await discardEdit(page); // OWN-D71
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const role of ['viewer', 'contributor']) {
      await asRole(page, role);
      await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
      await expect(section(page)).toContainText('Budget approved (theirs)');
      await expect(section(page).getByRole('button')).toHaveCount(0);
      await expect(section(page).getByRole('columnheader', { name: 'Actions' })).toHaveCount(0);
      await page.unroute('**/api/v1/auth/session');
    }
  });
});

// OWN-D165: the buttons of every table row of the project page are in view without a sideways scroll at 1440 and 900 px. The plan is built through the API
// on a database of its own; today of the site is Friday 2026-12-04. Synthetic names only.
import { entryTest, expect, expectNoSeriousViolations, visit, write } from '../support/entry.ts';

const test = entryTest('tv');
const TABLES = ['project-milestones-table', 'project-deadlines-table', 'project-tasks-table', 'project-waits-table', 'project-people-table', 'project-dependencies-table'];

test('OWN-D165 [e2e] at 1440 and 900 px every row button of the project page is in view and can be pressed with no sideways scroll, long text included; the notes of a dependency are in view at 1440 px; axe is clean', async ({ page, request, entrySite, bearer }) => {
  const post = <T = { id: string }>(path: string, body: Record<string, unknown>) => write<T>(request, entrySite, bearer, 'post', path, body);
  const ana = await post('/people', { name: 'Anastasia Montgomery-Example', kind: 'team' });
  await post('/projects', { key: 'view-target', title: 'Regional Reporting Portal Replacement', startDate: '2026-12-07', sizeDays: 40, lifecycle: 'active' });
  const other = await post('/projects/view-target/milestones', { name: 'First region is live', date: '2027-03-01' });
  const target = await (await request.get(`${entrySite.api.baseUrl}/api/v1/projects/view-target`, { headers: { authorization: `Bearer ${bearer}` } })).json() as { data: { id: string } };
  await post('/projects', { key: 'view-main', title: 'View Main', startDate: '2026-12-07', lifecycle: 'active' });
  const own = await post('/projects/view-main/milestones', { name: 'Vendor interface agreed with every region', date: '2027-01-15', doneWhen: 'The interface document is signed by the vendor and by every region.' });
  await post('/projects/view-main/milestones', { kind: 'deadline', name: 'The contract for the present system ends', date: '2027-03-31', deadlineType: 'hard' });
  await post('/projects/view-main/tasks', { name: 'Write the interface document and have it read by the vendor', milestoneId: own.id, effortDays: 10 });
  await post('/projects/view-main/waits', { name: 'The vendor reads the interface document', startDate: '2026-12-21', days: 5 });
  await post('/projects/view-main/assignments', { personId: ana.id, allocationPercent: 50, role: 'Lead analyst for the interface' });
  await post('/projects/view-main/dependencies', { type: 'project', title: 'The reporting portal takes the new interface', target: { projectId: target.data.id, milestoneId: other.id }, milestoneId: own.id, ownerId: ana.id });
  await post('/projects/view-main/dependencies', { type: 'project', title: 'Portal project', target: { projectId: target.data.id } });

  await visit(page, entrySite, '/projects/view-main', 'project-ready');
  for (const width of [1440, 900]) {
    await page.setViewportSize({ width, height: 900 });
    for (const id of TABLES) {
      const table = page.getByTestId(id);
      await expect(table).toBeVisible();
      const region = table.locator('xpath=..');
      // only the Dependencies table, with eleven columns, is wider than a 900 px window
      const over = await region.evaluate((el) => el.scrollWidth - el.clientWidth);
      if (width === 1440 || id !== 'project-dependencies-table') expect.soft(over, `${id} fits at ${width} px`).toBeLessThanOrEqual(0);
      const frame = await region.boundingBox();
      const buttons = table.locator('.row-actions button');
      expect(await buttons.count(), id).toBeGreaterThan(0);
      for (const button of await buttons.all()) {
        const box = await button.boundingBox();
        expect.soft(box && frame && box.x >= frame.x && box.x + box.width <= frame.x + frame.width, `${id} at ${width} px: ${await button.getAttribute('aria-label')}`).toBe(true);
      }
      expect(await region.evaluate((el) => el.scrollLeft), 'nothing was scrolled').toBe(0);
    }
    if (width === 1440) {
      const frame = await page.getByTestId('project-dependencies-table').locator('xpath=..').boundingBox();
      const heading = await page.getByTestId('project-dependencies-table').getByRole('columnheader', { name: 'Notes' }).boundingBox();
      const actions = await page.getByTestId('project-dependencies-table').getByRole('columnheader', { name: 'Actions' }).boundingBox();
      expect.soft(frame && heading && actions && heading.x + heading.width <= actions.x + 1 && actions.x + actions.width <= frame.x + frame.width + 1, 'Notes are not under Actions').toBe(true);
    }
    // a control that takes the keyboard is not left under the Actions column
    for (const id of TABLES) {
      const pill = page.getByTestId(id).locator('tbody button:not(.row-actions button):not(.table-group-toggle)').last();
      if (await pill.count() === 0) continue;
      await pill.focus();
      const at = await pill.boundingBox();
      const edge = await page.getByTestId(id).locator('td:has(> .row-actions)').last().boundingBox();
      expect.soft(at && edge && at.x + at.width <= edge.x + 1, `${id} at ${width} px: the focused control`).toBe(true);
    }
    expect(await page.locator('html').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    // from the top: the keyboard steps above leave a row half under the page's fixed header, which axe reads as a small target
    await page.evaluate('window.scrollTo(0, 0)');
    await expect.poll(() => page.evaluate('window.scrollY')).toBe(0);
    await expectNoSeriousViolations(page, `the project page at ${width} px`);
    for (const id of TABLES) await page.getByTestId(id).locator('xpath=..').screenshot({ path: test.info().outputPath(`${id}-${width}.png`) });
    await page.getByTestId('project-dependencies-table').getByRole('button', { name: 'Edit dependency Portal project' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    for (const id of TABLES) await page.getByTestId(id).locator('xpath=..').evaluate((el) => { el.scrollLeft = 0; });
  }
});

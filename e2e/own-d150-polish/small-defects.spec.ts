// OWN-D150 (h): small defects that earlier slices recorded and left open. The other two of the list are tested beside their screens
// (`e2e/r3-load-drawer`, `e2e/own-d119-settings-projects`). A database of its own; today of the site is Friday 2026-12-04. Synthetic names only.
import { entryTest, expect, expectNoSeriousViolations, visit, write, writesOf } from '../support/entry.ts';

const test = entryTest('ds');
test.describe.configure({ mode: 'serial' });

let avery = '';
test.beforeAll(async ({ request, entrySite, bearer }) => {
  const add = <T,>(path: string, body: Record<string, unknown>) => write<T>(request, entrySite, bearer, 'post', path, body);
  avery = (await add<{ id: string }>('/people', { name: 'Avery', kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }] })).id;
  await add('/projects', { key: 'ds-work', title: 'Small Work', lifecycle: 'active', startDate: '2026-12-07', sizeDays: 60 });
  await add('/projects/ds-work/assignments', { personId: avery, allocationPercent: 50 });
});

test.describe('Small defects left open by earlier slices (OWN-D150 h)', () => {
  test('OWN-D150-AC-24 [e2e] Home offers the lifecycles it can show, the three of the plan; Projects offers the closed ones too', async ({ page, entrySite }) => {
    await visit(page, entrySite, '/', 'projects-ready');
    await page.getByTestId('filter-button-lifecycle').click();
    await expect(page.getByTestId('filter-menu-lifecycle').getByRole('checkbox')).toHaveCount(3);
    for (const closed of ['complete', 'deferred', 'cancelled']) await expect(page.getByTestId(`filter-option-lifecycle-${closed}`)).toHaveCount(0);
    await expectNoSeriousViolations(page, 'Home with the Lifecycle filter open');
    await visit(page, entrySite, '/projects', 'projects-ready');
    await page.getByTestId('filter-button-lifecycle').click();
    await expect(page.getByTestId('filter-menu-lifecycle').getByRole('checkbox')).toHaveCount(6);
  });

  test('OWN-D150-AC-25 [e2e] a month with no capacity at all reads "not available" in the capacity preview, as it does once saved, and a percentage in the other months; the name of a milestone and of a task stops at 120 characters, the limit of the server', async ({ page, entrySite }) => {
    await visit(page, entrySite, '/workload', 'load-ready');
    const sent = writesOf(page);
    await page.getByTestId(`load-button-capacity-${avery}`).click();
    await expect(page.getByTestId('person-capacityform')).toBeVisible();
    const row = async (from: string, percent: string) => {
      const at = await page.locator('[data-testid^="person-capacityform-row-"]').count();
      await page.getByTestId('person-capacityform-add').click();
      await page.getByTestId(`person-capacityform-from-${at}`).fill(from);
      await page.getByTestId(`person-capacityform-percent-${at}`).fill(percent);
    };
    await row('2/1/27', '0');
    await row('3/1/27', '100');
    const february = page.getByTestId(`load-cell-${avery}-2027-02`);
    await expect(february).toHaveAttribute('data-preview', 'true');
    await expect(february).toHaveText('not available');
    await expect(february).toHaveAccessibleName(/not available \(capacity 0\) after the change/);
    await expect(page.getByTestId(`load-cell-${avery}-2027-01`)).toHaveText(/^\d+%$/);
    await page.getByTestId('person-capacityform-save').click();
    await expect(page.getByTestId('person-capacityform')).toHaveCount(0);
    await expect(february).toHaveText('not available'); // saved: the same words
    expect(sent.filter((one) => one.method !== 'GET')).toHaveLength(1);

    // the forms of the project page: 121 characters are refused before anything is sent, 120 are taken
    await visit(page, entrySite, '/projects/ds-work', 'project-ready');
    const writes = writesOf(page);
    await page.getByRole('button', { name: 'Add task' }).click();
    await page.getByTestId('project-taskform-name').fill('t'.repeat(121));
    await page.getByTestId('project-taskform-save').click();
    await expect(page.getByTestId('project-taskform')).toContainText('The name can be at most 120 characters.');
    expect(writes).toEqual([]);
    await page.getByTestId('project-taskform-name').fill('t'.repeat(120));
    await page.getByTestId('project-taskform-save').click();
    await expect(page.getByTestId('toast-task')).toBeVisible();
    await page.getByRole('button', { name: 'Add milestone' }).click();
    await page.getByTestId('project-milestoneform-name').fill('m'.repeat(121));
    await page.getByTestId('project-milestoneform-save').click();
    await expect(page.getByTestId('project-milestoneform')).toContainText('The name can be at most 120 characters.');
    await page.getByTestId('project-milestoneform-name').fill('m'.repeat(120));
    await page.getByTestId('project-milestoneform-save').click();
    await expect(page.getByTestId('toast-milestone')).toBeVisible();
    expect(writes.map((one) => one.method)).toEqual(['POST', 'POST']);
  });
  test('R3-POLISH [e2e] at 390 and 320 px a person with a long name does not let the fixed person column of Workload cover the months: the name breaks, a month stays beside it, and the first cell opens by pointer', async ({ page, request, entrySite, bearer }) => {
    const long = await write<{ id: string }>(request, entrySite, bearer, 'post', '/people', { name: 'Maximilian-Alexander Featherstonehaugh-Cholmondeley', kind: 'team' });
    await write(request, entrySite, bearer, 'post', '/projects/ds-work/assignments', { personId: long.id, allocationPercent: 40 });
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await visit(page, entrySite, '/workload', 'load-ready');
      await expect(page.getByTestId(`load-person-${long.id}`)).toHaveText('Maximilian-Alexander Featherstonehaugh-Cholmondeley');
      const cell = page.locator('[data-testid^="load-cell-"]').first();
      await cell.scrollIntoViewIfNeeded();
      const column = await page.locator('th.load-person').first().boundingBox();
      const first = await cell.boundingBox();
      const wrap = await page.locator('.load-heatmap-wrap').boundingBox();
      const box = { columnRight: (column?.x ?? 0) + (column?.width ?? 0), cellLeft: first?.x ?? 0, cellRight: (first?.x ?? 0) + (first?.width ?? 0), wrapRight: (wrap?.x ?? 0) + (wrap?.width ?? 0), page: await page.evaluate<number>('document.documentElement.scrollWidth - document.documentElement.clientWidth') };
      expect(column !== null && first !== null && wrap !== null).toBe(true);
      expect(box.cellLeft, `${width} px: the first month starts where the person column ends`).toBeGreaterThanOrEqual(box.columnRight - 1);
      expect(box.cellRight, `${width} px: the first month is whole beside the person column`).toBeLessThanOrEqual(box.wrapRight + 1);
      expect(box.page, `${width} px: the page does not scroll sideways`).toBeLessThanOrEqual(0);
      await cell.click({ timeout: 5_000 });
      await expect(page.getByTestId('load-popover')).toBeVisible();
      await page.keyboard.press('Escape');
    }
    // the last month, scrolled to, is clear of the person column too
    const last = page.locator(`[data-testid^="load-cell-${long.id}-"]`).last();
    await last.scrollIntoViewIfNeeded();
    await last.click({ timeout: 5_000 });
    await expect(page.getByTestId('load-popover')).toBeVisible();
  });
});

// OWN-D83 (2026-12-22): a menu, a popover or a tooltip is in front of everything and whole. The status menus and the size tooltip were cut off at the bottom
// of their table cell (`overflow: hidden`), so only the first choice could be seen. "In front" is tested with the browser's own hit test at the middle of
// every choice. The plan is built through the API on a database of its own. Synthetic names only.
import type { Locator, Page } from '@playwright/test';
import { entryTest, expect, write, visit, writesOf, expectNoSeriousViolations } from '../support/entry.ts';

const test = entryTest('mf');
test.describe.configure({ mode: 'serial' });

const KEY = 'menus-front';
const LOW = 'menus-low-row';
const tasks: string[] = [];
const milestones: string[] = [];
let person = '';

/** The parts of `items` that are covered, cut off or outside the window: empty when every one can be seen and pressed. `scrolls`: a long list may scroll inside its own menu. */
const hidden = (items: Locator, scrolls = false): Promise<string[]> => items.evaluateAll((nodes, reach) => nodes.flatMap((node) => {
  if (reach) node.scrollIntoView({ block: 'nearest' });
  const doc = node.ownerDocument;
  const box = node.getBoundingClientRect();
  const name = (node.textContent ?? '').trim();
  if (box.width === 0 || box.height === 0) return [`${name}: not drawn`];
  if (box.left < 0 || box.top < 0 || box.right > doc.documentElement.clientWidth || box.bottom > doc.documentElement.clientHeight) return [`${name}: outside the window`];
  // the middle and just inside each side: a tooltip cut off at half its height still has its middle
  return ([[0.5, 0.5], [0.5, 0.12], [0.5, 0.88], [0.1, 0.5], [0.9, 0.5]] as const).flatMap(([x, y]) => {
    const top = doc.elementFromPoint(box.left + box.width * x, box.top + box.height * y);
    return top !== null && (top === node || node.contains(top)) ? [] : [`${name}: covered at ${x},${y} by ${top?.tagName ?? 'nothing'}`];
  });
}), scrolls);
const sideways = (page: Page): Promise<number> => page.locator('html').evaluate((el) => el.scrollWidth - el.clientWidth);
const whole = async (page: Page, panel: Locator, what: string): Promise<void> => {
  await expect(panel, what).toBeVisible();
  const box = await panel.boundingBox();
  const view = page.viewportSize();
  expect(box !== null && view !== null && box.x >= 0 && box.y >= 0 && box.x + box.width <= view.width && box.y + box.height <= view.height, `${what} is inside the window: ${JSON.stringify(box)}`).toBe(true);
  expect(await panel.evaluate((el) => el.matches(':popover-open')), `${what} is in the top layer`).toBe(true);
  expect(await sideways(page), `${what}: the page does not scroll sideways`).toBeLessThanOrEqual(0);
};

test.describe('Menus, popovers and tooltips are in front and whole (OWN-D83)', () => {
  test('OWN-D83-AC-01 [e2e] the status menu of a middle and of the last task, of a milestone and of a deadline shows every choice in front of the rows; a choice below the row is picked with the mouse', async ({ page, request, entrySite, bearer }) => {
    person = (await write<{ id: string }>(request, entrySite, bearer, 'post', '/people', { name: 'Mena Menus', kind: 'team', capacity: [{ from: '2026-12-01', percent: 100 }] })).id;
    await write(request, entrySite, bearer, 'post', '/goals', { name: 'Goal in front', color: '#2a78d6' });
    await write(request, entrySite, bearer, 'post', '/projects', { key: KEY, title: 'Menus in Front', startDate: '2026-12-07', lifecycle: 'active' });
    await write(request, entrySite, bearer, 'post', `/projects/${KEY}/assignments`, { personId: person, allocationPercent: 50 });
    for (const [name, date] of [['Design', '2026-12-18'], ['Build', '2027-01-15']]) milestones.push((await write<{ id: string }>(request, entrySite, bearer, 'post', `/projects/${KEY}/milestones`, { name, date })).id);
    milestones.push((await write<{ id: string }>(request, entrySite, bearer, 'post', `/projects/${KEY}/milestones`, { name: 'Audit', kind: 'deadline', deadlineType: 'soft', date: '2027-03-31' })).id);
    for (const [name, at] of [['One', 0], ['Two', 0], ['Three', 0], ['Four', 1], ['Five', 1]] as const) tasks.push((await write<{ id: string }>(request, entrySite, bearer, 'post', `/projects/${KEY}/tasks`, { name, effortDays: 2, milestoneId: milestones[at] })).id);
    await write(request, entrySite, bearer, 'post', `/projects/${KEY}/dependencies`, { type: 'decision', title: 'Budget approved' });
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    for (const id of [`project-task-status-${tasks[1]}`, `project-task-status-${tasks[4]}`, `project-milestone-status-${milestones[0]}`, `project-milestone-status-${milestones[1]}`, `project-milestone-status-${milestones[2]}`]) {
      const trigger = page.getByTestId(id);
      await trigger.click();
      const menu = page.getByTestId(`${id}-menu`);
      await whole(page, menu, id);
      await expect(menu).toHaveRole('menu');
      const options = menu.getByRole('menuitemradio');
      await expect(options).toHaveCount(id.includes('task') ? 3 : 2);
      expect(await hidden(options), id).toEqual([]);
      const gap = ((await menu.boundingBox())?.y ?? 0) - ((await trigger.boundingBox())?.y ?? 0) - ((await trigger.boundingBox())?.height ?? 0);
      expect(Math.abs(gap - 4), 'right under its pill').toBeLessThanOrEqual(1);
      await trigger.click(); // the pill closes it again
      await expect(menu).toHaveCount(0);
    }
    expect(sent).toEqual([]);
    const second = page.getByTestId(`project-task-status-${tasks[1]}`);
    await second.click();
    const done = await page.getByTestId(`project-task-status-${tasks[1]}-option-done`).boundingBox();
    await page.mouse.click((done?.x ?? 0) + (done?.width ?? 0) / 2, (done?.y ?? 0) + (done?.height ?? 0) / 2); // where it is seen, not where it is in the document
    await expect(second).toContainText('Done');
    expect(sent.map((one) => [one.path, one.body])).toEqual([[`/tasks/${tasks[1]}/status`, { status: 'done' }]]);
  });

  test('OWN-D83-AC-02 [e2e] the keys, a press outside and the focus work as before; with no room below the menu opens above; it follows its pill when the page scrolls', async ({ page, entrySite }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const id = `project-task-status-${tasks[3]}`;
    const trigger = page.getByTestId(id);
    const menu = page.getByTestId(`${id}-menu`);
    const option = (value: string) => page.getByTestId(`${id}-option-${value}`);
    await trigger.focus();
    await page.keyboard.press('Enter');
    await expect(option('not-started')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(option('in-progress')).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    await expect(option('done')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await trigger.click();
    await page.getByRole('heading', { name: 'Plan tasks' }).click(); // a press outside
    await expect(menu).toHaveCount(0);
    // the pill at the bottom edge of the window
    await page.evaluate(`(() => { const box = document.querySelector('[data-testid="${id}"]').getBoundingClientRect(); window.scrollBy(0, box.bottom - window.innerHeight + 20); })()`);
    await trigger.click();
    await whole(page, menu, 'the menu at the bottom of the window');
    expect(await hidden(menu.getByRole('menuitemradio'))).toEqual([]);
    const above = async (): Promise<number> => ((await trigger.boundingBox())?.y ?? 0) - ((await menu.boundingBox())?.y ?? 0) - ((await menu.boundingBox())?.height ?? 0);
    expect(Math.abs((await above()) - 4)).toBeLessThanOrEqual(1);
    const low = (await trigger.boundingBox())?.y ?? 0;
    await page.mouse.wheel(0, 60);
    await expect.poll(async () => low - ((await trigger.boundingBox())?.y ?? 0), { message: 'the page scrolled' }).toBeGreaterThan(20);
    await expect.poll(async () => { const pill = await trigger.boundingBox(); const box = await menu.boundingBox(); return pill && box ? Math.min(Math.abs(pill.y - box.y - box.height - 4), Math.abs(box.y - pill.y - pill.height - 4)) : 99; }, { message: 'the menu is beside its pill after the scroll' }).toBeLessThanOrEqual(1);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(trigger).toContainText('In progress');
    await expect(trigger).toBeFocused();
  });

  test('OWN-D83-AC-03 [e2e] the tooltip of the size chip, in the Scope panel and in the header, is whole and in front, on hover and on focus; Esc closes it', async ({ page, request, entrySite, bearer }) => {
    // as in the owner's picture: with no one assigned the Scope row is low, and the tooltip hangs over the next row
    await write(request, entrySite, bearer, 'post', '/projects', { key: LOW, title: 'Low Scope Row', startDate: '2026-12-07', lifecycle: 'active', sizeDays: 20 });
    for (const [key, width] of [[LOW, 1440], [KEY, 1440], [KEY, 390]] as const) {
      await page.setViewportSize({ width, height: 900 });
      await visit(page, entrySite, `/projects/${key}`, 'project-ready');
      for (const id of ['project-triangle-band', 'project-header-band']) {
        const chip = page.getByTestId(id);
        const tip = page.locator('.tip', { has: chip }).getByRole('tooltip');
        await chip.scrollIntoViewIfNeeded();
        await chip.hover();
        await whole(page, tip, `${id} of ${key} at ${width} px`);
        expect(await hidden(tip), `${id} of ${key} at ${width} px`).toEqual([]);
        const over = ((await tip.boundingBox())?.y ?? 0) + ((await tip.boundingBox())?.height ?? 0) - (await page.getByTestId('project-triangle-scope').evaluate((el) => el.getBoundingClientRect().bottom));
        await page.mouse.move(2, 2);
        await expect(tip).toBeHidden();
        if (key === LOW && id === 'project-triangle-band') expect(over, 'the tooltip reaches over the next row').toBeGreaterThan(0);
        await chip.focus();
        await expect(tip).toBeVisible();
        await expect(chip).toHaveAccessibleDescription(/\S/);
        await page.keyboard.press('Escape');
        await expect(tip).toBeHidden();
      }
    }
  });

  test('OWN-D83-AC-04 [e2e] every other menu is whole and in front at 1440, 900 and 390 px: the filters, Columns, Type, the Legend, the user menu and More; a list longer than the window scrolls inside its menu', async ({ page, entrySite }) => {
    test.setTimeout(120_000);
    const screens: { path: string; ready: string; triggers: string[] }[] = [
      { path: '/projects?view=table', ready: 'projects-ready', triggers: ['filter-button-goal', 'filter-button-person', 'filter-button-lifecycle', 'projects-button-columns', 'shell-user-menu'] },
      { path: '/dependencies', ready: 'deps-ready', triggers: ['filter-button-goal', 'deps-filter-button-type'] },
      { path: '/workload', ready: 'load-ready', triggers: ['filter-button-goal', 'filter-button-lifecycle'] },
      { path: '/roadmap', ready: 'roadmap-ready', triggers: ['filter-button-goal', 'filter-button-lifecycle', 'roadmap-button-legend'] },
    ];
    for (const width of [1440, 900, 390]) {
      await page.setViewportSize({ width, height: 900 });
      for (const screen of screens) {
        await visit(page, entrySite, screen.path, screen.ready);
        for (const id of [...screen.triggers, ...(width === 390 ? ['nav-button-more'] : [])]) {
          const trigger = page.getByTestId(id);
          await trigger.click();
          const what = `${id} on ${screen.path} at ${width} px`;
          const panel = page.locator('.popover-panel, .menu-panel, .rail-more-panel');
          await whole(page, panel, what);
          expect(await hidden(panel.locator('label, a, button, li:not(:has(a))'), true), what).toEqual([]);
          if (id === screen.triggers[0]) await expectNoSeriousViolations(page, what);
          await page.keyboard.press('Escape');
          await expect(panel).toHaveCount(0);
          await expect(trigger).toBeFocused();
        }
      }
    }
    await page.setViewportSize({ width: 900, height: 330 });
    await visit(page, entrySite, '/projects?view=table', 'projects-ready');
    await page.getByTestId('projects-button-columns').click();
    const columns = page.getByTestId('projects-menu-columns');
    await whole(page, columns, 'Columns in a low window');
    expect(await columns.evaluate((el) => el.scrollHeight - el.clientHeight), 'there is more than fits').toBeGreaterThan(0);
    const last = columns.getByRole('checkbox').last();
    await last.scrollIntoViewIfNeeded();
    expect(await hidden(columns.locator('label').last())).toEqual([]);
    expect(await columns.evaluate((el) => el.scrollTop), 'the list keeps its place while it scrolls').toBeGreaterThan(0);
  });

  test('OWN-D83-AC-05 [e2e] in a dialog the month grid is in front of the dialog, whole, also where there is no room below, and Esc closes the grid only', async ({ page, entrySite }) => {
    for (const size of [{ width: 1440, height: 900 }, { width: 1440, height: 560 }, { width: 390, height: 800 }]) {
      await page.setViewportSize(size);
      await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
      await page.getByTestId('project-milestone-add').click();
      await page.getByTestId('project-milestoneform-date-calendar').click();
      const grid = page.getByTestId('project-milestoneform-date-calendar-panel');
      await expect(grid).toBeVisible();
      expect(await hidden(grid.locator('td[tabindex], button')), `at ${size.width} x ${size.height}`).toEqual([]);
      expect(await sideways(page)).toBeLessThanOrEqual(0);
      await page.keyboard.press('Escape');
      await expect(grid).toHaveCount(0);
      await expect(page.getByTestId('dialog-milestone-form')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('dialog-milestone-form')).toBeHidden();
    }
  });

  test('OWN-D83-AC-06 [e2e] the Workload breakdown and the Workload chart tooltip (also at 390 px) and at 1440 px the name of a calendar window on the Roadmap are whole and in front', async ({ page, request, entrySite, bearer }) => {
    await write(request, entrySite, bearer, 'post', '/events', { name: 'Freeze in front', kind: 'freeze', start: '2026-12-14', finish: '2027-01-08', scope: 'all' });
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await visit(page, entrySite, '/workload', 'load-ready');
      await page.getByTestId(`load-cell-${person}-2026-12`).click();
      const breakdown = page.getByTestId('load-popover');
      await expect(breakdown).toBeVisible();
      expect(await hidden(breakdown), `the breakdown at ${width} px`).toEqual([]);
      await page.keyboard.press('Escape');
      const bars = page.locator('[data-testid^="load-bar-"]');
      for (const bar of [bars.first(), bars.nth(Math.floor((await bars.count()) / 2)), bars.last()]) {
        await bar.focus();
        await whole(page, page.getByTestId('load-chart-tooltip'), `the chart tooltip at ${width} px`);
      }
      await visit(page, entrySite, '/roadmap', 'roadmap-ready');
      const band = page.locator('[data-name="Freeze in front"]');
      const label = page.locator('.gantt-band-label');
      const chart = await page.getByTestId('roadmap-chart').boundingBox();
      if (width === 1440) {
        const box = await band.boundingBox();
        await page.mouse.move((box?.x ?? 0) + 30, (box?.y ?? 0) + (box?.height ?? 0) - 6); // under the bar of the last row
        await whole(page, label, 'the name of the window');
        await expect(label).toHaveText('Freeze in front');
        // scrolled so that the band begins under the name column: its name starts beside the column, not under it
        await page.getByTestId('roadmap-chart').evaluate((el) => { el.scrollLeft += 60; });
        await expect.poll(async () => (await label.boundingBox())?.x ?? 0).toBeGreaterThanOrEqual((chart?.x ?? 0) + 350);
        await page.mouse.move(2, 2);
        await expect(label).toHaveCount(0);
      }
      expect(await sideways(page)).toBeLessThanOrEqual(0);
    }
  });

  test('OWN-D83 [e2e] axe finds no serious violation with a status menu or a tooltip open at 1440, 900 and 390 px', async ({ page, entrySite }) => {
    for (const width of [1440, 900, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
      const id = `project-task-status-${tasks[2]}`;
      await page.getByTestId(id).click();
      await whole(page, page.getByTestId(`${id}-menu`), `the status menu at ${width} px`);
      expect(await hidden(page.getByTestId(`${id}-menu`).getByRole('menuitemradio')), `at ${width} px`).toEqual([]);
      await expectNoSeriousViolations(page, `an open status menu at ${width} px`);
      await page.keyboard.press('Escape');
      await page.getByTestId('project-triangle-band').focus();
      await expectNoSeriousViolations(page, `an open tooltip at ${width} px`);
    }
  });
});

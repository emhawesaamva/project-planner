// R2-JOURNEYS lane J6 ("Screens agree and keep their place"): the [e2e] criteria of UC-37, UC-39, UC-42, UC-43, UC-44 and UC-46 that the plan
// fixture can show without changing data, with real pointer input (mouse down, move, up; clicks 50 ms apart; Back). They read the plan fixture
// (`site`) and change nothing. Synthetic data only.
// NOT RUN when written (Playwright could not run in that session): the first run of this file is its first check.
// Not covered here, because each needs data or a clock this file does not set up: UC-35 (the clock moved past midnight), UC-36 (a past-due
// milestone), UC-38 (a 409 and a slow save), UC-40 (a person added while a popover is open), UC-44 expand-all on 150 projects, UC-45 (more
// than 500 closed projects). Their logic is unit-tested in apps/web (the tests are named with the same criterion ids).
import { asRole } from '../support/entry.ts';
import { test, expect, read, visit } from '../support/screens.ts';
import type { Page } from '@playwright/test';

interface Tracker { groups: { rows: { dependencyId: string; projectKey: string }[] }[] }

const chartPlace = (page: Page): Promise<{ left: number; top: number }> => page.getByTestId('roadmap-chart').evaluate((el) => ({ left: el.scrollLeft, top: el.scrollTop }));

test.describe('Screens agree and keep their place (R2-JOURNEYS J6)', () => {
  test('UC-37-AC-01 [e2e] pan the Roadmap, open a bar, Back: the same place is on screen; a reload keeps it too', async ({ page, site }) => {
    await visit(page, site, '/roadmap', 'roadmap-ready');
    const chart = page.getByTestId('roadmap-chart');
    const box = await chart.boundingBox();
    expect(box).toBeTruthy();
    // wheel over the timeline: right and down
    await page.mouse.move((box?.x ?? 0) + 600, (box?.y ?? 0) + 200);
    await page.mouse.wheel(250, 0);
    await page.mouse.wheel(0, 120);
    await expect.poll(async () => (await chartPlace(page)).left).toBeGreaterThan(200);
    // `mouse.wheel` does not wait for the scroll: read the place only once it has stopped moving. In a full run other specs of the worker add projects to
    // this site, the chart then scrolls down too, and a read between the two wheels gave top 0 where 78 was (correctly) restored after Back.
    let before = await chartPlace(page);
    await expect.poll(async () => {
      await page.evaluate('new Promise((resolve) => { requestAnimationFrame(() => requestAnimationFrame(() => { setTimeout(resolve, 20); })); })');
      const now = await chartPlace(page);
      const still = now.left === before.left && now.top === before.top;
      before = now;
      return still;
    }, { message: 'the chart has stopped scrolling' }).toBe(true);
    await expect.poll(() => page.evaluate('Boolean(window.history.state && window.history.state.ppRoadmap)'), { message: 'the place is in the history entry' }).toBe(true);
    // open a project from a link of the chart that is on screen, then Back
    const open = page.locator('[data-testid^="roadmap-open-"]').first();
    await open.click();
    await expect(page.getByTestId('project-ready')).toBeAttached();
    await page.goBack();
    await expect(page.getByTestId('roadmap-ready')).toBeAttached();
    await expect.poll(async () => (await chartPlace(page)).left).toBe(before.left);
    expect((await chartPlace(page)).top).toBe(before.top);
    // a reload keeps the entry's place
    await page.reload();
    await expect(page.getByTestId('roadmap-ready')).toBeAttached();
    await expect.poll(async () => (await chartPlace(page)).left).toBe(before.left);
  });

  test('UC-37-AC-01 [e2e] a fresh visit opens at today: the today line is on screen, inside the timeline', async ({ page, site }) => {
    await visit(page, site, '/roadmap', 'roadmap-ready');
    const chart = await page.getByTestId('roadmap-chart').boundingBox();
    const today = await page.getByTestId('roadmap-today').boundingBox();
    expect(chart && today && today.x >= chart.x + 350 && today.x < chart.x + chart.width, 'today is right of the label column and on screen').toBe(true);
  });

  test('UC-39-AC-01 [e2e] a project opened from the Roadmap: the tab title is the project title and focus is on the heading', async ({ page, site }) => {
    await visit(page, site, '/roadmap', 'roadmap-ready');
    await page.getByTestId('roadmap-open-alpha-upgrade').click();
    await expect(page.getByTestId('project-ready')).toBeAttached();
    const heading = page.getByTestId('project-header-title');
    const title = (await heading.innerText()).trim();
    await expect.poll(() => page.title()).toContain(title);
    expect((await page.title()).startsWith(`${title} - `)).toBe(true);
    await expect(heading).toBeFocused();
  });

  test('UC-42-AC-01 [e2e] two clicks within 50 ms on a Quarters arrow move two quarters; two quick Type ticks on Dependencies both land', async ({ page, site }) => {
    await visit(page, site, '/quarters', 'quarters-ready');
    const later = page.getByTestId('quarters-button-later');
    await later.click();
    await expect(page.getByTestId('quarters-ready')).toBeAttached();
    const one = new URL(page.url()).searchParams.get('from') as string;
    expect(one).toMatch(/^\d{4}-\d{2}$/);
    const months = (ym: string): number => Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7));
    const box = await later.boundingBox();
    await page.mouse.click((box?.x ?? 0) + 5, (box?.y ?? 0) + 5);
    await page.mouse.click((box?.x ?? 0) + 5, (box?.y ?? 0) + 5, { delay: 0 }); // no wait between the two
    await expect.poll(() => months(new URL(page.url()).searchParams.get('from') ?? one) - months(one)).toBe(6);

    await visit(page, site, '/dependencies', 'deps-ready');
    await page.getByTestId('deps-filter-button-type').click();
    const boxes = page.locator('[data-testid^="deps-filter-option-type-"]');
    expect(await boxes.count()).toBeGreaterThan(1);
    const first = await boxes.nth(0).boundingBox();
    const second = await boxes.nth(1).boundingBox();
    await page.mouse.click((first?.x ?? 0) + 4, (first?.y ?? 0) + 4);
    await page.mouse.click((second?.x ?? 0) + 4, (second?.y ?? 0) + 4);
    await expect.poll(() => (new URL(page.url()).searchParams.get('type') ?? '').split(',').filter(Boolean).length).toBe(2);
  });

  test('UC-43-AC-01 [e2e] one Back leaves the page after opening and closing the Scope drawer, and after Today on the Roadmap', async ({ page, site }) => {
    await visit(page, site, '/projects', 'projects-ready');
    await page.getByTestId('projects-card-link-alpha-upgrade').click();
    await expect(page.getByTestId('project-ready')).toBeAttached();
    await page.getByTestId('project-size-open').click();
    await expect(page.getByTestId('drawer-size')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('drawer-size')).toHaveCount(0);
    await page.goBack();
    await expect(page).toHaveURL(/\/projects(\?.*)?$/);
    await expect(page.getByTestId('projects-ready')).toBeAttached();

    await page.goto(`${site.api.baseUrl}/goals`);
    await page.goto(`${site.api.baseUrl}/roadmap`);
    await expect(page.getByTestId('roadmap-ready')).toBeAttached();
    await page.getByTestId('roadmap-button-today').click();
    await expect(page.getByTestId('roadmap-ready')).toBeAttached();
    await page.goBack();
    await expect(page).toHaveURL(/\/goals$/);
  });

  for (const role of ['owner', 'viewer']) {
    test(`UC-44-AC-01 [e2e] ${role}: dragging across the text of a cell in the Projects table (title, status, group, start, a calculated end) selects it and the page stays; a plain click opens the project, or for the owner the editor of an editable cell (OWN-D112)`, async ({ page, site }) => {
      if (role !== 'owner') await asRole(page, role);
      await visit(page, site, '/projects?view=table', 'projects-ready');
      const cell = (column: string) => page.getByTestId(`projects-cell-alpha-upgrade-${column}`);
      const menuOrEditor = page.locator('.entry-edit, [role="menu"]');
      for (const [column, words] of [['title', 'Alpha Upgrade'], ['status', 'Active'], ['group', 'Platform renewal'], ['start', '2/1/27'], ['end', '2/25/27']] as const) {
        const text = cell(column).getByText(words, { exact: column !== 'end' }).first();
        await text.scrollIntoViewIfNeeded();
        const box = await text.boundingBox();
        const y = (box?.y ?? 0) + (box?.height ?? 0) / 2;
        // mouse down at the left of the text, move across it, up: a text selection inside the row
        await page.mouse.move((box?.x ?? 0) + 1, y);
        await page.mouse.down();
        await page.mouse.move((box?.x ?? 0) + (box?.width ?? 0) - 1, y, { steps: 6 });
        await page.mouse.up();
        expect(((await page.evaluate('String(window.getSelection() ?? "")')) as string).length, column).toBeGreaterThan(2);
        await expect(page, column).toHaveURL(/\/projects\?view=table$/);
        await expect(menuOrEditor, column).toHaveCount(0);
        await page.evaluate('window.getSelection()?.removeAllRanges()');
      }
      if (role === 'owner') { // a click on an editable cell, also beside its text, edits it; the page stays
        for (const position of [undefined, { x: 190, y: 8 }]) {
          await page.locator('td', { has: cell('start') }).click(position ? { position } : {});
          await expect(page.getByTestId('projects-edit-alpha-upgrade-start-input')).toBeFocused();
          await page.keyboard.press('Escape');
          await expect(page.getByTestId('projects-edit-alpha-upgrade-start')).toBeFocused();
        }
        await expect(page).toHaveURL(/\/projects\?view=table$/);
        await cell('end').click(); // calculated: not editable
      } else await cell('start').click();
      await expect(page).toHaveURL(/\/projects\/alpha-upgrade$/);
      await visit(page, site, '/projects?view=table', 'projects-ready');
      await cell('title').getByRole('link').click();
      await expect(page).toHaveURL(/\/projects\/alpha-upgrade$/);
    });
  }

  test('UC-44-AC-01 [e2e] a drag on the Roadmap background selects no text, and the label column does not show the hand', async ({ page, site }) => {
    await visit(page, site, '/roadmap?open=alpha-upgrade', 'roadmap-ready');
    const chart = page.getByTestId('roadmap-chart');
    const box = await chart.boundingBox();
    const y = (box?.y ?? 0) + (box?.height ?? 0) - 40; // the empty background under the rows, or a row's own background
    await page.mouse.move((box?.x ?? 0) + 700, y);
    await page.mouse.down();
    await expect(chart).toHaveClass(/gantt-dragging/);
    await page.mouse.move((box?.x ?? 0) + 500, y - 60, { steps: 8 });
    expect(await page.evaluate('String(window.getSelection() ?? "")')).toBe('');
    await page.mouse.up();
    await expect(chart).not.toHaveClass(/gantt-dragging/);
    expect(await page.evaluate(`getComputedStyle(document.querySelector('[data-testid="roadmap-label-alpha-upgrade"]').closest('[role="rowheader"]')).cursor`)).toBe('default');
    expect(await page.evaluate(`getComputedStyle(document.querySelector('[data-testid="roadmap-bar-alpha-upgrade"]')).cursor`)).toBe('pointer');
  });

  test('UC-46-AC-01 [e2e] a dependency link on Dependencies lands on the dependency row of the project page', async ({ page, site, request, bearer }) => {
    const tracker = await read<Tracker>(request, site, bearer, '/plan/dependency-tracker');
    const row = tracker.groups.flatMap((group) => group.rows)[0];
    expect(row, 'the plan fixture has a dependency').toBeTruthy();
    const rowId = `project-row-dependency-${row?.dependencyId}`;
    await visit(page, site, '/dependencies', 'deps-ready');
    const link = page.locator(`a[href="/projects/${row?.projectKey}#${rowId}"]`).first();
    await expect(link).toBeVisible();
    await link.click();
    await expect(page.getByTestId('project-ready')).toBeAttached();
    await expect(page).toHaveURL(new RegExp(`/projects/${row?.projectKey}#${rowId}$`));
    await expect(page.locator(':focus')).toHaveAttribute('id', rowId);
  });
});

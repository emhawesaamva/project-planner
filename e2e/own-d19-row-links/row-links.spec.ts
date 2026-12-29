// OWN-D19 (2026-12-15): every milestone diamond and deadline flag of the Roadmap links to the project page AND names the row
// (`/projects/<key>#project-row-<kind>-<id>`); the project page, once its tables are on screen, scrolls to that row, focuses it and flashes it
// once per navigation. The click tests read the plan fixture (Alpha Upgrade) without changing it (`site`); the background-refresh test changes
// data and so builds its own project on a worker database of its own (`rowSite`). Synthetic data only.
import { test, expect, read, write, visit, expectNoSeriousViolations } from '../support/screens.ts';
import { FIXED_TIME } from '../support/site.ts';
import type { Page } from '@playwright/test';

interface RoadmapRows { rows: ({ type: 'group' } | { type: 'project'; project: { key: string; milestones: { id: string; date: string | null }[]; deadlines: { id: string }[] } })[] }

async function alphaMarks(request: Parameters<typeof read>[0], site: Parameters<typeof read>[1], bearer: string) {
  const data = await read<RoadmapRows>(request, site, bearer, '/plan/roadmap');
  const alpha = data.rows.flatMap((row) => (row.type === 'project' ? [row.project] : [])).find((p) => p.key === 'alpha-upgrade');
  expect(alpha, 'the plan fixture has Alpha Upgrade').toBeTruthy();
  const milestone = alpha?.milestones.find((m) => m.date !== null);
  const deadline = alpha?.deadlines[0];
  expect(milestone && deadline, 'Alpha has a dated milestone and a deadline').toBeTruthy();
  return { milestoneId: (milestone as { id: string }).id, deadlineId: (deadline as { id: string }).id };
}

/** Resolves after every 0 ms timer set before now has run (the shell moves focus to the heading from one). */
const afterTimers = (page: Page): Promise<void> => page.evaluate(() => new Promise<void>((resolve) => { setTimeout(resolve, 0); }));

test.describe('Roadmap marks open the row (OWN-D19)', () => {
  test('OWN-D19 [e2e] a milestone diamond and a deadline flag open the project page on that row: focus on the row, the flash class, and the heading does not take focus back', async ({ page, site, request, bearer }) => {
    const { milestoneId, deadlineId } = await alphaMarks(request, site, bearer);
    const cases: [string, string, string][] = [
      ['milestone diamond', `roadmap-milestone-${milestoneId}`, `project-row-milestone-${milestoneId}`],
      ['deadline flag', `roadmap-deadline-${deadlineId}`, `project-row-deadline-${deadlineId}`],
    ];
    for (const [what, mark, rowId] of cases) {
      await visit(page, site, '/roadmap?open=alpha-upgrade', 'roadmap-ready');
      const link = page.getByTestId(mark);
      await expect(link, what).toHaveAttribute('href', `/projects/alpha-upgrade#${rowId}`);
      await expect(link, `${what} keeps its name and says where it goes`).toHaveAttribute('aria-label', /, opens its row on the project page$/);
      await link.click();
      await expect(page).toHaveURL(new RegExp(`/projects/alpha-upgrade#${rowId}$`));
      await expect(page.getByTestId('project-ready')).toBeAttached();
      await expect(page.locator(':focus'), what).toHaveAttribute('id', rowId);
      await expect(page.locator(`[id="${rowId}"]`)).toHaveClass(/row-flash/);
      await afterTimers(page); // the shell's heading focus (a 0 ms timer) must not come back
      await expect(page.locator(':focus'), `${what}: focus stays on the row`).toHaveAttribute('id', rowId);
      expect(await page.evaluate(`(() => { const r = document.getElementById('${rowId}').getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight; })()`), 'the row is scrolled into view').toBe(true);
    }
    await expectNoSeriousViolations(page, 'Alpha after a jump from the Roadmap');
  });

  test('OWN-D125 [e2e] Enter on a diamond or a flag opens its menu instead of the page; Open is first and lands on the same row, with the focus and the flash; Back returns to the chart', async ({ page, site, request, bearer }) => {
    const { milestoneId, deadlineId } = await alphaMarks(request, site, bearer);
    for (const [mark, rowId] of [[`roadmap-milestone-${milestoneId}`, `project-row-milestone-${milestoneId}`], [`roadmap-deadline-${deadlineId}`, `project-row-deadline-${deadlineId}`]] as const) {
      await visit(page, site, '/roadmap?open=alpha-upgrade', 'roadmap-ready');
      await page.getByTestId(mark).focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('menuitem', { name: 'Open' })).toBeFocused();
      await expect(page).toHaveURL(/\/roadmap\?open=alpha-upgrade$/);
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(new RegExp(`/projects/alpha-upgrade#${rowId}$`));
      await expect(page.locator(':focus')).toHaveAttribute('id', rowId);
      await expect(page.locator(`[id="${rowId}"]`)).toHaveClass(/row-flash/);
      await page.goBack();
      await expect(page.getByTestId('roadmap-ready')).toBeAttached();
      await expect(page.getByRole('menu')).toHaveCount(0);
    }
  });

  test('OWN-D19 [e2e] a direct visit to the row address does the same; a second link to the same project (a hash change on the page) jumps again; a row that is not there falls back to the section; an unrelated hash does nothing', async ({ page, site, request, bearer }) => {
    const { milestoneId, deadlineId } = await alphaMarks(request, site, bearer);
    const row = `project-row-milestone-${milestoneId}`;
    await visit(page, site, `/projects/alpha-upgrade#${row}`, 'project-ready');
    await expect(page.locator(':focus')).toHaveAttribute('id', row);
    await expect(page.locator(`[id="${row}"]`)).toHaveClass(/row-flash/);

    // a hash change while on the page (a second link to the same project)
    const other = `project-row-deadline-${deadlineId}`;
    await page.evaluate(`(() => { window.history.pushState({ usr: null, key: 'second-link', idx: 1 }, '', '#${other}'); window.dispatchEvent(new PopStateEvent('popstate')); })()`);
    await expect(page.locator(':focus')).toHaveAttribute('id', other);
    await expect(page.locator(`[id="${other}"]`)).toHaveClass(/row-flash/);

    // each of these is a fresh page load in the signed-in session (a hash-only visit would keep the scroll position of the page before)
    const fresh = async (hash: string) => {
      const next = await page.context().newPage();
      await next.clock.setFixedTime(FIXED_TIME);
      await next.goto(`${site.api.baseUrl}/projects/alpha-upgrade${hash}`);
      await expect(next.getByTestId('project-ready')).toBeAttached();
      await afterTimers(next);
      return next;
    };

    // an id the page does not have: the section heading
    const missing = await fresh('#project-row-milestone-nothing-here');
    await expect(missing.locator(':focus')).toHaveAttribute('id', 'project-section-milestones');
    await expect(missing.locator('.row-flash')).toHaveCount(0);
    await missing.close();

    // an unrelated hash: no jump, no flash, focus is not on a row (it stays on the heading or the body)
    for (const hash of ['#bogus', '#milestones', '#']) {
      const next = await fresh(hash);
      await expect(next.locator('.row-flash')).toHaveCount(0);
      expect(await next.evaluate('window.scrollY'), hash).toBe(0);
      expect(await next.evaluate("document.activeElement?.id ?? ''"), hash).not.toMatch(/^project-(row|section)-/);
      await next.close();
    }
  });

  test('OWN-D19 [e2e] a background refresh does not scroll to the row or flash it again', async ({ page, request, rowSite, bearer }) => {
    const project = await write(request, rowSite, bearer, 'post', '/projects', { key: 'rowlink-one', title: 'Rowlink One', lifecycle: 'active', rank: 1, startDate: '2027-02-01', sizeDays: 10 });
    const milestone = await write(request, rowSite, bearer, 'post', `/projects/${project.key}/milestones`, { name: 'Synthetic gate', date: '2027-03-01' });
    const task = await write<{ id: string; version: number }>(request, rowSite, bearer, 'post', `/projects/${project.key}/tasks`, { name: 'Before the refresh' });
    const row = `project-row-milestone-${milestone.id}`;

    await page.clock.install({ time: FIXED_TIME });
    await visit(page, rowSite, `/projects/${project.key}#${row}`, 'project-ready');
    await expect(page.locator(':focus')).toHaveAttribute('id', row);
    await expect(page.locator(`[id="${row}"]`)).toHaveClass(/row-flash/);
    await page.clock.runFor(2_500); // the flash goes after 2 s
    await expect(page.locator(`[id="${row}"]`)).not.toHaveClass(/row-flash/);

    // move away from the row, then let the change feed find a change and the page re-fetch in the background
    await page.evaluate("window.scrollTo(0, 0); document.getElementById('project-section-tasks')?.focus({ preventScroll: true });");
    expect(await page.evaluate('window.scrollY')).toBe(0);
    await write(request, rowSite, bearer, 'patch', `/tasks/${task.id}`, { name: 'After the refresh' }, task.version);
    await page.clock.runFor(30_000);
    await expect(page.getByTestId(`project-task-${task.id}-name`)).toHaveText('After the refresh');
    await expect(page.getByTestId('project-ready')).toBeAttached();
    await page.clock.runFor(1_000);
    expect(await page.evaluate('window.scrollY'), 'no re-scroll').toBe(0);
    await expect(page.locator(`[id="${row}"]`)).not.toHaveClass(/row-flash/);
    expect(await page.evaluate("document.activeElement?.id ?? ''"), 'focus not moved back to the row').toBe('project-section-tasks');
  });
});

// OWN-D25 (2026-12-16): waits. A wait is a pause in a work project: its allocated people do no work on its days, the End date skips them, and the Workload page pauses.
// The plan comes from fixtures/synthetic/waits (built through the API on a worker database of its own, `waitSite`, so no other spec's counts move).
// Today of the site is Friday 2026-12-04. The project page is read-only (like its tasks), so a wait is added through the API and the page shows its effect.
import { test, expect, read, write, visit, expectNoSeriousViolations } from '../support/screens.ts';
import { WAITS_EXPECTED, WAITS_PLAN } from '../../fixtures/synthetic/waits/waits.ts';

/** `2026-12-18` as the page shows it (OWN-D28). */
const mdy = (iso: string): string => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}/${iso.slice(2, 4)}`;

test.describe.configure({ mode: 'serial' });

interface Sizing { schedule: { finish: string; driver: string; waitDays: number; lastWaitEnd: string | null; effortFinish: string }; waits: { name: string; firstDay: string; endDate: string; days: number }[] }

type Gcs = { getComputedStyle(node: unknown): { backgroundImage: string; borderTopStyle: string; borderTopWidth: string; opacity: string } };

test.describe('Waits (OWN-D25)', () => {
  let personId = '';
  test('OWN-D25 [e2e] a wait added through the API moves the End date on the project page: the header, the panel, the Waits section and the Scope and End date drawer say so', async ({ page, request, waitSite, bearer }) => {
    const person = await write(request, waitSite, bearer, 'post', '/people', WAITS_PLAN.person);
    personId = person.id;
    for (const plan of WAITS_PLAN.projects) {
      await write(request, waitSite, bearer, 'post', '/projects', { key: plan.key, title: plan.title, startDate: plan.startDate, sizeDays: plan.sizeDays, lifecycle: plan.lifecycle });
      await write(request, waitSite, bearer, 'post', `/projects/${plan.key}/assignments`, { personId: person.id, allocationPercent: plan.allocationPercent });
    }
    // before: no wait, so the End date is the effort finish
    await visit(page, waitSite, '/projects/wait-demo', 'project-ready');
    await expect(page.getByTestId('project-header-end')).toContainText(mdy(WAITS_EXPECTED['wait-demo'].withoutWait));
    await expect(page.getByTestId('project-section-waits')).toBeVisible();
    await expect(page.getByTestId('project-section-waits')).toContainText('No waits');

    // the wait is added (a token write states its reason): the End date moves out by the 5 working days
    const [demo, last] = WAITS_PLAN.projects;
    if (!demo || !last) throw new Error('fixture');
    for (const wait of demo.waits) await write(request, waitSite, bearer, 'post', `/projects/${demo.key}/waits`, wait);
    await write(request, waitSite, bearer, 'post', `/projects/wait-last/waits`, last.waits[0] ?? {});
    const sizing = await read<Sizing>(request, waitSite, bearer, '/plan/sizing/wait-demo');
    expect(sizing.schedule).toMatchObject({ finish: WAITS_EXPECTED['wait-demo'].finish, driver: 'effort', waitDays: 5, lastWaitEnd: '2026-12-18' });

    await visit(page, waitSite, '/projects/wait-demo', 'project-ready');
    await expect(page.getByTestId('project-header-end')).toContainText(mdy(WAITS_EXPECTED['wait-demo'].finish));
    await expect(page.getByTestId('project-triangle')).toContainText('End date includes 5 working days of waiting');
    await expect(page.getByTestId('project-triangle')).toContainText('15 working days, 5 of them waiting'); // OWN-D32: 12/7 to 12/28 without the holiday 12/25 (OWN-D99), one wait week
    await expect(page.getByTestId('project-schedule-notes')).not.toContainText('is held by the wait'); // OWN-D31: the effort, not the wait, sets this End date
    const section = page.getByTestId('project-section-waits');
    await expect(section.getByTestId('project-waits-summary')).toContainText('1 wait, 5 working days in all');
    const row = section.locator('[data-testid^="project-wait-wat_"][data-testid$="-name"]');
    await expect(row).toHaveText('Vendor approval');
    await expect(section.locator('[data-testid$="-start"]')).toHaveText('12/14/26');
    await expect(section.locator('[data-testid$="-end"]')).toHaveText('12/18/26');
    await expect(section.locator('[data-testid$="-days"]')).toHaveText('5');

    await page.getByTestId('project-size-open').click();
    const drawer = page.getByTestId('drawer-size');
    await expect(drawer.getByTestId('project-size-end-wait-days')).toContainText('End date includes 5 working days of waiting');
    await expect(drawer.getByTestId('project-size-end-last-wait')).toContainText('12/18/26');
    await expect(drawer.getByTestId('project-size-end-duration')).toContainText('15 working days, 5 of them waiting'); // OWN-D32
    await expect(drawer.getByTestId('project-size-waits')).toContainText('Vendor approval');
    await expectNoSeriousViolations(page, 'the Scope and End date drawer with a wait');

    // a wait after the work holds the End date: driver wait
    await visit(page, waitSite, '/projects/wait-last', 'project-ready');
    await expect(page.getByTestId('project-header-end')).toContainText(mdy(WAITS_EXPECTED['wait-last'].finish));
    await expect(page.getByTestId('project-triangle')).toContainText('Held to end of wait, Fri 12/18/26'); // OWN-D41: the shorter "How it is worked out" text ("held to the end of the last wait" before)
    await expect(page.getByTestId('project-triangle')).toContainText('10 working days, 5 of them waiting'); // OWN-D32
    // OWN-D31: the schedule note names the wait and both dates, written M/D/YY
    await expect(page.getByTestId('project-schedule-note-finish-held_by_wait')).toHaveText('Wait Last: the End date 12/18/26 is held by the wait "Sign-off"; the work would end on 12/11/26.');

    // 1440, 900 and 390 px: the section is readable and the page does not scroll sideways; axe is clean
    for (const width of [1440, 900, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(section).toBeVisible();
      expect(await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), `${width} px: no sideways scroll`).toBe(true);
      await expectNoSeriousViolations(page, `the project page with waits at ${width} px`);
    }
  });

  test('OWN-D25 [e2e] the Roadmap shades the span of a wait on the bar, with its accessible name, a tooltip and a Legend entry, and the bar is not the hatched No schedule bar', async ({ page, request, waitSite, bearer }) => {
    await visit(page, waitSite, '/roadmap', 'roadmap-ready');
    const span = page.locator('[data-testid^="roadmap-wait-wat_"]').first();
    await expect(page.locator('[data-testid^="roadmap-wait-wat_"]')).toHaveCount(2);
    const name = 'Wait: Vendor approval, 12/14/26 to 12/18/26, 5 working days';
    await expect(page.getByRole('img', { name })).toBeVisible();
    await expect(page.getByRole('img', { name })).toHaveAttribute('title', name);
    await expect(page.getByRole('img', { name: 'Wait: Sign-off, 12/14/26 to 12/18/26, 5 working days' })).toBeVisible();
    // the shading sits on its project's bar, is wider than nothing and differs from the hatch of an unscheduled bar (a pattern, not colour alone).
    // OWN-D36: the wait is a section of the bar shaded by diagonal lines (135deg, the opposite slant of the 45deg "no schedule" hatch) in the bar's colour, with the bar's own 1px solid edge
    const bar = page.getByTestId('roadmap-bar-wait-demo');
    await expect(bar).not.toHaveClass(/gantt-hatch/);
    const wait = page.getByRole('img', { name });
    const barBox = await bar.boundingBox();
    const waitBox = await wait.boundingBox();
    if (!barBox || !waitBox) throw new Error('no box');
    expect(waitBox.width).toBeGreaterThan(0);
    expect(waitBox.x).toBeGreaterThanOrEqual(barBox.x - 1);
    expect(waitBox.x + waitBox.width).toBeLessThanOrEqual(barBox.x + barBox.width + 1);
    expect(await wait.evaluate((node) => (globalThis as unknown as Gcs).getComputedStyle(node).backgroundImage)).toContain('repeating-linear-gradient(135deg');
    expect(await wait.evaluate((node) => (globalThis as unknown as Gcs).getComputedStyle(node).borderTopStyle)).toBe('solid');
    expect(await wait.evaluate((node) => (globalThis as unknown as Gcs).getComputedStyle(node).borderTopWidth)).toBe('1px');
    expect(await wait.evaluate((node) => (globalThis as unknown as Gcs).getComputedStyle(node).opacity)).toBe('1');
    await span.focus();
    await expect(span).toBeFocused();
    // the Roadmap data carries the same waits
    const roadmap = await read<{ rows: { type: string; project?: { key: string; waits: { name: string; firstDay: string; endDate: string }[] } }[] }>(request, waitSite, bearer, '/plan/roadmap');
    expect(roadmap.rows.find((r) => r.project?.key === 'wait-demo')?.project?.waits).toEqual([expect.objectContaining({ name: 'Vendor approval', firstDay: '2026-12-14', endDate: '2026-12-18' })]);

    // the Legend names it
    await page.getByTestId('roadmap-button-legend').click();
    await expect(page.getByTestId('roadmap-legend-marks')).toContainText('▧ no work planned (a wait, or after the work is done)'); // OWN-D39
    await page.keyboard.press('Escape');
    for (const width of [1440, 900, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(wait).toBeVisible();
      await expectNoSeriousViolations(page, `the Roadmap with wait spans at ${width} px`);
    }
  });

  test('OWN-D25 [e2e] the Workload page shows the pause: the person cell for December says "paused 5 days" and the months stay assigned', async ({ page, waitSite }) => {
    await visit(page, waitSite, '/workload', 'load-ready');
    const cell = page.getByTestId(`load-cell-${personId}-2026-12`);
    await expect(cell).toBeVisible();
    await cell.click();
    const popover = page.getByTestId('load-popover');
    await expect(popover).toBeVisible();
    await expect(popover.getByTestId('load-popover-item-wait-demo')).toContainText('paused 5 days');
    await expect(popover.getByTestId('load-popover-item-wait-last')).toContainText('paused 5 days');
    await expectNoSeriousViolations(page, 'the Workload cell detail with paused days');
    for (const width of [1440, 900, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(page.getByTestId('load-heatmap')).toBeVisible();
    }
  });
});


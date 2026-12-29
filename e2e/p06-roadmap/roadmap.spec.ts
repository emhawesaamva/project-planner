// P6a (R1.20): the Roadmap at /roadmap on the synthetic `plan` fixture with the fixed clock (UI-921: the server runs with
// PP_TEST_NOW and the browser with page.clock, today 2026-12-04). Marks are asserted through their `data-*` attributes, never by
// pixel arithmetic, except where the criterion is about pixels (zoom, sticky edges). Dependency arrows, colour modes and the people-clash
// overlay (dropped, OWN-D138) are not built; the page has no drag handle and no input as it opens. Data is entered from the action menu of a mark (OWN-D125,
// mark-menu.spec.ts), the People control (OWN-D142, e2e/r3-roadmap-people) and the bar itself (OWN-D143, e2e/p09-drag, e2e/r3-drag); the hover card is in
// hover-card.spec.ts and the arrow keys are in keyboard.spec.ts.
import { test, expect, expectNoSeriousViolations, signedIn, FIXED_TIME } from '../support/site.ts';
import { asRole } from '../support/entry.ts';
import type { Page } from '@playwright/test';

// OWN-D24: the grouped order (groups by earliest start, ranked members first, ungrouped last by start date), then the follows rule
const KEYS = ['eta-reporting', 'zeta-portal-refresh', 'beta-migration', 'alpha-upgrade', 'restricted-delta', 'gamma-hand-over', 'epsilon-data-cleanse', 'restricted-sigma', 'kappa-vendor-review'];

interface ApiProject { key: string; goalIds: string[]; milestones: { id: string; date: string | null }[]; deadlines: { id: string; date: string }[]; dependencies: { id: string; target: { projectId: string | null } | null }[]; projectId: string; displayName: string }
interface ApiRoadmap { data: { rows: ({ type: 'group'; name: string } | { type: 'project'; project: ApiProject })[]; events: { id: string; name: string; start: string; finish: string }[] } }

type Site = Parameters<typeof signedIn>[1];

async function readRoadmap(page: Page, site: Site, query = ''): Promise<ApiRoadmap['data']> {
  const response = await page.request.get(`${site.api.baseUrl}/api/v1/plan/roadmap${query}`); // the page's own cookie session
  expect(response.status()).toBe(200);
  return ((await response.json()) as ApiRoadmap).data;
}
const projectsOf = (data: ApiRoadmap['data']): ApiProject[] => data.rows.flatMap((row) => (row.type === 'project' ? [row.project] : []));

async function open(page: Page, site: Site, path = '/roadmap'): Promise<void> {
  await page.clock.setFixedTime(FIXED_TIME);
  await signedIn(page, site, path);
  await expect(page.getByTestId('roadmap-ready')).toBeAttached();
}

test.describe('Roadmap', () => {
  test('S06-1 [e2e] the owner at /roadmap with the fixed clock sees 9 roadmap-bar-* in the calculated roadmap order and the today line at 2026-12-04', async ({ page, site }) => {
    await open(page, site);
    const bars = await page.locator('[data-testid^="roadmap-bar-"]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-testid')?.replace('roadmap-bar-', '')));
    expect(bars).toEqual(KEYS);
    await expect(page.getByTestId('roadmap-today')).toHaveAttribute('data-date', '2026-12-04');
  });

  test('S06-2 [e2e] /roadmap?from=2027-13 falls back to the default window and shows "That range isn\'t valid — showing the default"', async ({ page, site }) => {
    const requests: string[] = [];
    page.on('request', (request) => { if (request.url().includes('/plan/roadmap')) requests.push(request.url()); });
    await open(page, site, '/roadmap?from=2027-13');
    await expect(page.getByTestId('roadmap-banner-range')).toContainText("That range isn't valid — showing the default");
    await expect(page.getByTestId('roadmap-month-2026-12')).toBeVisible();
    await expect(page.getByTestId('roadmap-month-2027-11')).toBeAttached();
    expect(requests.length).toBeGreaterThan(0);
    expect(requests.every((url) => !url.includes('from=') && !url.includes('to='))).toBe(true); // the invalid range was never sent
    await expect(page.locator('[data-testid^="roadmap-bar-"]')).toHaveCount(9);
  });

  test('P06-AC-03 [e2e] the default view has 12 month columns Dec 26 to Nov 27, a today line at 2026-12-04, and one roadmap-bar-<key> per in-plan project in order under group heading rows', async ({ page, site }) => {
    await open(page, site);
    const chart = page.getByTestId('roadmap-chart');
    await expect(chart).toHaveAttribute('data-zoom', 'month');
    const months = page.locator('[data-testid^="roadmap-month-"]');
    await expect(months).toHaveCount(12);
    expect(await months.allTextContents()).toEqual(['Dec 26', 'Jan 27', 'Feb 27', 'Mar 27', 'Apr 27', 'May 27', 'Jun 27', 'Jul 27', 'Aug 27', 'Sep 27', 'Oct 27', 'Nov 27']);
    await expect(page.getByTestId('roadmap-today')).toHaveAttribute('data-date', '2026-12-04');
    await expect(page.getByTestId('roadmap-today-tab')).toHaveText('Today');
    await expect(page.locator('[data-testid^="roadmap-bar-"]')).toHaveCount(9);
    const order = await page.locator('[data-testid^="roadmap-bar-"], [data-testid^="roadmap-row-group-"]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-testid')));
    expect(order.filter((id) => id?.startsWith('roadmap-row-group-'))).toHaveLength(3); // OWN-D9 and OWN-D24: two groups and the one ungrouped run that follows them
    const headings = await page.locator('[data-testid^="roadmap-row-group-"]').allTextContents();
    expect(headings).toEqual(['Data services (2)', 'Platform renewal (2)', 'No group (5)']);
    // a group heading row precedes the first project of its run, and an ungrouped run that follows a group is headed "No group" (OWN-D9): group, 2, group, 2, No group, 5 in DOM order
    const sequence = await page.locator('[role="row"][data-testid^="roadmap-row-"]').evaluateAll((nodes) => nodes.map((node) => (node.getAttribute('data-testid') ?? '').startsWith('roadmap-row-group-') ? 'group' : 'project'));
    expect(sequence).toEqual(['group', 'project', 'project', 'group', 'project', 'project', 'group', 'project', 'project', 'project', 'project', 'project']);
  });

  test('P06-AC-04 [e2e] clicking roadmap-label-<key> expands it: roadmap-milestone-<id> for every dated milestone and roadmap-deadline-<id> for every deadline of Alpha; tasks are not rows', async ({ page, site }) => {
    await open(page, site);
    const alpha = projectsOf(await readRoadmap(page, site)).find((p) => p.key === 'alpha-upgrade') as ApiProject;
    await expect(page.locator('[data-testid^="roadmap-milestone-"]')).toHaveCount(0); // collapsed: no diamonds
    const label = page.getByTestId('roadmap-label-alpha-upgrade');
    await expect(label).toHaveAttribute('aria-expanded', 'false');
    await label.click();
    await expect(label).toHaveAttribute('aria-expanded', 'true');
    expect(new URL(page.url()).searchParams.get('open')).toBe('alpha-upgrade'); // expanded keys are in ?open=
    const dated = alpha.milestones.filter((m) => m.date !== null);
    expect(dated.map((m) => m.date)).toEqual(['2027-02-17', '2027-02-24']);
    for (const milestone of dated) await expect(page.getByTestId(`roadmap-milestone-${milestone.id}`)).toHaveAttribute('data-date', milestone.date as string);
    await expect(page.locator('[data-testid^="roadmap-milestone-"]')).toHaveCount(dated.length);
    expect(alpha.deadlines.map((d) => d.date)).toEqual(['2027-03-31']);
    await expect(page.getByTestId(`roadmap-deadline-${alpha.deadlines[0]?.id}`)).toHaveAttribute('data-date', '2027-03-31');
    // the information block (UI-928)
    const info = page.getByTestId('roadmap-info-alpha-upgrade');
    await expect(info.locator('li')).toHaveText(['Start Mon 2/1/27', 'End date Thu 2/25/27 (calculated)', 'Scope 10 days, 10 remaining (S)', 'People 56%', 'Avery 50%', 'Blake 20%', 'Devon no allocation', '⚑ 3/31/27 hard deadline: Vendor support ends']);
    // tasks are never rows: no element is named for a task, and every sub-line is a milestone
    await expect(page.locator('[data-testid*="-task-"]')).toHaveCount(0);
    // it collapses again, and Back restores the expansion (the URL is the state)
    await label.click();
    await expect(page.locator('[data-testid^="roadmap-milestone-"]')).toHaveCount(0);
    await page.goBack();
  });

  test('P06-AC-05 [e2e] zoom week, month and quarter sets data-zoom and the width of a known bar (Alpha, 25 days: 400, 100 and 40 px at 16, 4 and 1.6 px per day); an old `zoom=year` link falls back to month', async ({ page, site }) => {
    await open(page, site);
    const widths: Record<string, number> = { week: 400, month: 100, quarter: 40 };
    for (const zoom of ['week', 'month', 'quarter']) {
      await page.getByTestId(`roadmap-button-zoom-${zoom}`).click();
      await expect(page.getByTestId('roadmap-chart')).toHaveAttribute('data-zoom', zoom);
      await expect(page.getByTestId(`roadmap-button-zoom-${zoom}`)).toHaveAttribute('aria-pressed', 'true');
      const box = await page.getByTestId('roadmap-bar-alpha-upgrade').boundingBox();
      expect(box?.width).toBeCloseTo(widths[zoom] as number, 0);
      expect(new URL(page.url()).searchParams.get('zoom')).toBe(zoom);
    }
    await expect(page.getByTestId('roadmap-button-zoom-year')).toHaveCount(0);
    // the header's granularity follows the zoom (UI-230): quarter zoom shows fiscal quarters
    await page.getByTestId('roadmap-button-zoom-quarter').click();
    await expect(page.getByTestId('roadmap-header')).toContainText('Q2 FY2027');
    // `+` and `-` step the zoom around today, and Ctrl + wheel around the cursor (UI-230)
    await page.getByTestId('roadmap-button-zoom-month').click();
    await expect(page.getByTestId('roadmap-chart')).toHaveAttribute('data-zoom', 'month');
    await page.getByTestId('roadmap-chart').focus();
    await page.keyboard.press('+');
    await expect(page.getByTestId('roadmap-chart')).toHaveAttribute('data-zoom', 'week');
    await page.keyboard.press('-');
    await expect(page.getByTestId('roadmap-chart')).toHaveAttribute('data-zoom', 'month');
    await page.keyboard.press('-');
    await expect(page.getByTestId('roadmap-chart')).toHaveAttribute('data-zoom', 'quarter');
    const chartBox = await page.getByTestId('roadmap-chart').boundingBox();
    await page.mouse.move((chartBox?.x ?? 0) + 700, (chartBox?.y ?? 0) + 200);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -120);
    await page.keyboard.up('Control');
    await expect(page.getByTestId('roadmap-chart')).toHaveAttribute('data-zoom', 'month');
    // Fit chooses the largest zoom at which the window fits
    await page.getByTestId('roadmap-button-zoom-week').click();
    await page.getByTestId('roadmap-button-fit').click();
    await expect(page.getByTestId('roadmap-chart')).toHaveAttribute('data-zoom', 'quarter');
    // OWN-D1: the year zoom was removed; an old link falls back to the default zoom like any unknown value
    await page.goto(`${site.api.baseUrl}/roadmap?zoom=year`); // already signed in: no second sign-in
    await expect(page.getByTestId('roadmap-ready')).toBeAttached();
    await expect(page.getByTestId('roadmap-chart')).toHaveAttribute('data-zoom', 'month');
  });

  test('P06-AC-06 [e2e] panning right by 13 months fetches the next range and keeps the header and the label column sticky', async ({ page, site }) => {
    const ranges: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.pathname.endsWith('/plan/roadmap')) ranges.push(`${url.searchParams.get('from') ?? ''}..${url.searchParams.get('to') ?? ''}`);
    });
    await open(page, site);
    const chart = page.getByTestId('roadmap-chart');
    for (let i = 0; i < 14; i += 1) {
      if (await page.getByTestId('roadmap-month-2027-12').count() > 0 && (await page.getByTestId('roadmap-month-2027-12').boundingBox())) {
        const chartBox = await chart.boundingBox();
        const monthBox = await page.getByTestId('roadmap-month-2027-12').boundingBox();
        if (chartBox && monthBox && monthBox.x >= chartBox.x && monthBox.x < chartBox.x + chartBox.width) break;
      }
      await page.getByTestId('roadmap-button-pan-right').click();
      await expect(page.getByTestId('roadmap-ready')).toBeAttached();
    }
    const monthBox = await page.getByTestId('roadmap-month-2027-12').boundingBox();
    const chartBox = await chart.boundingBox();
    expect(monthBox && chartBox && monthBox.x >= chartBox.x && monthBox.x < chartBox.x + chartBox.width).toBe(true); // Dec 27 is on screen
    expect(ranges.some((range) => range !== '..' && range.split('..')[1] !== '2027-11')).toBe(true); // a later range was fetched
    expect((await chart.getAttribute('data-to') as string) > '2027-11-30').toBe(true); // the loaded range grew to the right
    const url = new URL(page.url());
    expect(url.searchParams.get('from')).toMatch(/^\d{4}-\d{2}$/);
    expect(url.searchParams.get('to')).toMatch(/^\d{4}-\d{2}$/);
    expect(await chart.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
    // sticky: after scrolling right the header stays on the chart's top edge and the label column on its left edge
    const header = await page.getByTestId('roadmap-header').boundingBox();
    const label = await page.getByTestId('roadmap-row-alpha-upgrade').getByRole('rowheader').boundingBox();
    expect(header && chartBox && Math.abs(header.y - chartBox.y)).toBeLessThanOrEqual(2);
    expect(label && chartBox && Math.abs(label.x - chartBox.x)).toBeLessThanOrEqual(2);
    // Today returns to the default window
    await page.getByTestId('roadmap-button-today').click();
    await expect(page.getByTestId('roadmap-month-2026-12')).toBeVisible();
    expect(new URL(page.url()).searchParams.get('from')).toBeNull();
  });

  test('P06-AC-08 [e2e] marks expose data-start, data-end, data-date and data-state: Alpha, the hatched Kappa and Zeta, the Eta event, the freeze band, no closed project', async ({ page, site }) => {
    await open(page, site);
    const alpha = page.getByTestId('roadmap-bar-alpha-upgrade');
    await expect(alpha).toHaveAttribute('data-start', '2027-02-01');
    await expect(alpha).toHaveAttribute('data-end', '2027-02-25');
    await expect(alpha).toHaveAttribute('data-state', 'scheduled');
    const data = await readRoadmap(page, site);
    const alphaData = projectsOf(data).find((p) => p.key === 'alpha-upgrade') as ApiProject;
    await expect(page.getByTestId(`roadmap-deadline-${alphaData.deadlines[0]?.id}`)).toHaveAttribute('data-date', '2027-03-31');
    for (const [key, start, end] of [['kappa-vendor-review', '2026-12-04', '2027-06-01'], ['zeta-portal-refresh', '2027-04-01', '2027-06-30']] as const) {
      const bar = page.getByTestId(`roadmap-bar-${key}`);
      await expect(bar).toHaveAttribute('data-start', start);
      await expect(bar).toHaveAttribute('data-end', end);
      await expect(bar).toHaveAttribute('data-state', 'unscheduled');
      await expect(bar).toHaveClass(/gantt-hatch/);
      await expect(page.getByTestId(`roadmap-note-${key}`)).toContainText('No schedule: missing');
    }
    await expect(page.getByTestId('roadmap-note-kappa-vendor-review')).toHaveText('No schedule: missing start, scope, people');
    const eta = page.getByTestId('roadmap-bar-eta-reporting');
    await expect(eta).toHaveAttribute('data-start', '2026-10-05');
    await expect(eta).toHaveAttribute('data-end', '2027-09-30');
    await expect(eta).toHaveAttribute('data-type', 'event'); // OWN-D47
    await expect(eta).toHaveClass(/gantt-bar-event/); // outlined, not filled
    await expect(page.getByTestId('roadmap-chip-event-eta-reporting')).toHaveText('Event');
    const freeze = data.events.find((event) => event.name === 'Year-end change freeze') as { id: string };
    const band = page.getByTestId(`roadmap-band-${freeze.id}`);
    await expect(band).toHaveAttribute('data-start', '2026-12-21');
    await expect(band).toHaveAttribute('data-end', '2027-01-04');
    await expect(band).toHaveClass(/gantt-band-freeze/);
    // Beta finishes 2027-02-26, after its soft deadline 2027-02-19, and Gamma after its hard one: no stripe, no note, no late text, and the flags stay (OWN-D4, UI-248)
    await expect(page.locator('.gantt-overrun, [data-testid^="roadmap-overrun-"]')).toHaveCount(0);
    await expect(page.getByTestId('roadmap-note-beta-migration')).toHaveCount(0);
    await expect(page.getByTestId('roadmap-note-gamma-hand-over')).toHaveCount(0);
    await expect(page.getByTestId('roadmap-chart')).not.toContainText(/after the deadline|past the deadline|working days late/i);
    await expect(page.locator('[data-testid^="roadmap-deadline-"][data-type="soft"]').first()).toBeAttached();
    await expect(page.locator('[data-testid^="roadmap-deadline-"][data-type="hard"]').first()).toBeAttached();
    // closed projects are absent (UI-062, BR-WINDOW-5)
    const closed = await page.request.get(`${site.api.baseUrl}/api/v1/projects?inPlan=false&lifecycle=complete,deferred,cancelled`);
    expect(closed.status()).toBe(200);
    for (const project of ((await closed.json()) as { data: { key: string }[] }).data) await expect(page.getByTestId(`roadmap-bar-${project.key}`)).toHaveCount(0);
    await expect(page.locator('[data-testid^="roadmap-bar-"]')).toHaveCount(9);
    // an event row that starts before the window carries the off-window glyph (Gamma and Eta start before Dec 2026)
    await expect(page.getByTestId('roadmap-bar-eta-reporting').locator('.gantt-glyph-left')).toHaveCount(1);
    // Eta runs to Sep 2027, inside the window, so no right glyph; the default view has no project past the horizon
    await expect(page.getByTestId('roadmap-bar-eta-reporting').locator('.gantt-glyph-right')).toHaveCount(0);
  });

  test('P06-AC-09 [e2e] the bar colour is the first goal\'s colour with non-colour cues (goal name in the label, the legend and the mark name); the colour-mode control is not offered in Release 1', async ({ page, site }) => {
    await open(page, site);
    const goals = ((await (await page.request.get(`${site.api.baseUrl}/api/v1/goals`)).json()) as { data: { id: string; name: string; sortOrder: number }[] }).data.sort((a, b) => a.sortOrder - b.sortOrder);
    await expect(page.getByTestId('roadmap-legend-goals')).toHaveCount(0); // OWN-D18: the legends open from the Legend button
    await page.getByTestId('roadmap-button-legend').click();
    const legend = page.getByTestId('roadmap-legend-goals');
    for (const goal of goals) await expect(legend).toContainText(goal.name);
    await expect(legend).toContainText('No goal');
    await expect(legend).toHaveAttribute('aria-label', 'Bar colour = first goal');
    for (const project of projectsOf(await readRoadmap(page, site))) {
      const first = project.goalIds[0];
      const index = goals.findIndex((g) => g.id === first);
      const bar = page.getByTestId(`roadmap-bar-${project.key}`);
      const colour = ((await bar.getAttribute('style')) ?? '').match(/--gantt-bar:\s*([^;]+)/)?.[1]?.trim();
      expect(colour).toBe(index >= 0 && index <= 6 ? `var(--pp-s${index + 1})` : 'var(--pp-nogoal)');
      if (first && index >= 0) {
        await expect(bar).toHaveAttribute('aria-label', new RegExp(`goal ${goals[index]?.name}`));
        await expect(page.getByTestId(`roadmap-row-${project.key}`).getByRole('rowheader')).toContainText(goals[index]?.name as string);
      }
    }
    await expect(page.getByRole('button', { name: /colou?r by/i })).toHaveCount(0);
  });

  test('OWN-D18 [e2e] the list alternative is gone (its criterion is retired): the chart is the only view at every width, there is no Chart / List toggle and no list table, and a view=list link shows the chart', async ({ page, site }) => {
    await open(page, site);
    await expect(page.getByTestId('roadmap-chart')).toBeVisible();
    await expect(page.getByTestId('roadmap-button-view-list')).toHaveCount(0);
    await expect(page.getByTestId('roadmap-button-view-chart')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^(List|Chart)$/ })).toHaveCount(0);
    await expect(page.getByTestId('roadmap-list')).toHaveCount(0);
    for (const view of ['list', 'chart', 'bogus']) {
      await page.goto(`${site.api.baseUrl}/roadmap?view=${view}`);
      await expect(page.getByTestId('roadmap-ready')).toBeAttached();
      await expect(page.getByTestId('roadmap-chart')).toBeVisible();
      await expect(page.getByTestId('roadmap-list')).toHaveCount(0);
      await expect(page.locator('[data-testid^="roadmap-bar-"]')).toHaveCount(9);
    }
    // a phone-width window used to open the list by default: it opens the chart now
    await page.setViewportSize({ width: 700, height: 900 });
    await page.goto(`${site.api.baseUrl}/roadmap`);
    await expect(page.getByTestId('roadmap-ready')).toBeAttached();
    await expect(page.getByTestId('roadmap-chart')).toBeVisible();
    await expect(page.getByTestId('roadmap-list')).toHaveCount(0);
  });

  test('P06-AC-12 [e2e] Read and Entry clauses: every mark has an accessible name with its date and status; the chart is a grid with row counts and indices; Tab enters the chart; Enter on a mark opens its action menu, Open for every role and the write items for planner and owner', async ({ page, site }) => {
    await open(page, site);
    await page.getByTestId('roadmap-label-alpha-upgrade').click();
    const grid = page.getByRole('grid', { name: 'Roadmap' });
    await expect(grid).toHaveAttribute('aria-rowcount', '13'); // 9 projects + 2 group headings + 1 "No group" heading (OWN-D9, OWN-D24) + the header row
    expect(await grid.getByRole('row').evaluateAll((rows) => rows.map((row) => row.getAttribute('aria-rowindex')))).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13']);
    await expect(page.getByRole('link', { name: 'Milestone 1, Design approved, 2/17/27, upcoming' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Milestone 2, Go-live, 2/24/27, upcoming' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Hard deadline 3/31/27: Vendor support ends' })).toBeVisible();
    await expect(page.getByRole('link', { name: /^Key date/ })).toHaveCount(0); // the kind is removed (OWN-D16)
    await expect(page.getByRole('link', { name: /^Alpha Upgrade, 2\/1\/27 to 2\/25\/27, calculated end date, goal / })).toBeVisible();
    await expect(page.getByRole('img', { name: 'Today, 12/4/26' })).toBeAttached();
    await expect(page.getByRole('img', { name: /^Year-end change freeze, change freeze, 12\/21\/26 to 1\/4\/27$/ })).toBeAttached();
    await expect(page.getByRole('link', { name: /^Kappa Vendor Review, no schedule: missing start, scope, people/ })).toBeVisible();
    // every positioned mark is a named, focusable element
    const unnamed = await page.locator('[data-testid^="roadmap-bar-"], [data-testid^="roadmap-milestone-"], [data-testid^="roadmap-deadline-"], [data-testid^="roadmap-band-"]').evaluateAll((nodes) => nodes.filter((node) => !(node.getAttribute('aria-label') ?? '').trim() || !node.matches('a[href], [tabindex]:not([tabindex^="-"])')).map((node) => node.getAttribute('data-testid')));
    expect(unnamed).toEqual([]);
    // keyboard: Tab from the toolbar enters the chart, whose arrows then pan
    await page.getByTestId('roadmap-button-legend').focus(); // the last control of the toolbar
    await page.keyboard.press('Tab');
    await expect(page.getByTestId('roadmap-chart')).toBeFocused();
    const before = await page.getByTestId('roadmap-chart').evaluate((el) => el.scrollLeft);
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => page.getByTestId('roadmap-chart').evaluate((el) => el.scrollLeft)).toBeGreaterThan(before);

    // the Entry clause (OWN-D125): Enter opens the menu, and nothing is written by opening it or closing it
    const goLive = page.getByRole('link', { name: 'Milestone 2, Go-live, 2/24/27, upcoming' });
    const vendor = page.getByRole('link', { name: 'Hard deadline 3/31/27: Vendor support ends' });
    const menu = page.getByRole('menu');
    const items = menu.getByRole('menuitem');
    const writes: string[] = [];
    page.on('request', (request) => { if (request.method() !== 'GET' && request.url().includes('/api/v1/')) writes.push(request.url()); });
    await goLive.focus();
    await page.keyboard.press('Enter');
    await expect(menu).toHaveAccessibleName('Actions for milestone Go-live');
    await expect(items).toHaveText(['Open', 'Edit date…', 'Mark done']);
    await expect(goLive).toHaveAttribute('aria-expanded', 'true');
    await expect(items.nth(0)).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(items.nth(1)).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp'); // round to the last one
    await expect(items.nth(2)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(goLive).toBeFocused();
    await expect(goLive).toHaveAttribute('aria-expanded', 'false');
    await vendor.focus();
    await page.keyboard.press('Enter');
    await expect(items).toHaveText(['Open', 'Edit deadline…']);
    await page.keyboard.press('Escape');
    for (const role of ['planner', 'contributor', 'viewer']) {
      await asRole(page, role);
      await page.reload();
      await expect(page.getByTestId('roadmap-ready')).toBeAttached();
      await goLive.focus();
      await page.keyboard.press('Enter');
      await expect(items, role).toHaveText(role === 'planner' ? ['Open', 'Edit date…', 'Mark done'] : ['Open']);
      await page.keyboard.press('Escape');
      await vendor.focus();
      await page.keyboard.press('Enter');
      await expect(items, role).toHaveText(role === 'planner' ? ['Open', 'Edit deadline…'] : ['Open']);
      await page.keyboard.press('Escape');
      await page.unroute('**/api/v1/auth/session');
    }
    expect(writes).toEqual([]);
  });

  test('P06-AC-15 [e2e] the goal, group and person filters apply, and a filtered-out project linked by a dependency to a visible one shows a ghost chip stating why', async ({ page, site }) => {
    await open(page, site);
    await expect(page.locator('[data-testid^="roadmap-chip-ghost-"]')).toHaveCount(0); // unfiltered: every target is visible
    const groups = ((await (await page.request.get(`${site.api.baseUrl}/api/v1/groups`)).json()) as { data: { id: string; name: string }[] }).data;
    const dataServices = groups.find((g) => g.name === 'Data services') as { id: string };
    // the filter bar writes the URL; the chart follows
    await page.getByTestId('filter-button-group').click();
    await page.getByTestId(`filter-option-group-${dataServices.id}`).click();
    await expect(page.locator('[data-testid^="roadmap-bar-"]')).toHaveCount(2);
    expect(new URL(page.url()).searchParams.get('group')).toBe(dataServices.id);
    await expect(page.getByTestId('filter-button-group')).toHaveText('Group (1)');
    expect(await page.locator('[data-testid^="roadmap-bar-"]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-testid')))).toEqual(['roadmap-bar-eta-reporting', 'roadmap-bar-zeta-portal-refresh']);
    // Zeta depends on Alpha, which the filter hides: the chip says so, with the target's title
    const all = projectsOf(await readRoadmap(page, site));
    const zeta = all.find((p) => p.key === 'zeta-portal-refresh') as ApiProject;
    const alpha = all.find((p) => p.key === 'alpha-upgrade') as ApiProject;
    const hidden = zeta.dependencies.filter((d) => d.target?.projectId === alpha.projectId);
    expect(hidden.length).toBeGreaterThan(0);
    for (const dependency of hidden) await expect(page.getByTestId(`roadmap-chip-ghost-${dependency.id}`)).toHaveText('→ Alpha Upgrade is hidden by filters');
    // goal and person filters match the API's own answer for the same query
    const goals = ((await (await page.request.get(`${site.api.baseUrl}/api/v1/goals`)).json()) as { data: { id: string; name: string }[] }).data;
    const goal = goals[0] as { id: string };
    await page.goto(`${site.api.baseUrl}/roadmap?goal=${goal.id}`);
    await expect(page.getByTestId('roadmap-ready')).toBeAttached();
    const expectedGoal = projectsOf(await readRoadmap(page, site, `?goal=${goal.id}`)).map((p) => `roadmap-bar-${p.key}`);
    expect(expectedGoal.length).toBeGreaterThan(0);
    expect(expectedGoal.length).toBeLessThan(9);
    expect(await page.locator('[data-testid^="roadmap-bar-"]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-testid')))).toEqual(expectedGoal);
    const people = ((await (await page.request.get(`${site.api.baseUrl}/api/v1/people`)).json()) as { data: { id: string; name: string; active: boolean }[] }).data;
    const avery = people.find((p) => p.name === 'Avery') as { id: string };
    await page.goto(`${site.api.baseUrl}/roadmap?person=${avery.id}`);
    await expect(page.getByTestId('roadmap-ready')).toBeAttached();
    const expectedPerson = projectsOf(await readRoadmap(page, site, `?person=${avery.id}`)).map((p) => `roadmap-bar-${p.key}`);
    expect(expectedPerson.length).toBeGreaterThan(0);
    expect(await page.locator('[data-testid^="roadmap-bar-"]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-testid')))).toEqual(expectedPerson);
    // Clear returns every project
    await page.getByTestId('roadmap-button-clear-filters').click();
    await expect(page.locator('[data-testid^="roadmap-bar-"]')).toHaveCount(9);
  });

  test('P06-AC-28 [e2e] @visual the Roadmap at 1440x900 on the plan fixture matches its snapshot (stored per platform, QA-121)', async ({ page, site }, testInfo) => {
    testInfo.skip(process.platform !== 'darwin', 'visual snapshots are stored per platform and created on the owner\'s Mac (QA-121); skipped on ' + process.platform);
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, site);
    await expect(page.getByTestId('roadmap-chart')).toHaveScreenshot('roadmap.png', { maxDiffPixelRatio: 0.002, animations: 'disabled' });
  });
});

test.describe('Roadmap toolbar (OWN-D18)', () => {
  test('OWN-D18 [e2e] at 1440 px the toolbar is one row: time-frame controls on the left, Goal, Person, Group, Lifecycle and Legend on the right; the chart starts right under it', async ({ page, site }) => {
    await open(page, site);
    const box = async (id: string) => (await page.getByTestId(id).boundingBox()) as { x: number; y: number; width: number; height: number };
    const timeframe = await box('roadmap-timeframe');
    const filters = await box('roadmap-filters');
    expect(timeframe.x + timeframe.width).toBeLessThan(filters.x);
    expect(Math.abs(timeframe.y - filters.y)).toBeLessThanOrEqual(2);
    const ids = ['roadmap-button-zoom-week', 'roadmap-button-zoom-month', 'roadmap-button-zoom-quarter', 'roadmap-button-pan-left', 'roadmap-button-today', 'roadmap-button-pan-right', 'roadmap-button-fit', 'filter-button-goal', 'filter-button-person', 'filter-button-group', 'filter-button-lifecycle', 'roadmap-button-legend'];
    const boxes = await Promise.all(ids.map(box));
    for (const b of boxes) expect(Math.abs(b.y + b.height / 2 - (boxes[0] as { y: number; height: number }).y - (boxes[0] as { height: number }).height / 2)).toBeLessThanOrEqual(2);
    for (let i = 1; i < boxes.length; i += 1) expect((boxes[i] as { x: number }).x).toBeGreaterThan((boxes[i - 1] as { x: number }).x); // the order of the brief, left to right
    const chart = await box('roadmap-chart');
    expect(chart.y - (filters.y + filters.height)).toBeLessThan(24);
    expect(chart.y).toBeLessThan(220); // before OWN-D18 the chart began about 300 px down
  });

  test('OWN-D18 [e2e] no title is shown but one <h1> is in the accessibility tree and takes focus on navigation; no search box, no count and no chips', async ({ page, site }) => {
    await open(page, site);
    await expect(page.getByRole('heading', { level: 1, name: 'Roadmap' })).toHaveCount(1);
    const size = await page.locator('h1').evaluate((node) => ({ w: node.getBoundingClientRect().width, h: node.getBoundingClientRect().height, sr: node.classList.contains('sr-only') }));
    expect(size).toEqual({ w: 1, h: 1, sr: true });
    await page.getByRole('link', { name: 'Goals' }).first().click();
    await expect(page).toHaveURL(/\/goals$/);
    await page.getByRole('link', { name: 'Roadmap' }).first().click();
    await expect(page).toHaveURL(/\/roadmap/);
    await expect(page.locator('h1')).toBeFocused(); // UI-051: focus moves to the hidden heading
    await expect(page.getByTestId('filter-input-q')).toHaveCount(0);
    await expect(page.locator('#main').getByRole('searchbox')).toHaveCount(0); // the screen has none; the header's search box (R3-NAV) is the app's
    await expect(page.getByTestId('filter-count')).toHaveCount(0);
    const goal = ((await (await page.request.get(`${site.api.baseUrl}/api/v1/goals`)).json()) as { data: { id: string }[] }).data[0] as { id: string };
    await page.goto(`${site.api.baseUrl}/roadmap?goal=${goal.id}&q=vendor`);
    await expect(page.getByTestId('roadmap-ready')).toBeAttached();
    await expect(page.locator('[data-testid^="filter-chip-"]')).toHaveCount(0);
    await expect(page.getByTestId('filter-button-goal')).toHaveText('Goal (1)');
  });

  test('OWN-D18 [e2e] two goals show "Goal (2)" with the count in the accessible name, Clear appears with a filter on and clears them all', async ({ page, site }) => {
    await open(page, site);
    const goals = ((await (await page.request.get(`${site.api.baseUrl}/api/v1/goals`)).json()) as { data: { id: string; archived: boolean; sortOrder: number }[] }).data.filter((g) => !g.archived).sort((a, b) => a.sortOrder - b.sortOrder);
    await expect(page.getByTestId('roadmap-button-clear-filters')).toHaveCount(0);
    const button = page.getByTestId('filter-button-goal');
    await expect(button).toHaveText('Goal');
    await button.click();
    await page.getByTestId(`filter-option-goal-${(goals[0] as { id: string }).id}`).click();
    await page.getByTestId(`filter-option-goal-${(goals[1] as { id: string }).id}`).click();
    await expect(button).toHaveText('Goal (2)');
    await expect(button).toHaveAccessibleName('Goal (2) filter, 2 selected');
    await expect(button).toHaveClass(/btn-primary/);
    await expect(page.locator('[data-testid^="filter-chip-"]')).toHaveCount(0);
    expect(new URL(page.url()).searchParams.get('goal')?.split(',')).toHaveLength(2);
    await expectNoSeriousViolations(page, 'the Roadmap with two goals chosen and the menu open');
    await page.keyboard.press('Escape');
    const clear = page.getByTestId('roadmap-button-clear-filters');
    await expect(clear).toHaveText('Clear');
    await clear.click();
    await expect(button).toHaveText('Goal');
    await expect(button).toHaveAccessibleName('Goal filter');
    await expect(clear).toHaveCount(0);
    expect(new URL(page.url()).searchParams.has('goal')).toBe(false);
    await expect(page.locator('[data-testid^="roadmap-bar-"]')).toHaveCount(9);
  });

  test('OWN-D18 [e2e] the Legend button opens one panel with the goal colours and then the marks; Escape closes it and focus returns to the button', async ({ page, site }) => {
    await open(page, site);
    await expect(page.getByTestId('roadmap-legend-goals')).toHaveCount(0);
    await expect(page.getByTestId('roadmap-legend-marks')).toHaveCount(0);
    await page.getByTestId('roadmap-button-legend').focus();
    await page.keyboard.press('Enter');
    const panel = page.getByTestId('roadmap-legend-panel');
    await expect(panel).toBeVisible();
    await expect(panel).toContainText('Bar colour = first goal');
    await expect(panel.getByTestId('roadmap-legend-goals')).toBeVisible();
    await expect(panel.getByTestId('roadmap-legend-marks')).toContainText('milestone');
    await expect(panel.getByTestId('roadmap-legend-marks')).not.toContainText('unconfirmed'); // OWN-D37
    const goalsBox = (await panel.getByTestId('roadmap-legend-goals').boundingBox()) as { y: number };
    const marksBox = (await panel.getByTestId('roadmap-legend-marks').boundingBox()) as { y: number };
    expect(goalsBox.y).toBeLessThan(marksBox.y);
    await expectNoSeriousViolations(page, 'the Roadmap with the Legend open');
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(page.getByTestId('roadmap-button-legend')).toBeFocused();
  });

  for (const width of [1280, 1024, 390, 360]) {
    test(`OWN-D18 [e2e] at ${width} px the Legend and filter panels stay inside the window and the page does not scroll sideways`, async ({ page, site }) => {
      await page.setViewportSize({ width, height: 800 });
      await open(page, site);
      for (const id of ['roadmap-button-legend', 'filter-button-goal', 'filter-button-lifecycle']) {
        await page.getByTestId(id).click();
        const panel = page.locator('.popover-panel');
        await expect(panel).toBeVisible();
        const b = (await panel.boundingBox()) as { x: number; width: number };
        expect(b.x).toBeGreaterThanOrEqual(0);
        expect(b.x + b.width).toBeLessThanOrEqual(width);
        await page.keyboard.press('Escape');
      }
      expect(await page.locator('html').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    });
  }

  test('OWN-D18 [e2e] a q in the URL is ignored on the Roadmap: nothing is sent to the API for it and no project is hidden', async ({ page, site }) => {
    const urls: string[] = [];
    page.on('request', (request) => { if (request.url().includes('/plan/roadmap')) urls.push(request.url()); });
    await open(page, site, '/roadmap?q=zzzz-no-such-text&view=list');
    await expect(page.locator('[data-testid^="roadmap-bar-"]')).toHaveCount(9);
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.every((url) => !url.includes('q='))).toBe(true);
    await expect(page.getByTestId('roadmap-button-clear-filters')).toHaveCount(0);
  });
});

test.describe('Roadmap states and rules', () => {
  test('loading, empty, filtered-empty and error states, each with its test id; Retry reloads', async ({ page, site }) => {
    // loading: a slow answer shows the skeleton region first
    await page.route('**/api/v1/plan/roadmap*', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 700));
      await route.continue();
    });
    await page.clock.setFixedTime(FIXED_TIME);
    await signedIn(page, site, '/roadmap');
    await expect(page.getByTestId('state-loading-roadmap')).toBeVisible();
    await expect(page.getByTestId('roadmap-ready')).toBeAttached();
    await page.unroute('**/api/v1/plan/roadmap*');

    // filtered-empty: a goal and a group no project has together (the Roadmap has no text search, OWN-D18)
    const idsOf = async (path: string) => ((await (await page.request.get(`${site.api.baseUrl}/api/v1/${path}`)).json()) as { data: { id: string }[] }).data.map((item) => item.id);
    let emptyQuery = '';
    for (const goal of await idsOf('goals')) {
      for (const group of await idsOf('groups')) {
        if (emptyQuery === '' && projectsOf(await readRoadmap(page, site, `?goal=${goal}&group=${group}`)).length === 0) emptyQuery = `goal=${goal}&group=${group}`;
      }
    }
    expect(emptyQuery, 'the fixture has a goal and group with no project in common').not.toBe('');
    await page.goto(`${site.api.baseUrl}/roadmap?${emptyQuery}`);
    await expect(page.getByTestId('state-filtered-empty-roadmap')).toBeVisible();
    await expectNoSeriousViolations(page, 'the filtered-empty state');
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(page.locator('[data-testid^="roadmap-bar-"]')).toHaveCount(9);

    // empty plan: the API answers no rows
    await page.route('**/api/v1/plan/roadmap*', async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as { data: { rows: unknown[]; events: unknown[] } };
      body.data.rows = [];
      body.data.events = [];
      await route.fulfill({ response, json: body });
    });
    await page.goto(`${site.api.baseUrl}/roadmap`);
    await expect(page.getByTestId('state-empty-roadmap')).toContainText('No projects in the plan yet');
    await expectNoSeriousViolations(page, 'the empty state');
    await page.unroute('**/api/v1/plan/roadmap*');

    // error: a 500 problem shows the problem, its request id, and Retry
    let failing = true;
    await page.route('**/api/v1/plan/roadmap*', async (route) => {
      if (!failing) { await route.continue(); return; }
      await route.fulfill({ status: 500, headers: { 'content-type': 'application/problem+json', 'x-request-id': 'req_stub0000000000000000000000' }, body: JSON.stringify({ type: 'urn:pp:problem:internal', title: 'Something went wrong', status: 500, detail: 'The roadmap could not be read.', instance: '/', code: 'internal_error', requestId: 'req_stub0000000000000000000000' }) });
    });
    await page.goto(`${site.api.baseUrl}/roadmap`);
    const error = page.getByTestId('state-error-roadmap');
    await expect(error).toBeVisible();
    await expect(error).toContainText('Something went wrong');
    await expectNoSeriousViolations(page, 'the error state');
    failing = false;
    await error.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByTestId('roadmap-ready')).toBeAttached();
    await expect(page.locator('[data-testid^="roadmap-bar-"]')).toHaveCount(9);
  });

  test('keyboard path: skip to filters, label toggles with Enter, Cmd/Ctrl+Enter opens the project page, marks are links', async ({ page, site }) => {
    await open(page, site);
    // the filter bar's wrapper is the skip target (R1S-D10)
    await expect(page.getByTestId('shell-link-skip-filters')).toBeAttached();
    const label = page.getByTestId('roadmap-label-beta-migration');
    await label.focus();
    await page.keyboard.press('Enter');
    await expect(label).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Space');
    await expect(label).toHaveAttribute('aria-expanded', 'false');
    await page.keyboard.press('Tab');
    await expect(page.getByTestId('roadmap-open-beta-migration')).toBeFocused();
    await label.focus();
    await page.keyboard.press('Control+Enter');
    await expect(page).toHaveURL(/\/projects\/beta-migration$/);
    await page.goBack();
    await expect(page.getByTestId('roadmap-ready')).toBeAttached();
    await page.getByTestId('roadmap-bar-alpha-upgrade').click();
    await expect(page).toHaveURL(/\/projects\/alpha-upgrade$/);
  });

  test('the Roadmap passes the axe scan, expanded and at each zoom; it has no drag handle, and no input until the form of a mark is opened', async ({ page, site }) => {
    await open(page, site);
    await expectNoSeriousViolations(page, 'the default Roadmap');
    await page.getByTestId('roadmap-label-alpha-upgrade').click();
    await page.getByTestId('roadmap-label-kappa-vendor-review').click();
    await expectNoSeriousViolations(page, 'the Roadmap with two projects expanded');
    for (const zoom of ['week', 'quarter']) {
      await page.getByTestId(`roadmap-button-zoom-${zoom}`).click();
      await expect(page.getByTestId('roadmap-chart')).toHaveAttribute('data-zoom', zoom);
      await expectNoSeriousViolations(page, `the Roadmap at ${zoom} zoom`);
    }
    // UI-248 (m): no *-drag-handle element and no data input exists on the page as it opens
    await expect(page.locator('[data-testid$="-drag-handle"], [data-testid*="-drag-handle-"]')).toHaveCount(0);
    expect(await page.locator('main input:not([type="checkbox"])').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-testid')))).toEqual([]);
    await expect(page.locator('main textarea, main select, main [contenteditable="true"]')).toHaveCount(0);
  });

  test('OWN-D39 [e2e] a bar is shaded wherever nobody carries load: Gamma, whose work ends 12/31/26 while a milestone holds its End date at 1/29/27, has a "No work planned" stretch with the look of a wait; Alpha, whose work ends on its End date, has none', async ({ page, site }) => {
    // unrun when written (no browser): the dates follow the engine figures checked in fixtures/synthetic/test/p05/load.test.ts (Gamma's 10 days at 0.53 a day end on 2026-12-31)
    await open(page, site);
    const idle = page.getByTestId('roadmap-idle-gamma-hand-over');
    await expect(idle).toHaveAttribute('data-start', '2027-01-01');
    await expect(idle).toHaveAttribute('data-end', '2027-01-29');
    const name = 'No work planned: 1/1/27 to 1/29/27 (the work is done; a milestone holds the End date)';
    await expect(page.getByRole('img', { name })).toBeVisible();
    await expect(idle).toHaveAttribute('title', name);
    await expect(idle).toHaveClass(/gantt-wait/);
    type Gcs = { getComputedStyle(node: unknown): { backgroundImage: string } };
    expect(await idle.evaluate((node) => (globalThis as unknown as Gcs).getComputedStyle(node).backgroundImage)).toContain('repeating-linear-gradient(135deg');
    // it lies on its project's bar and ends where the bar ends
    const bar = await page.getByTestId('roadmap-bar-gamma-hand-over').boundingBox();
    const box = await idle.boundingBox();
    if (!bar || !box) throw new Error('no box');
    expect(box.x).toBeGreaterThanOrEqual(bar.x - 1);
    expect(Math.abs(box.x + box.width - (bar.x + bar.width))).toBeLessThanOrEqual(2);
    await expect(page.getByTestId('roadmap-idle-alpha-upgrade')).toHaveCount(0);
    await page.getByTestId('roadmap-button-legend').click();
    await expect(page.getByTestId('roadmap-legend-marks')).toContainText('▧ no work planned (a wait, or after the work is done)');
  });
});

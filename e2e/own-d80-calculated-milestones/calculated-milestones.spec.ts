// OWN-D80 (C4-1, C4-2): a milestone with no entered date reads at its planned date, a forecast counted as the End date is (OWN-D95); a date pins
// it, "Back to calculated" lets it go; marking it done dates it there; the Roadmap draws a proper mark or nothing. The plan is built through
// the API; the page does every write under test. Today of the site is Friday 2026-12-04; the main project started Monday 2026-11-23.
import type { Page } from '@playwright/test';
import { entryTest, expect, read, write, visit, writesOf, expectNoSeriousViolations } from '../support/entry.ts';
import { startApi } from '../support/api-process.ts';
import { alsoOwnOrigins } from '../support/site.ts';

const test = entryTest('calc');
test.describe.configure({ mode: 'serial' });

const KEY = 'calc-main';
const LATE = 'calc-late';
const NONE = 'calc-none';
interface Row { id: string; version: number; name: string; number: number | null; date: string | null; status: string }
interface Finish { schedule: { finish: string | null } }
const cell = (page: Page, number: number, what = 'date') => page.getByTestId(`project-milestone-${number}-${what}`);
const rowNames = (page: Page) => page.locator('[data-testid="project-milestones-table"] tbody .name-cell-text').allInnerTexts();
const visibleText = (page: Page, number: number) => cell(page, number, 'calculated').evaluate((el) => [...(el as unknown as { childNodes: Iterable<{ nodeType: number; textContent: string | null }> }).childNodes].filter((n) => n.nodeType !== 1).map((n) => n.textContent).join(''));

test.describe('Calculated milestones (OWN-D80)', () => {
  test('OWN-D80 [e2e] project page: an undated milestone reads "Calculated ‹date›" at its number and says so to a screen reader; Pin offers it its planned date, and offers nothing to a milestone that is pinned already', async ({ page, request, entrySite, bearer }) => {
    const post = <T,>(path: string, body: Record<string, unknown>, version?: number) => write<T>(request, entrySite, bearer, 'post', path, body, version);
    const person = await post<{ id: string }>('/people', { name: 'Cal Culated', kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }] });
    await post('/projects', { key: KEY, title: 'Calc Main', startDate: '2026-11-23', lifecycle: 'active' });
    await post(`/projects/${KEY}/assignments`, { personId: person.id, allocationPercent: 100 });
    const kickoff = await post<Row>(`/projects/${KEY}/milestones`, { name: 'Kickoff', date: '2026-11-25', status: 'done' });
    const build = await post<Row>(`/projects/${KEY}/milestones`, { name: 'Build' });
    await post<Row>(`/projects/${KEY}/milestones`, { name: 'Accept' }); // no task leads to it
    const live = await post<Row>(`/projects/${KEY}/milestones`, { name: 'Go-live', date: '2027-01-29' });
    await post(`/projects/${KEY}/tasks`, { name: 'Prepare', milestoneId: kickoff.id, effortDays: 3, status: 'done' });
    await post(`/projects/${KEY}/tasks`, { name: 'Make it', milestoneId: build.id, effortDays: 5 });
    await post(`/projects/${KEY}/tasks`, { name: 'Ship it', milestoneId: live.id, effortDays: 4 });
    // the Roadmap's other two: one whose tasks finished on an earlier day (so its calculated date has passed), one with no people (so no planned date)
    await post('/projects', { key: LATE, title: 'Calc Late', startDate: '2026-11-23', lifecycle: 'active' });
    await post(`/projects/${LATE}/assignments`, { personId: person.id, allocationPercent: 100 });
    const slow = await post<Row>(`/projects/${LATE}/milestones`, { name: 'Slow one' });
    await post(`/projects/${LATE}/tasks`, { name: 'Slow work', milestoneId: slow.id, effortDays: 8, status: 'done', actualFinish: '2026-12-02' });
    await post('/projects', { key: NONE, title: 'Calc None', startDate: '2026-12-07', lifecycle: 'active' });
    const nowhere = await post<Row>(`/projects/${NONE}/milestones`, { name: 'Nowhere yet' });
    await post(`/projects/${NONE}/tasks`, { name: 'Some work', milestoneId: nowhere.id, effortDays: 2 });

    // Numbers are the order they were added in (OWN-D85): 1 Kickoff, 2 Build, 3 Accept, 4 Go-live. Planned, the work left from today, Fri 12/4, at one day a day:
    // Build 5 days = Thu 12/10; Accept has no task: as Build; Go-live 9 days = Wed 12/16, the day the work ends.
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await expect(cell(page, 2, 'calculated')).toBeVisible();
    expect(await visibleText(page, 2)).toBe('Thu 12/10/26');
    expect(await visibleText(page, 3)).toBe('Thu 12/10/26');
    await expect(cell(page, 2, 'calculated')).toHaveText('Thu 12/10/26, calculated from the tasks'); // what is read out
    expect(await rowNames(page)).toEqual(['Kickoff', 'Build', 'Accept', 'Go-live']);
    await expect(cell(page, 2, 'fixed')).toHaveCount(0);
    await expect(cell(page, 4, 'move')).toHaveCount(0); // pinned already (1/29/27), though its planned date is 12/16/26 (owner 2026-12-29)
    await expect(page.getByRole('button', { name: 'Unpin: milestone Go-live' })).toBeVisible();
    await expect(cell(page, 2, 'move')).toHaveAccessibleDescription('Pin to 12/10/26'); // pins it where it is
    await expect(cell(page, 2, 'move')).toHaveAccessibleName('Pin to 12/10/26: milestone Build, its planned date');
    await expect(page.getByTestId('project-milestones-move-all')).toHaveAccessibleDescription('Pin 1 milestone to its planned date');
    await expect(cell(page, 1, 'move')).toHaveCount(0); // done
    await expect(cell(page, 3, 'move')).toHaveCount(0); // no task of its own
    await expect(page.getByTestId('project-section-milestones')).not.toContainText('A task end date is');
    const dated = page.getByTestId('project-dated-items-table');
    await expect(dated).toContainText('Calculated 12/10/26');
  });

  test('OWN-D80 [e2e] "Back to calculated": the question says the date it will read and the End date it lets go; one write; the Edit dialog does the same; no such button on a done milestone, a calculated one or a deadline', async ({ page, request, entrySite, bearer }) => {
    await write(request, entrySite, bearer, 'post', `/projects/${KEY}/milestones`, { kind: 'deadline', name: 'Contract ends', date: '2027-03-31', deadlineType: 'hard' });
    const rows = await read<Row[]>(request, entrySite, bearer, `/projects/${KEY}/milestones`);
    const live = rows.find((m) => m.name === 'Go-live') as Row;
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await expect(page.getByRole('button', { name: /^Unpin/ })).toHaveCount(1);
    const unpin = page.getByRole('button', { name: 'Unpin: milestone Go-live' });
    const sent = writesOf(page);
    await unpin.click();
    const dialog = page.getByRole('dialog', { name: 'Unpin' });
    await expect(dialog).toContainText('Clear the date 1/29/27 of Go-live?');
    // Go-live keeps its place (OWN-D85): 9 days = 12/16, the date its row offers and the day the work itself ends; nobody else moves
    await expect(page.getByTestId('project-milestoneform-unpin-confirm-preview')).toHaveText('End date 1/29/27 → 12/16/26.');
    await expectNoSeriousViolations(page, 'the Back to calculated question');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(unpin).toBeFocused();
    expect(sent).toEqual([]);
    await unpin.click();
    await dialog.getByRole('button', { name: 'Unpin' }).click();
    await expect(page.getByTestId('toast-milestone')).toContainText('Milestone "Go-live" unpinned.');
    expect(sent.map((w) => [w.method, w.path, w.ifMatch, w.body])).toEqual([['PATCH', `/milestones/${live.id}`, `"${live.version}"`, { date: null }]]);
    await expect(cell(page, 4, 'name')).toContainText('Go-live');
    await expect(cell(page, 4, 'calculated')).toContainText('Wed 12/16/26');
    expect((await read<Finish>(request, entrySite, bearer, `/plan/projects/${KEY}`)).schedule.finish).toBe('2026-12-16');

    // pinned again by its Move, then cleared from the Edit dialog, where the same line stands before the save
    await cell(page, 4, 'move').click();
    await expect(page.getByTestId('toast-milestone-move')).toContainText('pinned to 12/16/26');
    const fixed = page.getByRole('row', { name: /Go-live/ }).getByRole('button', { name: 'Edit milestone Go-live' });
    await expect(page.getByRole('button', { name: 'Unpin: milestone Go-live' })).toBeVisible();
    await fixed.click();
    await page.getByTestId('project-milestoneform-unpin').click();
    await expect(page.getByTestId('project-milestoneform-date')).toHaveValue('');
    await expect(page.getByTestId('project-milestoneform-date')).toBeFocused();
    await expect(page.getByTestId('project-milestoneform-unpin')).toHaveCount(0);
    await expect(page.getByTestId('project-milestoneform-preview')).not.toContainText('would read');
    await page.getByTestId('project-milestoneform-save').click();
    await expect(page.getByTestId('dialog-milestone-form')).toBeHidden();
    await expect(cell(page, 4, 'calculated')).toContainText('Wed 12/16/26');
  });

  test('OWN-D80 [e2e] marking an undated milestone done from the status menu dates it at its calculated date and says so; reopening keeps the date; Back to calculated then clears it', async ({ page, request, entrySite, bearer }) => {
    const id = (await read<Row[]>(request, entrySite, bearer, `/projects/${KEY}/milestones`)).find((m) => m.name === 'Build')?.id ?? '';
    const row = page.locator(`#project-row-milestone-${id}`);
    const choose = async (label: string) => { await page.getByTestId(`project-milestone-status-${id}`).click(); await page.getByRole('menuitemradio', { name: label }).or(page.getByRole('option', { name: label })).or(page.getByRole('menuitem', { name: label })).first().click(); };
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await expect(row).toContainText('Thu 12/10/26');
    await choose('Done');
    await expect(page.getByTestId('project-followups-item')).toHaveText('Build is marked done. Its date is set to 12/10/26, the calculated one.'); // R3-FLUENT: its open task is listed first
    await page.getByTestId('project-followups-save').click();
    await expect(page.getByTestId('toast-milestone-done')).toHaveText(/Milestone "Build" marked done\. Its date is set to 12\/10\/26\./);
    await expect(row).toContainText('Thu 12/10/26');
    await expect(row).not.toContainText('Calculated');
    await expect(row.getByRole('button', { name: /^Unpin/ })).toHaveCount(0);
    await choose('Upcoming');
    await expect(row.getByRole('button', { name: /^Unpin/ })).toBeVisible();
    await expect(row).toContainText('Thu 12/10/26');
    await row.getByRole('button', { name: /^Unpin/ }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Unpin' }).click();
    await expect(row).toContainText('Calculated');
    expect((await read<Row>(request, entrySite, bearer, `/milestones/${id}`)).date).toBeNull();
  });

  test('OWN-D80 [e2e] Roadmap: no "No date" text; a calculated milestone is a dotted mark on its planned date, late ones say so; one with no planned date is not in the chart; the legend names the mark', async ({ page, request, entrySite, bearer }) => {
    const ms = async (key: string) => new Map((await read<Row[]>(request, entrySite, bearer, `/projects/${key}/milestones`)).map((m) => [m.name, m.id] as const));
    const main = await ms(KEY);
    const mark = (id: string | undefined) => page.getByTestId(`roadmap-milestone-${id ?? ''}`);
    await visit(page, entrySite, `/roadmap?from=2026-11&to=2027-06&open=${KEY},${LATE},${NONE}`, 'roadmap-chart');
    await expect(mark(main.get('Build'))).toBeAttached();
    await expect(page.getByTestId('roadmap-chart')).not.toContainText('No date');
    await expect(page.locator('[data-testid^="roadmap-undated-"]')).toHaveCount(0);

    // Build: 5 days from today = 12/10; the entered Kickoff is on 11/25. Month zoom is 4 px a day.
    await expect(mark(main.get('Build'))).toHaveAttribute('data-date', '2026-12-10');
    await expect(mark(main.get('Build'))).toHaveAccessibleName('Milestone 2, Build, calculated 12/10/26, upcoming, opens its row on the project page');
    const x = async (name: string) => ((await mark(main.get(name)).boundingBox())?.x ?? NaN);
    expect((await x('Build')) - (await x('Kickoff'))).toBeCloseTo(15 * 4, 0);
    const outline = (name: string) => mark(main.get(name)).locator('.gantt-diamond').evaluate((el) => (globalThis as unknown as { getComputedStyle: (e: unknown) => { borderTopStyle: string } }).getComputedStyle(el).borderTopStyle);
    expect([await outline('Build'), await outline('Kickoff')]).toEqual(['dotted', 'solid']);
    await expect(page.getByTestId(`roadmap-milestone-label-${main.get('Build') ?? ''}`)).toHaveText('2. Build'); // owner 2026-12-22: no "(calculated)" in the label; the tooltip says it
    await expect(page.getByTestId(`roadmap-milestone-label-${main.get('Build') ?? ''}`)).toHaveAccessibleDescription('Calculated');

    const late = await ms(LATE);
    await expect(mark(late.get('Slow one'))).toHaveAttribute('data-state', 'late');
    await expect(mark(late.get('Slow one'))).toHaveAccessibleName('Milestone 1, Slow one, calculated 12/2/26, late by 2 days, opens its row on the project page');
    const none = await ms(NONE);
    await expect(mark(none.get('Nowhere yet'))).toHaveCount(0);
    await expect(page.getByTestId(`roadmap-row-${NONE}`)).not.toContainText('Nowhere yet');
    await expectNoSeriousViolations(page, 'the Roadmap with calculated milestones');

    await page.getByTestId('roadmap-button-legend').click();
    await expect(page.getByTestId('roadmap-legend-marks')).toContainText('calculated milestone');
    // the project page still lists it, with nothing claimed
    await visit(page, entrySite, `/projects/${NONE}`, 'project-ready');
    await expect(cell(page, 1)).toHaveText('No date yet');
  });

  for (const width of [1440, 900, 390]) {
    test(`OWN-D80 [e2e] the project page, the Projects card and the Roadmap have no serious axe violation at ${width} px and the page does not scroll sideways`, async ({ page, entrySite }) => {
      await page.setViewportSize({ width, height: 900 });
      await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
      await expect(cell(page, 2, 'calculated')).toBeAttached();
      expect(await page.evaluate<number>('document.documentElement.scrollWidth - document.documentElement.clientWidth')).toBeLessThanOrEqual(0);
      await expectNoSeriousViolations(page, `the project page at ${width} px`);
      await visit(page, entrySite, `/projects?view=cards&open=${KEY}`, 'projects-cards');
      const toggle = page.getByTestId(`projects-card-toggle-${KEY}`);
      if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
      await expect(page.getByTestId(`projects-peek-milestones-${KEY}`)).toContainText('Build, Calculated 12/10/26');
      await expectNoSeriousViolations(page, `the Projects card at ${width} px`);
      await visit(page, entrySite, `/roadmap?open=${KEY}`, 'roadmap-chart');
      await expectNoSeriousViolations(page, `the Roadmap at ${width} px`);
    });
  }

  // last: stopping the second server drops the database both read
  test('OWN-D95 [e2e] the same plan on a server whose today is Wednesday 2026-12-09: a calculated date moves with the End date, on the page and in its Pin; one whose tasks are finished stands still and counts the days late', async ({ page, request, entrySite, bearer }) => {
    const shown = async (site: typeof entrySite, date: string, late: string) => {
      const plan = await read<{ schedule: { finish: string }; milestones: { name: string; plannedDate: string | null; taskEnd: string | null }[] }>(request, site, bearer, `/plan/projects/${KEY}`);
      const of = (name: string) => plan.milestones.find((m) => m.name === name);
      expect(of('Build')?.taskEnd).toBe(of('Build')?.plannedDate);
      expect(of('Go-live')?.plannedDate).toBe(plan.schedule.finish); // the last one is the End date
      await visit(page, site, `/projects/${KEY}`, 'project-ready');
      await expect(cell(page, 2, 'calculated')).toBeVisible();
      expect(await visibleText(page, 2)).toBe(date);
      await expect(cell(page, 2, 'move')).toHaveAccessibleDescription(`Pin to ${date.slice(4)}`);
      await expect(cell(page, 2, 'status')).not.toContainText('Late');
      await visit(page, site, `/projects/${LATE}`, 'project-ready');
      expect(await visibleText(page, 1)).toBe('Wed 12/2/26');
      await expect(cell(page, 1, 'status')).toContainText(late);
    };
    await shown(entrySite, 'Thu 12/10/26', 'Late by 2 days');
    const second = await startApi(entrySite.api.dbName, { appPassword: entrySite.password, apiToken: bearer, now: '2026-12-09T15:00:00Z' });
    alsoOwnOrigins.add(new URL(second.baseUrl).origin);
    await page.context().clearCookies(); // the cookie of the first server is sent to every port of the host
    try {
      await shown({ ...entrySite, api: second }, 'Tue 12/15/26', 'Late by 7 days'); // 5 days from Wed 12/9
    } finally { await second.stop(); }
  });
});

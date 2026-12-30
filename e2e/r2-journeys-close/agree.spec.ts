// REL-138 (R2-JOURNEYS close-out, 2026-12-22): one plan, the same figure on every screen that shows it. The test reads each figure from each screen
// and compares the screens with each other and with the API; no figure is written into the test. It reads the plan fixture (`site`) and changes
// nothing. Synthetic data only.
//   End date:        Projects table, Projects card chip (month), project page header, Roadmap bar, Quarters card (where the project is in the window).
//   A person's month: the Workload heat cell and its breakdown; the allocation and Capacity of the project page's Assignments row; Team's "Capacity today".
//   Dependencies:    the Dependencies tiles, `plan.dependencyTracker`, `plan.summary`; per project the open rows of the project page and the Projects table.
//   Schedule notes:  the project page's Schedule notes rows, the Projects table's Notes cell, `plan.scheduleNotes`, `plan.summary`.
import type { Locator, Page } from '@playwright/test';
import { test, expect, read, visit } from '../support/screens.ts';

const mdy = (iso: string): string => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}/${iso.slice(2, 4)}`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthYear = (iso: string): string => `${MONTHS[Number(iso.slice(5, 7)) - 1] ?? ''} ${iso.slice(0, 4)}`;
const flat = async (locator: Locator): Promise<string> => (await locator.innerText()).replace(/\s+/g, ' ').trim();
/** The first `M/D/YY` written after `after` in `text` ('' when there is none). */
const dayAfter = (text: string, after: string): string => new RegExp(`${after}\\s*(\\d{1,2}/\\d{1,2}/\\d{2})`).exec(text)?.[1] ?? '';

interface Schedule { start: string | null; finish: string | null; state: string; finishSource: string | null }
interface ProjectRow { id: string; key: string; type: string; lifecycle: string; schedule: Schedule | null; counts: { dependenciesOpen: number | null }; noteCount: number | null }
interface Load { months: { ym: string; label: string }[]; rows: { personId: string; name: string; assigned: boolean[]; allocated: number[]; cell: string[]; availability: (number | null)[]; availabilityToday: number | null }[]; contributions: { rowKey: string; ym: string; projectKey: string | null; assignmentId: string | null; allocationPercent: number | null }[] }
interface Tracker { counts: Record<string, number>; groups: { state: string; rows: { projectKey: string; status: string }[] }[] }
interface Summary { dependencies: Record<string, number>; scheduleNotes: { count: number } }
interface Notes { counts: { total: number }; notes: { projectId: string | null }[] }
interface Quarters { quarters: { projects: { key: string }[] }[] }
interface Person { id: string; capacityNow?: number | null }

async function openProject(page: Page, baseUrl: string, key: string): Promise<void> {
  await page.goto(`${baseUrl}/projects/${key}`);
  await expect(page.getByTestId('project-ready')).toBeAttached();
}

test.describe('The same figure on every screen (REL-138)', () => {
  test('REL-138 [e2e] a project\'s End date reads the same in the Projects table, on its card, on the project page, on the Roadmap bar and on Quarters, and is the API\'s', async ({ page, site, request, bearer }) => {
    const rows = await read<ProjectRow[]>(request, site, bearer, '/plan/projects');
    const quarters = await read<Quarters>(request, site, bearer, '/plan/quarters');
    const inQuarters = new Set(quarters.quarters.flatMap((quarter) => quarter.projects.map((project) => project.key)));
    // three work projects with a calculated or held End date, the first of them one that Quarters shows
    const dated = rows.filter((row) => row.type === 'work' && row.schedule?.state === 'scheduled' && row.schedule.finish !== null);
    const chosen = [...dated.filter((row) => inQuarters.has(row.key)).slice(0, 2), ...dated.filter((row) => !inQuarters.has(row.key)).slice(0, 1)];
    if (chosen.length < 3) chosen.push(...dated.filter((row) => !chosen.includes(row)).slice(0, 3 - chosen.length));
    expect(chosen.length, 'the plan fixture has scheduled work projects').toBeGreaterThanOrEqual(2);
    const seen: Record<string, Record<string, string>> = Object.fromEntries(chosen.map((row) => [row.key, {}]));

    await visit(page, site, '/projects?view=table', 'projects-ready');
    for (const row of chosen) (seen[row.key] as Record<string, string>).table = dayAfter(await flat(page.getByTestId(`projects-cell-${row.key}-end`)), '');
    await visit(page, site, '/projects', 'projects-ready');
    for (const row of chosen) expect(await flat(page.getByTestId(`projects-chip-dates-${row.key}`)), `the card chip of ${row.key} names the End date's month`).toContain(`→ ${monthYear(row.schedule?.finish as string)}`);
    for (const row of chosen) {
      await openProject(page, site.api.baseUrl, row.key);
      (seen[row.key] as Record<string, string>).page = dayAfter(await flat(page.getByTestId('project-header-end')), 'End date');
    }
    await visit(page, site, `/roadmap`, 'roadmap-ready');
    for (const row of chosen) {
      const bar = page.getByTestId(`roadmap-bar-${row.key}`);
      await bar.scrollIntoViewIfNeeded();
      (seen[row.key] as Record<string, string>).roadmap = mdy((await bar.getAttribute('data-end')) ?? '');
      expect(await bar.getAttribute('aria-label'), `the bar of ${row.key} says its End date`).toContain(mdy(row.schedule?.finish as string));
    }
    await visit(page, site, '/quarters', 'quarters-ready');
    let onQuarters = 0;
    for (const row of chosen) {
      const entry = page.getByTestId(`quarters-project-${row.key}`).first();
      if ((await entry.count()) === 0) { expect(inQuarters.has(row.key), `${row.key} is in the API's quarters and not on the screen`).toBe(false); continue; }
      onQuarters += 1;
      (seen[row.key] as Record<string, string>).quarters = dayAfter(await flat(entry), ' to') || dayAfter(await flat(entry), '');
    }
    expect(onQuarters, 'at least one of the projects is on Quarters').toBeGreaterThan(0);

    for (const row of chosen) {
      const want = mdy(row.schedule?.finish as string);
      const figures = seen[row.key] as Record<string, string>;
      expect(Object.keys(figures).length, `screens read for ${row.key}`).toBeGreaterThanOrEqual(3);
      expect(figures, `End date of ${row.key} on each screen`).toEqual(Object.fromEntries(Object.keys(figures).map((screen) => [screen, want])));
    }
  });

  test('REL-138 [e2e] a person\'s month: the Workload heat cell and its breakdown agree with the API, the breakdown\'s project line with the Assignments row of that project page, and the capacity under the name with Team', async ({ page, site, request, bearer }) => {
    const load = await read<Load>(request, site, bearer, '/plan/load');
    const people = await read<Person[]>(request, site, bearer, '/people');
    // a person with work in a month, and one contribution of that month whose project page the test opens
    const row = load.rows.find((candidate) => candidate.assigned.some(Boolean) && load.contributions.some((c) => c.rowKey === candidate.personId && c.projectKey !== null && c.allocationPercent !== null));
    expect(row, 'the plan fixture has an allocated person').toBeTruthy();
    if (!row) return;
    const contribution = load.contributions.find((c) => c.rowKey === row.personId && c.projectKey !== null && c.allocationPercent !== null) as Load['contributions'][number];
    const index = load.months.findIndex((month) => month.ym === contribution.ym);
    const ym = contribution.ym;

    await visit(page, site, '/workload', 'load-ready');
    const cell = page.getByTestId(`load-cell-${row.personId}-${ym}`);
    const cellShown = await flat(cell);
    expect(cellShown, 'the heat cell is the API figure, rounded').toBe(`${Math.round(row.allocated[index] as number)}%`);
    await cell.click();
    const allocated = await flat(page.getByTestId('load-popover-allocated'));
    expect(allocated).toBe(`${cellShown} of their available working days`);
    expect(Math.round(Number.parseFloat(allocated)), 'the breakdown and the cell say the same share').toBe(Number.parseInt(cellShown, 10));
    const line = await flat(page.getByTestId(`load-popover-item-${contribution.projectKey}`).first());
    const lineAllocation = /(\d+(?:\.\d+)?)% allocated/.exec(line)?.[1] ?? '';
    const monthCapacity = /^(\d+(?:\.\d+)?)% capacity/.exec(await flat(page.getByTestId('load-popover-availability')))?.[1] ?? '';
    const underName = await flat(page.getByTestId(`load-availability-${row.personId}`));
    await page.getByTestId('load-popover-close').click();

    // the project page of that contribution: the same allocation, and the same capacity when the month is this month
    await openProject(page, site.api.baseUrl, contribution.projectKey as string);
    const allocationCell = await flat(page.getByTestId(`project-assignment-${contribution.assignmentId}-allocation`));
    expect(allocationCell.replace(/[^0-9.%]/g, ''), 'Allocation % on the project page and in the Workload breakdown').toBe(`${lineAllocation}%`);
    expect(Number(lineAllocation)).toBe(contribution.allocationPercent);
    const capacityCell = await flat(page.getByTestId(`project-assignment-${contribution.assignmentId}-availability`));

    // Team: "Capacity today" is the figure under the name on Workload
    await visit(page, site, '/team', 'team-table');
    const teamCapacity = await flat(page.getByTestId(`team-person-${row.personId}-capacity`));
    const today = people.find((person) => person.id === row.personId)?.capacityNow ?? row.availabilityToday;
    expect(Number.parseFloat(underName), `Workload says "${underName}", Team says "${teamCapacity}"`).toBe(Number.parseFloat(teamCapacity));
    expect(Number.parseFloat(teamCapacity)).toBe(today);
    // the project page's Capacity is the person's capacity on the project's reference day (`plan.sizing`); a person whose capacity never changes in the window has one figure everywhere
    const sizing = await read<{ assignments: { assignmentId: string; availability: number }[] }>(request, site, bearer, `/plan/sizing/${contribution.projectKey}`);
    expect(Number.parseFloat(capacityCell), `the project page says "${capacityCell}"`).toBe(sizing.assignments.find((a) => a.assignmentId === contribution.assignmentId)?.availability);
    expect(Number(monthCapacity), 'the Capacity line of the breakdown is the month\'s capacity').toBe(row.availability[index]);
    if (row.availability.every((percent) => percent === row.availabilityToday)) {
      expect({ people: Number.parseFloat(underName), month: Number(monthCapacity), project: Number.parseFloat(capacityCell), team: Number.parseFloat(teamCapacity) }, 'one capacity on every screen').toEqual({ people: today, month: today, project: today, team: today });
    }
  });

  test('REL-138 [e2e] dependency counts and schedule-note counts: the Dependencies tiles are the tracker\'s and the summary\'s counts; per project the open dependencies and the schedule notes of the project page are the Projects table\'s and the API\'s', async ({ page, site, request, bearer }) => {
    const tracker = await read<Tracker>(request, site, bearer, '/plan/dependency-tracker');
    const summary = await read<Summary>(request, site, bearer, '/plan/summary');
    const notes = await read<Notes>(request, site, bearer, '/plan/schedule-notes');
    const rows = await read<ProjectRow[]>(request, site, bearer, '/plan/projects');

    await visit(page, site, '/dependencies', 'deps-ready');
    const tiles: Record<string, number> = {};
    for (const tile of ['open', 'overdue', 'soon', 'nodate', 'noOwner', 'done']) tiles[tile] = Number(await flat(page.getByTestId(`deps-kpi-value-${tile}`)));
    expect(tiles, 'the tiles and plan.dependencyTracker').toEqual(Object.fromEntries(Object.keys(tiles).map((tile) => [tile, tracker.counts[tile]])));
    expect(tiles, 'the tiles and plan.summary').toEqual(Object.fromEntries(Object.keys(tiles).map((tile) => [tile, summary.dependencies[tile]])));
    // the lines on screen under each state heading are the tracker's groups of that state
    for (const state of ['overdue', 'soon']) {
      const groups = tracker.groups.filter((group) => group.state === state).length;
      if (groups > 0) await expect(page.getByTestId(`deps-section-count-${state}`)).toHaveText(String(groups));
    }

    expect(notes.counts.total, 'plan.scheduleNotes and plan.summary').toBe(summary.scheduleNotes.count);
    // two projects: the one with the most open dependencies and the one with the most schedule notes
    const inPlan = rows.filter((row) => row.counts.dependenciesOpen !== null && row.noteCount !== null);
    const byDeps = [...inPlan].sort((a, b) => (b.counts.dependenciesOpen ?? 0) - (a.counts.dependenciesOpen ?? 0))[0] as ProjectRow;
    const byNotes = [...inPlan].sort((a, b) => (b.noteCount ?? 0) - (a.noteCount ?? 0))[0] as ProjectRow;
    expect(byDeps.counts.dependenciesOpen, 'the plan fixture has open dependencies').toBeGreaterThan(0);
    expect(byNotes.noteCount, 'the plan fixture has schedule notes').toBeGreaterThan(0);
    const chosen = byDeps.key === byNotes.key ? [byDeps] : [byDeps, byNotes];

    await visit(page, site, '/projects?view=table&cols=title,depsOpen,notes', 'projects-ready');
    const table: Record<string, { deps: number; notes: number }> = {};
    for (const row of chosen) {
      table[row.key] = {
        deps: Number(await flat(page.getByTestId(`projects-cell-${row.key}-depsOpen`))),
        notes: Number((await flat(page.getByTestId(`projects-cell-${row.key}-notes`))).replace(/[^0-9]/g, '')),
      };
    }
    for (const row of chosen) {
      await openProject(page, site.api.baseUrl, row.key);
      const openOnPage = await page.locator('[data-testid^="project-dependency-"][data-testid$="-status"]').filter({ hasText: /^Open$/ }).count();
      const notesOnPage = await page.locator('[data-testid="project-schedule-notes-table"] tbody tr').count();
      const fromTracker = tracker.groups.flatMap((group) => group.rows).filter((dependency) => dependency.projectKey === row.key && dependency.status === 'open').length;
      const fromNotes = notes.notes.filter((note) => note.projectId === row.id).length;
      expect({ page: openOnPage, table: table[row.key]?.deps, tracker: fromTracker, projects: row.counts.dependenciesOpen }, `open dependencies of ${row.key}`).toEqual({ page: row.counts.dependenciesOpen, table: row.counts.dependenciesOpen, tracker: row.counts.dependenciesOpen, projects: row.counts.dependenciesOpen });
      expect({ page: notesOnPage, table: table[row.key]?.notes, notes: fromNotes, projects: row.noteCount }, `schedule notes of ${row.key}`).toEqual({ page: row.noteCount, table: row.noteCount, notes: row.noteCount, projects: row.noteCount });
    }
  });
});

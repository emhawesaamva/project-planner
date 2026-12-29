// P4 (OWN-D75): a project with no start date is in no quarter and shows "No schedule", never today's date, on Quarters and on every other screen that
// words its dates. A database of its own; synthetic names. Today of the site is Friday 2026-12-04.
import { entryTest, expect, expectNoSeriousViolations, read, visit, write } from '../support/entry.ts';

const test = entryTest('pfq');
test.describe.configure({ mode: 'serial' });

const KEY = 'no-start-yet';
const TODAY = /12\/4\/26/;

test.describe('P4 (OWN-D75) a project with no start date', () => {
  test('OWN-D75 [e2e] it is under "No schedule" after the quarters, in no quarter, with no date; also when it is the only project and when the range moves', async ({ page, request, entrySite, bearer }) => {
    await write(request, entrySite, bearer, 'post', '/projects', { key: KEY, title: 'No Start Yet', lifecycle: 'active' });
    await visit(page, entrySite, '/quarters', 'quarters-ready');
    await expect(page.getByTestId('state-empty-quarters')).toHaveCount(0);
    const group = page.getByTestId('quarters-nostart');
    await expect(group.getByRole('heading', { level: 2 })).toHaveText('No schedule');
    await expect(page.getByTestId('quarters-nostart-count')).toHaveText('1 project with no start date');
    const entry = page.getByTestId(`quarters-nostart-project-${KEY}`);
    await expect(entry).toContainText('No schedule: missing start, scope, people');
    await expect(entry.getByRole('link', { name: 'No Start Yet' })).toHaveAttribute('href', `/projects/${KEY}`);
    await expect(page.locator('[data-testid^="quarters-project-"]')).toHaveCount(0);
    await expect(page.getByTestId('quarters-count-Q1-FY2027')).toHaveText('0 projects in progress');
    expect(await page.getByTestId('quarters-grid').innerText()).not.toMatch(TODAY);
    await expectNoSeriousViolations(page, 'Quarters with a project that has no start date');
    await page.getByTestId('quarters-button-later').click();
    await expect(page.getByTestId('quarters-card-Q2-FY2027')).toBeVisible();
    await expect(page.getByTestId('quarters-card-Q1-FY2027')).toHaveCount(0);
    await expect(entry).toBeVisible();
  });

  test('OWN-D75 [e2e] the Projects card and table, the Roadmap and the project page show no date for it either', async ({ page, entrySite }) => {
    await visit(page, entrySite, '/projects', 'projects-ready');
    await expect(page.getByTestId(`projects-chip-dates-${KEY}`)).toHaveText(/^No start date → No schedule/);
    await visit(page, entrySite, '/projects?view=table', 'projects-ready');
    await expect(page.getByTestId(`projects-cell-${KEY}-end`)).toContainText('No schedule');
    await visit(page, entrySite, '/roadmap', 'roadmap-ready');
    await expect(page.getByTestId(`roadmap-note-${KEY}`)).toHaveText('No schedule: missing start, scope, people');
    expect(await page.getByTestId(`roadmap-bar-${KEY}`).getAttribute('aria-label')).not.toMatch(TODAY);
    await visit(page, entrySite, `/projects/${KEY}?drawer=size`, 'project-ready');
    await expect(page.getByTestId('project-size-end-start')).toContainText('No start date'); // was "Fri 12/4/26"
    await expect(page.getByTestId('project-size-end-end')).toContainText('No schedule');
    await expect(page.getByTestId('project-header-start')).toContainText('no start date');
  });

  test('OWN-D75 [e2e] a project with a start date and no people keeps its quarter, and shows its start and "No schedule" instead of a made-up end; with a start date the first project leaves the group', async ({ page, request, entrySite, bearer }) => {
    await write(request, entrySite, bearer, 'post', '/projects', { key: 'begun-no-people', title: 'Begun No People', lifecycle: 'active', startDate: '2026-11-02', sizeDays: 5 });
    await visit(page, entrySite, '/quarters', 'quarters-ready');
    const begun = page.getByTestId('quarters-card-Q1-FY2027').getByTestId('quarters-project-begun-no-people');
    await expect(begun).toContainText('11/2/26 · No schedule: missing people');
    expect(await begun.innerText()).not.toMatch(TODAY);

    const current = await read<{ version: number }>(request, entrySite, bearer, `/projects/${KEY}`);
    await write(request, entrySite, bearer, 'patch', `/projects/${KEY}`, { startDate: '2027-01-04' }, current.version);
    await visit(page, entrySite, '/quarters', 'quarters-ready');
    await expect(page.getByTestId('quarters-card-Q2-FY2027').getByTestId(`quarters-project-${KEY}`)).toContainText('1/4/27');
    await expect(page.getByTestId('quarters-nostart')).toHaveCount(0);
  });
});

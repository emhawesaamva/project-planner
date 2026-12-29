// OWN-D24 (2026-12-16): the rank is a position inside a group, never shown. The Projects page and the project page show no rank, no "Unranked" marker and no rank column;
// the Roadmap orders its groups by the earliest start date of their members (the rank only orders the members inside a group), then every ungrouped project by start date
// (undated last). A project with no start date is still a Roadmap row whose bar sits at today (OWN-D22, unchanged).
// The plan is built through the API on a worker database of its own (`unrankedSite`, the fixture name predates OWN-D24), so no other spec's counts move. Synthetic names only.
import { test, expect, write, read, visit } from '../support/screens.ts';

// serial: the second test reads the data the first one adds to the same worker database
test.describe.configure({ mode: 'serial' });

test.describe('The rank is not shown and orders only inside a group (OWN-D24)', () => {
  test('OWN-D24 [e2e] the Projects page and the project page show no rank, and the Roadmap groups are ordered by their earliest start, the ranked members first inside a group and the ungrouped projects last by start date', async ({ page, request, unrankedSite, bearer }) => {
    const alpha = await write(request, unrankedSite, bearer, 'post', '/groups', { name: 'Alpha group' });
    const beta = await write(request, unrankedSite, bearer, 'post', '/groups', { name: 'Beta group' });
    const plan = { sizeDays: 10, lifecycle: 'active' };
    // both groups hold a project at rank 1; Beta holds the earliest start (b-two, unranked), so Beta comes first although its name sorts second
    await write(request, unrankedSite, bearer, 'post', '/projects', { key: 'a-one', title: 'A One', ...plan, startDate: '2027-05-03', rank: 1, groupId: alpha.id });
    await write(request, unrankedSite, bearer, 'post', '/projects', { key: 'a-two', title: 'A Two', ...plan, startDate: '2027-05-03', rank: 1, groupId: alpha.id }); // the same rank in the same group: ties by start date, then key
    await write(request, unrankedSite, bearer, 'post', '/projects', { key: 'b-one', title: 'B One', ...plan, startDate: '2027-03-01', rank: 1, groupId: beta.id });
    await write(request, unrankedSite, bearer, 'post', '/projects', { key: 'b-two', title: 'B Two', ...plan, startDate: '2027-02-01', groupId: beta.id }); // unranked: after the ranked member, whatever its start
    await write(request, unrankedSite, bearer, 'post', '/projects', { key: 'loose-late', title: 'Loose Late', ...plan, startDate: '2027-06-01', rank: 1 }); // an ungrouped rank is ignored
    await write(request, unrankedSite, bearer, 'post', '/projects', { key: 'loose-early', title: 'Loose Early', ...plan, startDate: '2027-01-04', rank: 9 });
    await write(request, unrankedSite, bearer, 'post', '/projects', { key: 'no-start-idea', title: 'No Start Idea', lifecycle: 'active' }); // no rank, no group, no start, no size, no assignment
    await write(request, unrankedSite, bearer, 'post', '/projects', { key: 'dropped-idea', title: 'Dropped Idea', lifecycle: 'cancelled', closure: { date: '2027-01-05', outcome: 'Dropped.' } });

    // Roadmap: Beta group (earliest start 2027-02-01) before Alpha group (2027-05-03); inside Beta by start date, so b-two first whatever the ranks (OWN-D93); the ungrouped run last, by start date, the undated last
    await visit(page, unrankedSite, '/roadmap', 'roadmap-ready');
    const order = await page.locator('[data-testid^="roadmap-row-"]').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-testid')).filter((id) => /^roadmap-row-(group-|a-|b-|loose-|no-start-)/.test(id ?? '')));
    expect(order).toEqual([`roadmap-row-group-${beta.id}`, 'roadmap-row-b-two', 'roadmap-row-b-one', `roadmap-row-group-${alpha.id}`, 'roadmap-row-a-one', 'roadmap-row-a-two', 'roadmap-row-group-none', 'roadmap-row-loose-early', 'roadmap-row-loose-late', 'roadmap-row-no-start-idea']);
    await expect(page.getByTestId('roadmap-row-group-none')).toHaveText(/No group\s*\(3\)/);
    await expect(page.getByTestId('roadmap-bar-no-start-idea')).toBeVisible();

    // Projects page, Cards: every in-plan project is there, closed ones stay out, and nothing says "Unranked" or shows a rank
    await visit(page, unrankedSite, '/projects', 'projects-ready');
    for (const key of ['a-one', 'b-two', 'loose-late', 'no-start-idea']) await expect(page.getByTestId(`projects-card-${key}`)).toBeVisible();
    await expect(page.getByTestId('projects-card-dropped-idea')).toHaveCount(0);
    await expect(page.locator('[data-testid^="projects-chip-unranked"]')).toHaveCount(0);
    await expect(page.getByTestId('projects-input-unranked')).toHaveCount(0);
    await expect(page.getByTestId('projects-ready')).not.toContainText(/unranked/i);
    await expect(page.getByTestId('projects-card-a-one')).not.toContainText('#1');

    // Table: no rank column or cell, no "Rank" header or column choice; the order is the start date (undated last) when the table is not grouped
    await visit(page, unrankedSite, '/projects?view=table', 'projects-ready');
    await expect(page.locator('[data-testid$="-rank"]')).toHaveCount(0);
    await expect(page.locator('[data-testid^="projects-cell-"][data-testid$="-unranked"]')).toHaveCount(0);
    await expect(page.getByRole('columnheader', { name: /^rank$/i })).toHaveCount(0);
    const keys = await page.locator('[data-testid^="projects-row-"]').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-testid')));
    expect(keys).toEqual(['projects-row-loose-early', 'projects-row-b-two', 'projects-row-b-one', 'projects-row-a-one', 'projects-row-a-two', 'projects-row-loose-late', 'projects-row-no-start-idea']);

    // the project page: no rank chip and no "Unranked" marker, with or without a rank
    for (const key of ['a-one', 'b-two']) {
      await visit(page, unrankedSite, `/projects/${key}`, 'project-ready');
      await expect(page.getByTestId('project-header-rank')).toHaveCount(0);
      await expect(page.getByTestId('project-header')).not.toContainText(/unranked|rank/i);
    }
    // the API still carries it, as a plain number
    const row = (await read<{ key: string; rank: number | null }[]>(request, unrankedSite, bearer, '/plan/projects')).find((p) => p.key === 'a-two');
    expect(row?.rank).toBe(1);
  });

  test('OWN-D24 [e2e] a project with no rank and no start date is a Roadmap row: unscheduled, its bar drawn at today, the note says what is missing', async ({ page, request, unrankedSite, bearer }) => {
    const row = (await read<{ key: string; schedule: { start: string; state: string; missing: string[] } }[]>(request, unrankedSite, bearer, '/plan/projects')).find((p) => p.key === 'no-start-idea');
    expect(row?.schedule.state).toBe('unscheduled');
    expect(row?.schedule.missing).toContain('start');
    await visit(page, unrankedSite, '/roadmap', 'roadmap-ready');
    await expect(page.getByTestId('roadmap-row-no-start-idea')).toBeVisible();
    const bar = page.getByTestId('roadmap-bar-no-start-idea');
    await expect(bar).toBeVisible();
    const box = await bar.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThan(0);
    await expect(page.getByTestId('roadmap-note-no-start-idea')).toContainText('missing start');
  });
});

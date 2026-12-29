// R1-PAGE: P06-AC-21, the Scope / People / End date panel and the Schedule notes of the project page (UI-367, UI-929). See e2e/support/project-page.ts.
import { test, expect, read, open, text, ids, rowTexts } from '../support/project-page.ts';
import type { Sizing } from '../support/project-page.ts';


test.describe('Project page panel', () => {
  test('P06-AC-21 [e2e] Alpha: the Scope / People / End date panel reads "10 days of work, 10 remaining" [S], "0.56 people" with the three person lines (OWN-D41), "Thu 2/25/27 (starts Mon 2/1/27, 18 working days)" with no "calculated" chip and "Deadline Wed 3/31/27"; every row links to its section and nothing in the panel is editable; Contribution comes from plan.sizing and a scheduled project has no People footer (OWN-D41); Alpha lists its schedule note; Zeta reads "No schedule: missing people"', async ({ page, site, request, bearer }) => {
    await open(page, site, '/projects/alpha-upgrade');
    const sizing = await read<Sizing>(request, site, bearer, '/plan/sizing/alpha-upgrade');
    const person = (name: string): string => sizing.assignments.find((a) => a.name === name)?.personId ?? '';

    const panel = page.getByTestId('project-triangle');
    await expect(panel).toBeVisible();
    expect(await text(page, 'project-triangle-scope')).toBe('10 days of work, 10 remaining S');
    await expect(page.getByTestId('project-triangle-band')).toHaveText('S');
    await page.getByTestId('project-triangle-band').hover();
    await expect(page.getByRole('tooltip').filter({ hasText: 'Up to 15 days' })).toBeVisible();
    await expect(panel).toContainText('Size entered for the project'); // OWN-D41: the short "How it is worked out" texts
    expect(await text(page, 'project-triangle-people')).toBe('0.56 people'); // OWN-D41: a count of people
    await expect(page.getByTestId('project-triangle-change')).toHaveCount(0); // OWN-D41: no "People change on ..." line
    await expect(panel).toContainText('Allocation × capacity, added up'); // OWN-D46
    expect(await text(page, `project-triangle-person-${person('Avery')}`)).toBe('Avery Allocation 50% × Capacity 80% = 40%');
    expect(await text(page, `project-triangle-person-${person('Blake')}`)).toBe('Blake Allocation 20% × Capacity 80% = 16%');
    expect(await text(page, `project-triangle-person-${person('Devon')}`)).toBe('Devon Allocation — × Capacity not set, counted as 100% = —'); // Devon adds nothing
    expect(await text(page, 'project-triangle-enddate')).toBe('Thu 2/25/27 (starts Mon 2/1/27, 18 working days)');
    await expect(page.getByTestId('project-triangle-tag')).toHaveCount(0); // OWN-D41: no chip for a calculated End date; the next column says how it is worked out
    await expect(panel).toContainText('Remaining scope ÷ people, in working days. Deadline Wed 3/31/27');
    await expect(panel).toContainText('Deadline Wed 3/31/27');
    // the explain buttons, the mini load strip and the Edit links are carried: the labels are the Release 1 ones and there is no button
    await expect(page.getByTestId('project-triangle-link-scope')).toHaveText('Scope →');
    await expect(page.getByTestId('project-triangle-link-people')).toHaveText('People →');
    await expect(page.getByTestId('project-triangle-link-enddate')).toHaveText('Start →');
    await expect(page.getByTestId('project-triangle-link-milestones')).toHaveCount(0); // the effort drives the date, not a milestone
    await expect(panel.locator('button')).toHaveCount(0);
    expect(await panel.locator('input, select, textarea, [contenteditable]').count()).toBe(0);

    // each link goes to the place that shows its inputs, with the keyboard, and leaves the URL alone
    const before = page.url();
    for (const [link, target] of [['scope', 'project-field-scope'], ['people', 'project-section-people'], ['enddate', 'project-field-start']] as const) {
      await page.getByTestId(`project-triangle-link-${link}`).focus();
      await page.keyboard.press('Enter');
      await expect.poll(() => page.evaluate("document.activeElement && document.activeElement.id")).toBe(target);
      expect(page.url()).toBe(before);
    }

    // the People section's Contribution and footer
    const avery = page.getByTestId(`project-assignment-${sizing.assignments.find((a) => a.name === 'Avery')?.assignmentId}-contribution`);
    await expect(avery).toHaveText('40%');
    await expect(page.getByTestId('project-people-footer')).toHaveCount(0); // OWN-D41: no line under the People table of a scheduled project
    await expect(page.getByTestId('project-section-people')).not.toContainText(/of one full-time person|→ End date|to spare|late by/i);

    // Schedule notes: Alpha's two, in the server's order; the person-level note the API also sends is not this project's (R1PG-SI-1)
    const plan = await read<{ scheduleNotes: { code: string; projectId: string | null }[] }>(request, site, bearer, '/plan/projects/alpha-upgrade');
    // R1PG-SI-1 (R1-CLEANUP): the API sends only this project's notes; the person-level person.over_allocated note is no longer in the list
    // OWN-D37: no person-clash note, a milestone has no owner. UC-06 (OWN-D63, kept by OWN-D64 D-D; R2-JOURNEYS lane J1): Alpha's End date 2/25/27 falls
    // inside the Vendor audit window (2/22/27 to 2/26/27), so the project also carries `finish.in_event_window`
    expect(plan.scheduleNotes.map((n) => n.code)).toEqual(['milestone.in_event_window', 'finish.in_event_window']);
    expect(await ids(page, '[data-testid="project-schedule-notes-table"] tbody td [data-testid^="project-schedule-note-"]')).toEqual(['project-schedule-note-milestone-in_event_window', 'project-schedule-note-finish-in_event_window']);
    expect(await rowTexts(page, 'project-schedule-notes-table')).toEqual([
      'Alpha Upgrade milestone 2 (Go-live): 2/24/27 falls inside Vendor audit window (2/22/27 to 2/26/27) | 2. Go-live',
      'Alpha Upgrade: the End date 2/25/27 falls inside Vendor audit window (2/22/27 to 2/26/27) | —',
    ]);
    expect(await page.getByTestId('project-schedule-notes').locator('input, select, textarea, [contenteditable]').count()).toBe(0);

    // Zeta: no one is allocated, so there is no End date to show
    await page.goto(`${site.api.baseUrl}/projects/zeta-portal-refresh`);
    await expect(page.getByTestId('project-ready')).toBeAttached();
    expect(await text(page, 'project-triangle-enddate')).toBe('No schedule');
    await expect(page.getByTestId('project-section-triangle')).toContainText('No schedule: missing people');
    await expect(page.getByTestId('project-triangle-missing-people')).toHaveText('people');
    expect(await text(page, 'project-triangle-people')).toBe('No one allocated yet');
    expect(await text(page, 'project-people-footer')).toBe('No schedule: no one is allocated.');
  });

});

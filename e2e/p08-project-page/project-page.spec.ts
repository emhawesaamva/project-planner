// R1-PAGE: P08-AC-08, the Dependencies section of the project page (UI-410). See e2e/support/project-page.ts.
import { test, expect, expectNoSeriousViolations, read, open, go, asViewer, asOwner, headers, rowTexts } from '../support/project-page.ts';
import type { Tracker } from '../support/project-page.ts';

/** The text of a server-written note as the page shows it: each `YYYY-MM-DD` reads M/D/YY (OWN-D28). */
const shown = (note: string): string => note.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (_all, y: string, m: string, d: string) => `${Number(m)}/${Number(d)}/${y.slice(2)}`);

test.describe('Project page dependencies', () => {
  test('P08-AC-08 [e2e] the Dependencies section shows the derived needed-by, its source and the state of each row, equal to plan.dependencyTracker for the project (UI-410)', async ({ page, site, request, bearer }) => {
    await open(page, site, '/projects/alpha-upgrade');
    // R2-PAGE (OWN-D57, OWN-D65): the owner's table gains an Actions column (Edit, Resolve); a viewer sees the Release 1 columns (checked at the end)
    const columns = ['Depends on', 'Type', 'Target', 'Needed for milestone', 'Owner', 'Needed by', 'State', 'Status', 'Resolved on', 'Notes'];
    expect(await headers(page, 'project-dependencies-table')).toEqual([...columns, 'Actions']);
    const stateLabel: Record<string, string> = { overdue: 'Overdue', soon: 'Due soon', later: 'Later', nodate: 'No date', done: 'Tied to finished work' };
    const check = async (key: string): Promise<number> => {
      const project = await read<{ id: string }>(request, site, bearer, `/projects/${key}`);
      const tracker = await read<Tracker>(request, site, bearer, `/plan/dependency-tracker?projectId=${project.id}`);
      const rows = tracker.groups.flatMap((group) => group.rows.map((row) => ({ ...row, state: group.state })));
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) {
        await expect(page.getByTestId(`project-dependency-${row.dependencyId}-state`)).toHaveText(stateLabel[row.state] ?? '');
        const need = page.getByTestId(`project-dependency-${row.dependencyId}-need`);
        if (row.need === null) await expect(need).toHaveText('—');
        else {
          const [y, m, d] = row.need.split('-').map(Number);
          await expect(need).toContainText(`${m}/${d}/${String(y).slice(2)}`); // M/D/YY (OWN-D28)
        }
        for (const note of row.notes) await expect(page.getByTestId(`project-dependency-${row.dependencyId}-note`).filter({ hasText: shown(note) })).toHaveCount(1);
      }
      return rows.length;
    };
    expect(await check('alpha-upgrade')).toBe(3);
    const alpha = await rowTexts(page, 'project-dependencies-table');
    expect(alpha[0]).toContain('Vendor licence key | Vendor | — | — | Quinn | 1/15/27 (entered on the dependency) | Later | Open');
    expect(alpha[1]).toContain('Year-end change freeze | Event | — | — |');
    expect(alpha[1]).toContain('12/21/26 (from the window) | Due soon | Open');
    expect(alpha[2]).toContain('Choose hosting option | Decision | — | 1. Design approved | Riley | 12/18/26 (entered on the dependency) | Due soon | Open');

    // Beta: a dependency on another project names it and its milestone; a milestone-derived date names its source; Beta's overdue vendor line
    await page.goto(`${site.api.baseUrl}/projects/beta-migration`);
    await expect(page.getByTestId('project-ready')).toBeAttached();
    expect(await check('beta-migration')).toBe(3); // the superseded line is not in the tracker
    const beta = await rowTexts(page, 'project-dependencies-table');
    expect(beta[0]).toContain('Alpha Upgrade milestone 1 | Project | Alpha Upgrade, 1. Design approved | 2. Cutover rehearsal |');
    await expect(page.getByTestId('project-dependencies-table').getByRole('link', { name: 'Alpha Upgrade' })).toHaveAttribute('href', /^\/projects\/alpha-upgrade#project-row-milestone-mil_/); // UC-46 (OWN-D63): the link lands on the row
    expect(beta.some((row) => row.startsWith('Vendor licence key') && row.includes('12/1/26') && row.includes('Overdue'))).toBe(true);
    expect(beta.some((row) => row.startsWith('Sign-off wait') && row.includes('Superseded') && row.includes('| —'))).toBe(true);

    // Gamma: no date, and a resolved line
    await page.goto(`${site.api.baseUrl}/projects/gamma-hand-over`);
    await expect(page.getByTestId('project-ready')).toBeAttached();
    await check('gamma-hand-over');
    expect((await rowTexts(page, 'project-dependencies-table')).some((row) => row.startsWith('Backfill for Devon') && row.includes('No date'))).toBe(true);
    await expectNoSeriousViolations(page, 'the Dependencies section');

    // a viewer: the Release 1 columns, the same rows and no control in the section (OWN-D65)
    await asViewer(page);
    await go(page, site, '/projects/alpha-upgrade');
    expect(await headers(page, 'project-dependencies-table')).toEqual(columns);
    expect(await check('alpha-upgrade')).toBe(3);
    expect(await page.getByTestId('project-section-dependencies').locator('button, input, select, textarea, [contenteditable]').count()).toBe(0);
    await expectNoSeriousViolations(page, 'the Dependencies section as a viewer');
    await asOwner(page);
  });

});

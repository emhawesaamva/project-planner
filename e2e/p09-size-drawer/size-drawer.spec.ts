// R1-SIZE (R1.26): the read-only Scope and End date drawer (UI-365) on the project page. Owns P09-AC-20 (the explain buttons are not built: R3-EXPLAIN is withdrawn, OWN-D138).
// Fixed clock 2026-12-04 (UI-921). Worker database and helpers: e2e/support/project-page.ts.
import { test, expect, expectNoSeriousViolations, open, text, rowTexts } from '../support/project-page.ts';

test.describe('Scope and End date drawer', () => {
  test('P09-AC-20 [e2e] the drawer for Alpha shows the Scope table (size 10 entered, remaining 10, band S with the bounds of settings.sizeBands), the People table (Avery 50% × 80% = 40%, Blake 20% × 80% = 16%, total 56%, Devon "No allocation") and the End date block (anchor, effort-based End date, driver effort, 18 working days, the governing deadline date, with no "to spare" or late text) and has no Apply button and no input; Zeta lists "people" as missing and Kappa "start, scope and people"', async ({ page, site }) => {
    const sent: string[] = [];
    page.on('request', (request) => { if (new URL(request.url()).pathname.startsWith('/api/')) sent.push(`${request.method()} ${new URL(request.url()).pathname}`); });
    await open(page, site, '/projects/alpha-upgrade');
    await expect(page.getByTestId('drawer-size')).toHaveCount(0);
    sent.length = 0;
    const opener = page.getByRole('button', { name: 'Scope and End date…' });
    await opener.click();
    const drawer = page.getByTestId('drawer-size');
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole('heading', { level: 2, name: 'Scope and End date' })).toBeFocused();
    expect(new URL(page.url()).search).toBe('?drawer=size');

    // Scope: no tasks, the entered size, band S with its bounds
    await expect(page.getByTestId('project-size-scope-tasks')).toHaveCount(0);
    expect(await text(page, 'project-size-scope-entered')).toBe('Entered size 10 days');
    expect(await text(page, 'project-size-scope-remaining')).toBe('Remaining 10 days');
    expect(await text(page, 'project-size-scope-band')).toBe('Band S over 5 days and up to 15 days');

    // People
    expect(await rowTexts(page, 'project-size-people-table')).toEqual(['Avery | 50% | 80% | 40%', 'Blake | 20% | 80% | 16%', 'Devon | No allocation | 100% Capacity not set, counted as 100% | —']);
    expect(await text(page, 'project-size-people-total')).toBe('Total 56%');

    // End date
    expect(await text(page, 'project-size-end-anchor')).toBe('Anchor day Mon 2/1/27');
    expect(await text(page, 'project-size-end-effort-end')).toBe('Effort-based End date Thu 2/25/27');
    expect(await text(page, 'project-size-end-driver')).toBe('Driver effort');
    expect(await text(page, 'project-size-end-end')).toBe('End date Thu 2/25/27 (calculated)');
    expect(await text(page, 'project-size-end-duration')).toBe('Duration 18 working days');
    expect(await text(page, 'project-size-end-deadline')).toContain('Wed 3/31/27');
    await expect(page.getByTestId('project-size-missing')).toHaveCount(0);

    // read-only: no Apply, no input, no write, no changes request
    await expect(drawer.getByRole('button', { name: /apply/i })).toHaveCount(0);
    await expect(drawer.getByRole('button')).toHaveText(['Close']);
    await expect(drawer.locator('input, select, textarea, [contenteditable]')).toHaveCount(0);
    expect(sent.filter((line) => !line.startsWith('GET '))).toEqual([]);
    expect(sent.filter((line) => line.includes('/changes'))).toEqual([]);
    await expectNoSeriousViolations(page, 'the open Scope and End date drawer for Alpha');

    // Esc closes it, the URL loses the parameter and focus returns to the opener
    await page.keyboard.press('Escape');
    await expect(drawer).toHaveCount(0);
    expect(new URL(page.url()).search).toBe('');
    await expect(opener).toBeFocused();

    // a link to the open drawer reproduces it; Close closes it
    await page.goto(`${site.api.baseUrl}/projects/alpha-upgrade?drawer=size`);
    await expect(page.getByTestId('drawer-size')).toBeVisible();
    await page.getByTestId('drawer-size').getByRole('button', { name: 'Close' }).click();
    await expect(page.getByTestId('drawer-size')).toHaveCount(0);
    await expect(opener).toBeFocused();

    // Zeta lists "people", Kappa "start, scope and people"
    await page.goto(`${site.api.baseUrl}/projects/zeta-portal-refresh?drawer=size`);
    await expect(page.getByTestId('project-size-missing')).toHaveText('Missing: people');
    expect(await text(page, 'project-size-end-end')).toBe('End date No schedule');
    await page.goto(`${site.api.baseUrl}/projects/kappa-vendor-review?drawer=size`);
    await expect(page.getByTestId('project-size-missing')).toHaveText('Missing: start, scope and people');
    await expectNoSeriousViolations(page, 'the drawer of a project that cannot be scheduled');
  });

  test('R1-SIZE a project sized by tasks lists the tasks counted with their days and done state, the counted and remaining totals, and "counts 0 days" for an unsized task', async ({ page, site }) => {
    await open(page, site, '/projects/beta-migration?drawer=size');
    await expect(page.getByTestId('drawer-size')).toBeVisible();
    const rows = await rowTexts(page, 'project-size-scope-tasks');
    expect(rows).toHaveLength(7);
    expect(rows).toContain('Kickoff | 2 d | Done');
    expect(rows).toContain('Vendor sign-off | counts 0 days | Not done');
    expect(await text(page, 'project-size-scope-counted')).toBe('Counted 28 days');
    expect(await text(page, 'project-size-scope-remaining')).toBe('Remaining 26 days');
    await expectNoSeriousViolations(page, 'the drawer of a project sized by tasks');
  });
});

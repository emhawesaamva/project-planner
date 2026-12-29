// OWN-D50 (2026-12-20): once any task carries days the size comes from the tasks; the project page shows the project's own size and remaining days as
// disabled fields with the task total. Read-only on the plan fixture. First run 2026-12-21: the project of the plan fixture whose tasks carry days is
// Beta (28 days; its entered size was cleared by OWN-D50). Alpha has no task and an entered size of 10, so it shows no locked field.
import { test, expect, visit, expectNoSeriousViolations } from '../support/screens.ts';

test.describe('Size from the tasks (OWN-D50)', () => {
  test('OWN-D50 [e2e] Beta (tasks with days) shows the size and remaining days as disabled fields "From the tasks: 28 days"; Alpha (no task, an entered size) and Kappa (no task, no size) show none; axe is clean', async ({ page, site }) => {
    await visit(page, site, '/projects/beta-migration', 'project-ready');
    const locked = page.getByTestId('project-size-locked');
    await expect(locked).toBeVisible();
    await expect(page.getByTestId('project-size-locked-size')).toBeDisabled();
    await expect(page.getByTestId('project-size-locked-size')).toHaveValue('From the tasks: 28 days');
    await expect(page.getByTestId('project-size-locked-remaining')).toBeDisabled();
    await expect(page.getByTestId('project-size-locked-remaining')).toHaveValue('From the tasks');
    await expect(page.getByTestId('project-section-triangle')).not.toContainText('is not used while tasks carry days');
    await expectNoSeriousViolations(page, 'a project whose size comes from its tasks');
    for (const key of ['alpha-upgrade', 'kappa-vendor-review']) {
      await page.goto(`${site.api.baseUrl}/projects/${key}`);
      await expect(page.getByTestId('project-ready')).toBeAttached();
      await expect(page.getByTestId('project-triangle')).toBeVisible();
      await expect(page.getByTestId('project-size-locked'), key).toHaveCount(0);
    }
  });
});

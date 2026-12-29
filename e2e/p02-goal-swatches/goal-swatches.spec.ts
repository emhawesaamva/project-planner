// P02-AC-19 (Read clause; carried by P6b, REL-044): goal swatches carry a non-colour cue (UI-032, UI-033). The colour picker and the
// next-unused default for a new goal are the Entry clause (R2-REFDATA). Lives under p02- because ac:check files a criterion by its phase.
import { test, expect, expectNoSeriousViolations, signedIn, FIXED_TIME } from '../support/site.ts';
import type { Page, Route } from '@playwright/test';

interface ApiGoals { goals: { goalId: string; name: string; outcome: string | null; color: string | null; sortOrder: number; archived: boolean; projectCount: number; sizeDays: number; atRisk: number; nextMilestone: unknown; projects: unknown[] }[] }

async function alterGoals(page: Page, change: (body: { data: ApiGoals }) => void): Promise<void> {
  await page.route('**/api/v1/plan/goals*', async (route: Route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { data: ApiGoals };
    change(body);
    await route.fulfill({ response, json: body });
  });
}

async function open(page: Page, site: Parameters<typeof signedIn>[1], path: string, ready: string): Promise<void> {
  await page.clock.setFixedTime(FIXED_TIME);
  await signedIn(page, site, path);
  await expect(page.getByTestId(ready)).toBeAttached();
}

test.describe('goal swatches', () => {
  test('P02-AC-19 [e2e] goal swatches carry a non-colour cue: the goal name next to every swatch, a pattern for goals from the eighth on, and a legend that names each goal; the picker and next-unused default are tested in e2e/r2-refdata (OWN-D111)', async ({ page, site }) => {
    // eight goals (the fixture has four): the last four are copies with other ids, so the eighth uses `nogoal` plus a pattern (UI-032)
    await alterGoals(page, (body) => {
      const extra = [4, 5, 6, 7].map((n) => ({ ...body.data.goals[0], goalId: `gol_01M8QEDC00EXTRA000000000${n}0`, name: `Extra goal ${n + 1}`, sortOrder: n, color: '#6250D6', projects: [], projectCount: 0, sizeDays: 0, atRisk: 0, nextMilestone: null, outcome: null }));
      body.data.goals.push(...(extra as ApiGoals['goals']));
    });
    await open(page, site, '/goals', 'goals-ready');
    const legend = page.getByTestId('goals-legend');
    for (const name of ['Security first', 'Member experience', 'Operational efficiency', 'Platform health', 'Extra goal 5', 'Extra goal 6', 'Extra goal 7']) await expect(legend).toContainText(name);
    await expect(legend).toContainText('Extra goal 8 (pattern = goal 8 or later)');
    await expect(legend.locator('.swatch-pattern')).toHaveCount(1);
    await expect(page.locator('[data-testid^="goals-card-"] .swatch-pattern')).toHaveCount(1);
    // every swatch is decoration for assistive technology and sits beside the goal's name as text
    const swatches = page.locator('[data-testid^="goals-card-"] .swatch');
    expect(await swatches.count()).toBe(8);
    await expect(swatches.first()).toHaveAttribute('aria-hidden', 'true');
    await expect(page.locator('[data-testid^="goals-card-"] .g-title').first()).toContainText('Security first');
    await expect(page.locator('.q-dot')).toHaveCount(0); // (the Quarters dot is asserted on its own page below)
    await expectNoSeriousViolations(page, 'Goals with eight goals');
    // on Quarters a project's goal dot has the goal name as text and as its tooltip
    await page.unroute('**/api/v1/plan/goals*');
    await page.goto(`${site.api.baseUrl}/quarters`);
    await expect(page.getByTestId('quarters-ready')).toBeAttached();
    const dot = page.getByTestId('quarters-card-Q2-FY2027').getByTestId('quarters-project-alpha-upgrade').getByTestId('quarters-dot-goal');
    await expect(dot).toHaveAttribute('title', 'Goal: Security first, Platform health');
    await expect(dot).toContainText('Goal: Security first, Platform health');
  });
});

// REL-AC-15: Settings exists since OWN-D111 (R2-REFDATA; Projects by OWN-D119, after Goals by OWN-D131) with General, Goals, Projects, Groups, Calendar windows and Trash, System last by OWN-D158, and links to Workload and Team in place of a
// People section (tested in e2e/r2-refdata). Users, Tokens and Audit stay the not-found state, as does every other /settings route.
import { test, expect, expectNoSeriousViolations, signedIn } from '../support/site.ts';

test.describe('not found', () => {
  test('REL-AC-15 [e2e] Settings lists General, Goals, Projects, Groups, Calendar windows, Trash and System; /settings/users, /settings/tokens and /settings/audit stay the not-found state and the rail has the one Settings entry', async ({ page, site }) => {
    await signedIn(page, site, '/goals');
    await page.getByTestId('nav-link-settings').click();
    await expect(page.getByTestId('settings-ready')).toBeAttached();
    await expect(page.getByTestId('settings-nav').getByRole('link')).toHaveText(['General', 'Goals', 'Projects', 'Groups', 'Calendar windows', 'Trash', 'System']);
    for (const path of ['/settings/people', '/settings/privacy', '/settings/users', '/settings/tokens', '/settings/audit']) {
      await page.goto(`${site.api.baseUrl}${path}`);
      await expect(page.getByTestId('state-restricted-settings'), path).toBeVisible();
      await expect(page.getByTestId('state-restricted-settings')).toContainText("This doesn't exist, or you don't have access to it.");
      expect(new URL(page.url()).pathname).toBe(path);
      await expect(page.getByTestId('nav-rail').locator('a[href^="/settings"]')).toHaveCount(1);
    }
    await expectNoSeriousViolations(page, 'the not-found state');
    // any other unknown path is the same state; the address of a briefing too (OWN-D120)
    await page.goto(`${site.api.baseUrl}/nowhere`);
    await expect(page.getByTestId('state-restricted-shell')).toBeVisible();
    await page.goto(`${site.api.baseUrl}/briefings/finance`);
    await expect(page.getByTestId('state-restricted-shell')).toBeVisible();
  });
});

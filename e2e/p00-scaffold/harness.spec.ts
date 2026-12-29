// P00-AC-14 / S00-1 variant from R1-SHELL (Part 12 section 5): the test signs in first and expects the header date
// "Fri Dec 4" on the page `/` opens (Home, OWN-D100; it was Goals, UI-103); the worker database still exists only for the run (QA-110, OPS-104).
import { test, expect, signedIn, FIXED_TIME } from '../support/site.ts';

test.describe('P0 harness', () => {
  test('P00-AC-14 [e2e] S00-1 harness: after signing in, shell-today reads "Fri 12/4/26" under page.clock on a worker database, on the page / opens', async ({ page, site }) => {
    await page.clock.setFixedTime(FIXED_TIME);
    await signedIn(page, site, '/');
    await expect(page.getByTestId('shell-today')).toHaveText('Fri 12/4/26');
    expect(new URL(page.url()).pathname).toBe('/'); // OWN-D100: `/` is Home and stays `/`
    expect(site.api.dbName.startsWith('pp_test_')).toBe(true);
  });
});

// REL-AC-14, S01-1, S01-2 (R1-SHELL): the sign-in view in place of the page, the exact messages, Sign out, keyboard-only, axe, CSP.
import { test, expect, expectNoSeriousViolations, signInWith, signedIn, FIXED_TIME } from '../support/site.ts';

const NOTICE = 'Keep Project Planner to project planning. Do not enter member or driver personal data (SSN, licence numbers, dates of birth, addresses, plates), passwords or keys, pay figures, or HR case details. Restricted projects hide a project; they are not a place for sensitive details.';

test.describe('sign-in', () => {
  test('REL-AC-14 [e2e] an unauthenticated visit to /projects shows the sign-in view in place of the page (no /login route), a wrong password reads "Password is incorrect.", the right one shows the Projects page at /projects, the user menu offers Sign out and the list of keyboard shortcuts only, and keyboard-only works', async ({ page, site }) => {
    await page.goto(`${site.api.baseUrl}/projects`);
    await expect(page.getByTestId('auth-gate')).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/projects'); // UI-900: the URL is kept; there is no /login route
    await expect(page.getByTestId('projects-section-page')).toHaveCount(0);
    await expect(page.locator('input')).toHaveCount(1); // one password field
    await expect(page.getByTestId('auth-input-password')).toHaveAttribute('type', 'password');
    await expect(page.getByTestId('auth-notice')).toHaveText(NOTICE); // SEC-402 notice under the form
    await expect(page.getByTestId('nav-rail')).toHaveCount(0);
    await expectNoSeriousViolations(page, 'the sign-in view');

    // keyboard only: the password field has focus, Enter submits (UI-901 uniform message)
    await expect(page.getByTestId('auth-input-password')).toBeFocused();
    await page.keyboard.type('definitely-not-the-password');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('auth-error')).toHaveText('Password is incorrect.');
    expect(new URL(page.url()).pathname).toBe('/projects');

    await page.getByTestId('auth-input-password').fill(site.password);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('projects-section-page')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: 'Projects' })).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/projects');
    await expect(page.getByTestId('projects-ready')).toBeAttached(); // the page has finished loading before it is scanned
    await expectNoSeriousViolations(page, 'the shell on /projects');

    // the user menu: display preferences, Keyboard shortcuts (R3-UNDO, UI-101) and Sign out only (REL-119): no profile, tokens, settings or theme item
    await page.getByTestId('shell-user-menu').press('Enter');
    const menu = page.getByTestId('shell-menu-user');
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('button')).toHaveText(['Keyboard shortcuts', 'Sign out']);
    await expect(menu.getByRole('link')).toHaveCount(0);
    for (const word of ['Profile', 'Tokens', 'Settings', 'Theme']) await expect(menu).not.toContainText(word);
    await expectNoSeriousViolations(page, 'the open user menu');

    // sign out with the keyboard: the sign-in view returns at the same URL
    await menu.getByRole('button', { name: 'Sign out' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('auth-gate')).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/projects');
    await expect(page.getByTestId('shell-user-menu')).toHaveCount(0);
  });

  test('S01-1 [e2e] signing in shows the name in the user menu and Today as "Fri 12/4/26" from the server date', async ({ page, site }) => {
    await page.clock.setFixedTime(FIXED_TIME);
    await signedIn(page, site, '/');
    await expect(page.getByTestId('shell-user-menu')).toContainText('Owner');
    await expect(page.getByTestId('shell-today')).toHaveText('Fri 12/4/26');
    await expect(page.getByTestId('shell-title')).toHaveText('Project Planner'); // OWN-D15: the product name; no installation name is set on a fresh database
    await expect(page.getByTestId('shell-installation')).toHaveCount(0);
    await expect(page).toHaveTitle(/ - Project Planner$/);
    expect(new URL(page.url()).pathname).toBe('/'); // OWN-D100: `/` is Home (it no longer opens the last route or Goals)
  });

  test('S01-2 [e2e] a wrong password entered twice shows the same neutral message both times and names no field', async ({ page, site }) => {
    await page.goto(`${site.api.baseUrl}/goals`);
    const messages: string[] = [];
    for (const attempt of ['wrong-one-xxxxxx', 'wrong-two-xxxxxx']) {
      await signInWith(page, attempt);
      await expect(page.getByTestId('auth-error')).toBeVisible();
      messages.push((await page.getByTestId('auth-error').textContent()) ?? '');
    }
    expect(messages).toEqual(['Password is incorrect.', 'Password is incorrect.']);
    await expect(page.getByTestId('auth-gate')).toBeVisible();
  });
});

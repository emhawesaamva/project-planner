// P01-AC-33 (R1-SHELL): a 401 mid-session opens the sign-in dialog in place; a 429 shows the rate-limit message with the retry time.
// An unsent form value is kept across the dialog (the Entry clause, OWN-D126; the save that follows is S01-5 in `unsent-value.spec.ts`). The 429s are stubbed with `page.route`: ten real
// failures would lock this worker's API out for 15 minutes (REL-AC-03).
import { test, expect, expectNoSeriousViolations, signedIn, signInWith, FIXED_TIME } from '../support/site.ts';

const PROBLEM_429 = { type: 'urn:pp:problem:rate_limited', title: 'Too many requests', status: 429, detail: 'Slow down.', instance: '/', code: 'rate_limited', requestId: 'req_stub0000000000000000000000' };

test.describe('session and rate limit', () => {
  test('P01-AC-33 [e2e] a 401 mid-session opens the sign-in dialog in place, the page carries on after sign-in and an unsent form value is still in its field; a 429 shows the rate-limit toast with the retry time and Retry now', async ({ page, site }) => {
    await page.clock.install({ time: FIXED_TIME });
    // OWN-D17: the auto-refresh also reads the change feed every 30 s and would meet the 401 before the page's own read does; this test
    // proves the page's own read, so the feed answers "nothing new" here (the poll's own 401 handling is in e2e/own-d17-auto-refresh)
    await page.route('**/api/v1/changes/feed**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [], page: { limit: 1, nextCursor: 'stub', hasMore: false } }) }));
    await signedIn(page, site, '/goals');
    await expect(page.getByTestId('goals-ready')).toBeAttached(); // the page has read before the session is ended below
    const before = new URL(page.url());

    // the session ends server-side; the next read answers 401 and the dialog opens over the page, no navigation
    await site.expireSessions();
    await page.clock.fastForward('01:00'); // the cached reads are stale now, so opening Quarters reads again
    await page.getByTestId('nav-link-quarters').click();
    const dialog = page.getByTestId('dialog-signin');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId('auth-input-password')).toBeFocused(); // UI-051: focus moves into the dialog
    expect(new URL(page.url()).pathname).toBe('/quarters');
    expect(before.pathname).toBe('/goals');
    await expect(page.getByTestId('shell-user-menu')).toBeVisible(); // the page stays behind the dialog
    await expectNoSeriousViolations(page, 'the sign-in dialog');

    await dialog.getByTestId('auth-input-password').fill('not-the-password-xx');
    await dialog.getByTestId('auth-input-password').press('Enter');
    await expect(dialog.getByTestId('auth-error')).toHaveText('Password is incorrect.');
    await signInWith(page, site.password);
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('heading', { level: 1, name: 'Quarters' })).toBeVisible();
    await expect(page.getByTestId('quarters-ready')).toBeAttached(); // its data too: data that lands after the clock is moved below is still fresh, so nothing is read again and no 429 is met

    // a 429 on a read: the toast states the wait and Retry now is disabled until it is over (UI-909)
    await page.route('**/api/v1/plan/quarters**', async (route) => {
      await route.fulfill({ status: 429, headers: { 'content-type': 'application/problem+json', 'retry-after': '3' }, body: JSON.stringify(PROBLEM_429) });
    });
    await page.getByTestId('nav-link-goals').click(); // Quarters is read again below
    await page.clock.fastForward('01:00');
    await page.getByTestId('nav-link-quarters').click();
    const toast = page.getByTestId('toast-rate-limited');
    await expect(toast).toBeVisible();
    await expect(toast).toContainText(/Too many requests — you can retry in [123] s/);
    await expect(toast.getByTestId('toast-button-retry')).toBeDisabled();
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await page.clock.fastForward('00:05');
    await expect(toast.getByTestId('toast-button-retry')).toBeEnabled();
    await toast.getByTestId('toast-button-retry').click();
    await expect(page.getByTestId('toast-rate-limited')).toHaveCount(0);

    // an unsent value: the save meets the ended session, and what was typed is in the field before and after the sign-in (nothing is written here)
    await page.goto(`${site.api.baseUrl}/settings/general`);
    await expect(page.getByTestId('settings-ready')).toBeAttached();
    await page.getByTestId('settings-edit-soon').click();
    const value = page.getByTestId('settings-edit-soon-input');
    await value.fill('33');
    await site.expireSessions();
    await page.getByTestId('settings-edit-soon-save').click();
    await expect(dialog).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/settings/general');
    await expect(value).toHaveValue('33');
    await signInWith(page, site.password);
    await expect(dialog).toBeHidden();
    await expect(value).toHaveValue('33');
    await page.getByTestId('settings-edit-soon-cancel').click();
    await page.getByTestId('dialog-unsaved-leave').click();
    await expect(page.getByTestId('settings-edit-soon')).not.toHaveText('33 days');
  });

  test('UI-901 [e2e] a 429 on sign-in reads "Too many attempts. Try again in N minutes." and the button stays disabled', async ({ page, site }) => {
    await page.route('**/api/v1/auth/login', async (route) => {
      await route.fulfill({ status: 429, headers: { 'content-type': 'application/problem+json', 'retry-after': '120' }, body: JSON.stringify(PROBLEM_429) });
    });
    await page.goto(`${site.api.baseUrl}/goals`);
    await signInWith(page, 'any-password-xx');
    await expect(page.getByTestId('auth-error')).toHaveText('Too many attempts. Try again in 2 minutes.');
    await page.getByTestId('auth-input-password').fill('another-password');
    await expect(page.getByTestId('auth-button-submit')).toBeDisabled();
  });
});

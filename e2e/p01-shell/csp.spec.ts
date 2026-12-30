// P01-AC-35 (R1-SHELL): on the production build the sign-in view and the shell run with zero CSP violations and no inline script
// or style. The `guard` fixture of support/site.ts also fails any test on a violation, a console refusal or a foreign request.
import { test, expect, expectNoSeriousViolations, signedIn } from '../support/site.ts';

const SEC_340 = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'";

test.describe('content security policy', () => {
  test('P01-AC-35 [e2e] the production build serves the sign-in view and the shell under the SEC-340 policy with no violation, no inline script or style, and no request to another origin', async ({ page, request, site }) => {
    const root = await request.get(`${site.api.baseUrl}/`);
    expect(root.status()).toBe(200);
    expect(root.headers()['content-security-policy']).toBe(SEC_340);
    expect(root.headers()['cache-control']).toBe('no-cache');
    expect(root.headers()['x-content-type-options']).toBe('nosniff');
    const html = await root.text();
    expect(html).not.toMatch(/<style|style="|<script(?![^>]*\ssrc=)|\son[a-z]+=/i);
    const asset = /src="(\/assets\/[^"]+\.js)"/.exec(html)?.[1];
    expect(asset).toBeTruthy();
    const script = await request.get(`${site.api.baseUrl}${asset}`);
    expect(script.headers()['cache-control']).toBe('public, max-age=31536000, immutable');

    // the sign-in view (a client route served by the SPA fallback) and then the shell
    await page.goto(`${site.api.baseUrl}/dependencies`);
    await expect(page.getByTestId('auth-gate')).toBeVisible();
    expect(await page.evaluate("document.querySelectorAll('style, script:not([src])').length")).toBe(0);
    // owner 2026-12-30: the page's own file, asked for when it is opened, has the headers of the first one
    const [lazy] = await Promise.all([page.waitForResponse((response) => /\/assets\/Dependencies-[^/]+\.js$/.test(response.url())), signedIn(page, site, '/dependencies')]);
    expect(lazy.status()).toBe(200);
    expect(lazy.headers()['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(lazy.headers()['content-security-policy']).toBe(SEC_340);
    await expect(page.getByTestId('deps-ready')).toBeAttached(); // a real page with figures and a table under the same policy
    await page.getByTestId('shell-user-menu').click(); // a popover, a radio group and a checkbox render under the policy too
    await page.getByTestId('shell-input-density-compact').check();
    expect(await page.evaluate("document.querySelectorAll('style, script:not([src])').length")).toBe(0);
    expect(await page.evaluate("document.querySelectorAll('[style]').length")).toBe(0);
    await expectNoSeriousViolations(page, 'the shell with the menu open');
  });
});

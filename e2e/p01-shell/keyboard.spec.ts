// P01-AC-31, S01-4 (R1-SHELL): keyboard only, with the `?` shortcut map (UI-130; R3-UNDO). The rows of the map and its keys are in e2e/r3-undo.
// Both run on the not-found state of an unknown path: a page that reads nothing. The stops walked are the shell's
// (skip link, rail, the header: search, Add, user menu, Undo history).
import { test, expect, expectNoSeriousViolations, signedIn } from '../support/site.ts';
import type { Page } from '@playwright/test';

const focusedId = (page: Page): Promise<string | null> => page.evaluate("document.activeElement && document.activeElement.getAttribute('data-testid')");
const outlineOfFocused = (page: Page): Promise<string[]> => page.evaluate("(() => { const s = getComputedStyle(document.activeElement); return [s.outlineStyle, s.outlineWidth, s.outlineOffset]; })()");

/**
 * Loads the page again, presses Tab once and returns the test id of what has focus: nothing puts the focus anywhere first, so this is what a keyboard user
 * meets. It waits until the settings have been read and applied, because the heading once took the focus at that moment (OWN-D134).
 */
async function firstStopAfterLoad(page: Page, ready = 'state-restricted-shell'): Promise<string | null> {
  const settings = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/v1/settings');
  await page.reload();
  await (await settings).finished();
  await expect(page.getByTestId('shell-user-menu')).toBeVisible();
  await expect(page.getByTestId(ready)).toBeAttached();
  await page.evaluate('new Promise((resolve) => { requestAnimationFrame(() => requestAnimationFrame(() => { setTimeout(resolve, 50); })); })');
  await page.keyboard.press('Tab');
  return focusedId(page);
}

test.describe('keyboard', () => {
  test('S01-4 [e2e] Tab from the page start reaches the skip link, the rail items in UI-100 order and the user menu; Esc closes the menu and returns focus to the opener; `?` opens the shortcut map and Esc returns focus to the opener', async ({ page, site }) => {
    await signedIn(page, site, '/nowhere');
    const railIds = await page.getByTestId('nav-rail').locator('a').evaluateAll((links) => links.map((link) => link.getAttribute('data-testid')));
    // OWN-D100 (over UI-100): Home first, the seven other pages (OWN-D54: Team after Workload), then Settings (OWN-D111); nothing else since OWN-D120; Projects after Goals (OWN-D131)
    expect(railIds).toEqual(['nav-link-home', 'nav-link-goals', 'nav-link-projects', 'nav-link-roadmap', 'nav-link-what-if', 'nav-link-quarters', 'nav-link-workload', 'nav-link-team', 'nav-link-dependencies', 'nav-link-settings']);

    const visited: (string | null)[] = [await firstStopAfterLoad(page)];
    for (let step = 0; step < railIds.length + 5; step += 1) { // the rail links, the collapse toggle (OWN-D20), the search box with its button and Add (R3-NAV), the user menu
      await page.keyboard.press('Tab');
      visited.push(await focusedId(page));
    }
    // OWN-D20: the collapse toggle ends the rail at >= 1280 px. R3-NAV (OWN-D147): the header starts with the search box, its button and "+ Add", in the order they are shown
    expect(visited).toEqual(['shell-link-skip-main', ...railIds, 'nav-button-collapse', 'search-input', 'search-button-go', 'shell-button-add', 'shell-user-menu']);
    await page.keyboard.press('Tab');
    expect(await focusedId(page)).toBe('shell-link-history'); // the last control of the header
    await page.keyboard.press('Shift+Tab');

    await page.keyboard.press('Enter'); // open the user menu from the keyboard
    await expect(page.getByTestId('shell-menu-user')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('shell-menu-user')).toHaveCount(0);
    await expect.poll(() => focusedId(page)).toBe('shell-user-menu');

    await page.keyboard.press('?');
    await expect(page.getByTestId('dialog-shortcuts')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('dialog-shortcuts')).toBeHidden();
    await expect.poll(() => focusedId(page)).toBe('shell-user-menu');
  });

  test('P01-AC-31 [e2e] keyboard only: the skip link moves focus to the main region, the rail navigates and moves focus to the page heading, the user menu opens and closes with Esc first, `?` opens the shortcut map and focus returns, and focus is visible everywhere', async ({ page, site }) => {
    await signedIn(page, site, '/nowhere');
    await expectNoSeriousViolations(page, 'the shell on /nowhere');

    // skip link: hidden until focused, then visible; Enter moves focus to <main>
    expect(await firstStopAfterLoad(page)).toBe('shell-link-skip-main');
    await expect(page.getByTestId('shell-link-skip-main')).toBeInViewport();
    await page.keyboard.press('Enter');
    await expect.poll(() => focusedId(page)).toBe('shell-main');

    // the same on pages that read their data first, whose heading appears late, and on one reached by a redirect; the title is still announced
    for (const [path, ready, heading] of [['/', 'projects-ready', 'Home'], ['/projects/alpha-upgrade', 'project-ready', 'Alpha Upgrade'], ['/settings', 'settings-ready', 'Settings: General']] as const) {
      await page.goto(`${site.api.baseUrl}${path}`);
      await expect(page.getByTestId(ready)).toBeAttached();
      expect(await firstStopAfterLoad(page, ready), `the first Tab on ${path}`).toBe('shell-link-skip-main');
      await expect(page.getByTestId('shell-live')).toHaveText(heading);
    }
    await page.goto(`${site.api.baseUrl}/nowhere`);

    // every focus stop shows a 2 px outline with a 2 px offset (UI-050)
    const stops = (await page.getByTestId('nav-rail').locator('a').count()) + 7; // skip link, every rail link, the collapse toggle (OWN-D20), the search box, its button and Add (R3-NAV), the user menu, the Undo history
    await firstStopAfterLoad(page);
    for (let step = 0; step < stops; step += 1) {
      expect(await outlineOfFocused(page), `focus stop ${step + 1}`).toEqual(['solid', '2px', '2px']);
      await page.keyboard.press('Tab');
    }

    // the rail: Tab to Quarters, Enter navigates, focus lands on the page <h1> and the title is announced (UI-051)
    await page.getByTestId('nav-link-quarters').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { level: 1, name: 'Quarters' })).toBeFocused();
    expect(new URL(page.url()).pathname).toBe('/quarters');
    await expect(page.getByTestId('shell-live')).toHaveText('Quarters');
    await expect(page.getByTestId('nav-link-quarters')).toHaveAttribute('aria-current', 'page');

    // the user menu: Esc closes the popover first and focus returns to the trigger (UI-051)
    await page.getByTestId('shell-user-menu').focus();
    await page.keyboard.press('Space');
    await expect(page.getByTestId('shell-menu-user')).toBeVisible();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('shell-menu-user')).toHaveCount(0);
    await expect.poll(() => focusedId(page)).toBe('shell-user-menu');
    expect(new URL(page.url()).pathname).toBe('/quarters'); // Esc did nothing else

    // `?` from inside the open menu: the map is on top; its Esc closes the map alone, the next one the menu (UI-130, UI-131)
    await page.getByTestId('shell-user-menu').press('Enter');
    await expect(page.getByTestId('shell-menu-user')).toBeVisible();
    await page.keyboard.press('?');
    await expect(page.getByTestId('dialog-shortcuts')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('dialog-shortcuts')).toBeHidden();
    await expect.poll(() => focusedId(page)).toBe('shell-user-menu');
    await expect(page.getByTestId('shell-menu-user')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('shell-menu-user')).toHaveCount(0);

    // a display preference works from the keyboard and reaches <html> (UI-027)
    await page.getByTestId('shell-user-menu').press('Enter');
    await page.getByTestId('shell-input-density-compact').focus();
    await page.keyboard.press('Space');
    await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
  });
});

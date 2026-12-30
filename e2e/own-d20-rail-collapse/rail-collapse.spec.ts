// OWN-D20 (2026-12-15): at widths that show the full rail (>= 1280 px) a toggle collapses it to the icon-only rail; the choice is kept per
// browser (`pp.rail` in localStorage) and applied before the first paint. At 768-1279 px and <= 767 px there is no toggle and the stored choice
// changes nothing. Read-only on the plan fixture. The screenshots of the layouts are taken by hand while building, not here.
import { test, expect, visit, expectNoSeriousViolations } from '../support/screens.ts';
import type { Page } from '@playwright/test';

const NAMES = ['Goals', 'Projects', 'Roadmap', 'What if', 'Quarters', 'Workload', 'Team', 'Dependencies', 'Settings'] /* OWN-D54, OWN-D56, OWN-D111, OWN-D131, OWN-D144 */;
const toggle = (page: Page) => page.getByTestId('nav-button-collapse');
const width = async (page: Page, testId: string): Promise<number> => (await page.getByTestId(testId).boundingBox())?.width ?? 0;
const stored = (page: Page): Promise<string | null> => page.evaluate("window.localStorage.getItem('pp.rail')");
const dataRail = (page: Page): Promise<string | undefined> => page.evaluate("document.documentElement.dataset.rail");
const labelWidth = async (page: Page): Promise<number> => (await page.getByTestId('nav-link-roadmap').locator('.rail-label').boundingBox())?.width ?? 0;

test.describe('Collapsible navigation rail (OWN-D20)', () => {
  test('OWN-D20 [e2e] at 1440 px the toggle collapses the rail to icons and expands it again; the content takes the width; a reload keeps each choice; axe is clean in both states', async ({ page, site }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await visit(page, site, '/roadmap', 'roadmap-ready');
    const button = toggle(page);

    // expanded (the default): labels shown, the toggle offers to collapse
    await expect(button).toBeVisible();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await expect(button).toHaveAccessibleName('Collapse navigation');
    await expect(button).toHaveAttribute('title', 'Collapse navigation');
    await expect(button).toHaveAttribute('aria-controls', 'main-nav');
    expect(await page.locator('nav#main-nav').getAttribute('data-testid')).toBe('nav-rail');
    await expect(button.locator('svg[aria-hidden="true"]')).toHaveCount(1);
    const box = await button.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(24);
    expect(box?.height).toBeGreaterThanOrEqual(24);
    expect(await dataRail(page)).toBe('expanded');
    const railFull = await width(page, 'nav-rail');
    const mainFull = await width(page, 'shell-main');
    expect(await labelWidth(page)).toBeGreaterThan(20);
    await expectNoSeriousViolations(page, 'the expanded rail at 1440px');

    // collapse with the keyboard: Enter on the focused toggle; focus stays on it
    await button.focus();
    await page.keyboard.press('Enter');
    await expect(button).toBeFocused();
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await expect(button).toHaveAccessibleName('Expand navigation');
    await expect(button).toHaveAttribute('title', 'Expand navigation');
    expect(await dataRail(page)).toBe('collapsed');
    expect(await stored(page)).toBe('collapsed');
    expect(await labelWidth(page)).toBeLessThanOrEqual(1);
    const railCollapsed = await width(page, 'nav-rail');
    const mainCollapsed = await width(page, 'shell-main');
    expect(railFull - railCollapsed).toBeGreaterThanOrEqual(150);
    expect(Math.abs(mainCollapsed - mainFull - (railFull - railCollapsed))).toBeLessThanOrEqual(2);
    expect(Math.abs(railCollapsed - 57)).toBeLessThanOrEqual(2); // the same 56 px (+ border) as the automatic collapsed rail
    for (const name of NAMES) await expect(page.getByTestId('nav-rail').getByRole('link', { name, exact: true }), name).toBeVisible();
    await expect(page.getByTestId('nav-link-roadmap')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('nav-link-roadmap')).toHaveAttribute('title', 'Roadmap');
    await expect(button.locator('.rail-label')).toHaveText('Expand'); // the short label stays in the DOM, visually hidden; the name is the aria-label
    await expectNoSeriousViolations(page, 'the collapsed rail at 1440px');

    // a reload keeps the collapsed rail, with no frame of the expanded one: the attribute is set before React renders
    await page.reload();
    await expect(page.getByTestId('nav-link-goals')).toBeVisible();
    expect(await dataRail(page)).toBe('collapsed');
    await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false');
    expect(Math.abs((await width(page, 'nav-rail')) - railCollapsed)).toBeLessThanOrEqual(1);

    // expand with a click; a reload keeps that
    await toggle(page).click();
    await expect(toggle(page)).toHaveAttribute('aria-expanded', 'true');
    await expect(toggle(page)).toBeFocused();
    expect(await stored(page)).toBe('expanded');
    expect(Math.abs((await width(page, 'nav-rail')) - railFull)).toBeLessThanOrEqual(1);
    expect(Math.abs((await width(page, 'shell-main')) - mainFull)).toBeLessThanOrEqual(1);
    await page.reload();
    await expect(page.getByTestId('nav-link-goals')).toBeVisible();
    await expect(toggle(page)).toHaveAttribute('aria-expanded', 'true');
    expect(await labelWidth(page)).toBeGreaterThan(20);
  });

  for (const [name, w, h] of [['collapsed rail', 900, 800], ['bottom bar', 390, 800]] as const) {
    for (const choice of ['collapsed', 'expanded'] as const) {
      test(`OWN-D20 [e2e] ${name} (${w} px): no toggle, and a stored "${choice}" choice leaves the layout as it was`, async ({ page, site }) => {
        await page.setViewportSize({ width: w, height: h });
        await visit(page, site, '/roadmap', 'roadmap-ready');
        await page.evaluate(`window.localStorage.setItem('pp.rail', '${choice}')`);
        await page.reload();
        await expect(page.getByTestId('nav-link-goals')).toBeVisible();
        expect(await dataRail(page)).toBe(choice);
        await expect(toggle(page)).toBeHidden();
        await expect(page.getByRole('button', { name: /navigation/i })).toHaveCount(0);
        expect(await labelWidth(page)).toBeLessThanOrEqual(1);
        const rail = await page.getByTestId('nav-rail').boundingBox();
        if (w >= 768) {
          expect(Math.abs((rail?.width ?? 0) - 57)).toBeLessThanOrEqual(2);
          expect(rail?.x).toBe(0);
        } else {
          expect(rail?.width).toBe(w);
          expect(rail?.height).toBe(56);
          expect(Math.round((rail?.y ?? 0) + (rail?.height ?? 0))).toBe(h);
        }
        const main = await page.getByTestId('shell-main').boundingBox();
        expect(Math.abs((main?.width ?? 0) - (w >= 768 ? w - 56 - 1 : w))).toBeLessThanOrEqual(20); // allows the scrollbar
        await expectNoSeriousViolations(page, `the navigation at ${w}px with ${choice} stored`);
      });
    }
  }
});

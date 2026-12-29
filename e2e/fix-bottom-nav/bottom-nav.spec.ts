// Owner report (2026-12-16): on a narrow window the navigation is a bar fixed to the bottom, and it covered the end of the page. The
// Roadmap chart sized itself to the whole window, so its last rows sat under the bar. Read-only on the plan fixture.
import { test, expect, visit } from '../support/screens.ts';

test.describe('Bottom navigation bar does not cover the page (narrow layout)', () => {
  for (const height of [900, 600]) {
    test(`FIX-BOTTOM-NAV [e2e] at 390 x ${height} the Roadmap chart ends above the bar`, async ({ page, site }) => {
      await page.setViewportSize({ width: 390, height });
      await visit(page, site, '/roadmap', 'roadmap-ready');
      // 900: the chart fits, and must end above the bar WITHOUT scrolling the page (a touch on the chart scrolls the chart, not the page).
      // 600: the chart is at its minimum height and overflows the window; the page then scrolls it clear of the bar.
      if (height === 600) await page.evaluate('window.scrollTo(0, document.documentElement.scrollHeight)');
      const bar = await page.getByTestId('nav-rail').boundingBox();
      const chart = await page.getByTestId('roadmap-chart').boundingBox();
      expect(bar).not.toBeNull();
      expect(chart).not.toBeNull();
      expect(Math.round((bar as { y: number }).y + (bar as { height: number }).height)).toBe(height); // the bar is fixed to the bottom edge
      expect((chart as { y: number }).y + (chart as { height: number }).height).toBeLessThanOrEqual((bar as { y: number }).y);
    });
  }

  test('FIX-BOTTOM-NAV [e2e] at 390 x 700 the end of the Projects page is above the bar once scrolled to its end', async ({ page, site }) => {
    await page.setViewportSize({ width: 390, height: 700 });
    await visit(page, site, '/projects', 'projects-ready');
    await page.evaluate('window.scrollTo(0, document.documentElement.scrollHeight)');
    const bar = await page.getByTestId('nav-rail').boundingBox();
    const main = await page.locator('.app-main').boundingBox();
    expect((main as { y: number }).y + (main as { height: number }).height).toBeLessThanOrEqual((bar as { y: number }).y);
  });
});

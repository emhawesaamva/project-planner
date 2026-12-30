// OWN-D13 (2026-12-15): every main navigation item has an icon. Full rail (>= 1280 px): icon and label; collapsed rail (768-1279 px): the icon
// alone, the label stays the accessible name; bottom bar (<= 767 px): icons, the same names, and the More panel lists icon and label. No letter
// mark any more. Read-only on the plan fixture. The screenshots of the three layouts are taken by hand while building, not here.
import { test, expect, visit, expectNoSeriousViolations } from '../support/screens.ts';

const FIXED = ['Goals', 'Projects', 'Roadmap', 'What if', 'Quarters', 'Workload', 'Team', 'Dependencies', 'Settings'] /* OWN-D54, OWN-D56, OWN-D111, OWN-D131, OWN-D144 */;
const BAR = ['Goals', 'Projects', 'Roadmap', 'Workload', 'Dependencies']; // owner 2026-12-30: Workload (OWN-D56: People) // the five phone-bar items (UI-060)

test.describe('Navigation icons (OWN-D13)', () => {
  for (const [name, width, height] of [['full rail', 1440, 900], ['collapsed rail', 900, 800], ['bottom bar', 390, 800]] as const) {
    test(`OWN-D13 [e2e] ${name} (${width} px): each visible navigation link shows an svg icon, no letter mark, keeps its accessible name, axe is clean`, async ({ page, site }) => {
      await page.setViewportSize({ width, height });
      await visit(page, site, '/roadmap', 'roadmap-ready');
      const rail = page.getByTestId('nav-rail');
      await expect(rail.locator('.rail-mark')).toHaveCount(0);
      const names = width <= 767 ? BAR : FIXED;
      await expect(rail.getByRole('link')).toHaveText(['Home', ...names]); // OWN-D131: in this order in every layout
      for (const label of names) {
        const link = rail.getByRole('link', { name: label, exact: true });
        await expect(link, label).toBeVisible();
        await expect(link.locator('svg[aria-hidden="true"]'), label).toHaveCount(1);
        const box = await link.locator('svg').boundingBox();
        expect(box?.width, label).toBeGreaterThanOrEqual(24);
        expect(box?.height, label).toBeGreaterThanOrEqual(24);
        const link$ = await link.boundingBox();
        expect(link$?.height, label).toBeGreaterThanOrEqual(width <= 767 ? 44 : 32);
      }
      // the label is visible beside the icon in the full rail only; otherwise it is visually hidden but still the name
      const label = rail.getByTestId('nav-link-roadmap').locator('.rail-label');
      const labelBox = await label.boundingBox();
      if (width >= 1280) expect(labelBox?.width).toBeGreaterThan(20);
      else expect(labelBox?.width ?? 0).toBeLessThanOrEqual(1);
      await expect(rail.getByTestId('nav-link-roadmap')).toHaveAttribute('aria-current', 'page');
      await expect(rail.getByTestId('nav-link-roadmap')).toHaveAttribute('title', 'Roadmap');
      await expectNoSeriousViolations(page, `the navigation at ${width}px`);

      if (width <= 767) {
        const more = page.getByTestId('nav-button-more');
        await expect(more.locator('svg[aria-hidden="true"]')).toHaveCount(1);
        await expect(page.getByRole('button', { name: 'More pages' })).toBeVisible();
        expect((await more.boundingBox())?.height).toBeGreaterThanOrEqual(44);
        await more.click();
        const panel = page.getByRole('group', { name: 'More pages' });
        await expect(panel.getByRole('link', { name: 'Quarters', exact: true }).locator('svg')).toHaveCount(1);
        await expect(panel.getByRole('link', { name: 'Quarters', exact: true }).locator('.rail-label')).toBeVisible();
        for (const link of await panel.getByRole('link').all()) await expect(link.locator('svg')).toHaveCount(1);
        await expectNoSeriousViolations(page, 'the More panel');
      }
    });
  }
});

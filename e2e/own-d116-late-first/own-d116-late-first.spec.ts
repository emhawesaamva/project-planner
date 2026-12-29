// OWN-D116 (2026-12-26): in an expanded card of Home and Projects a late milestone starts with "Late N days", so that the three dots of its one line never
// take the warning. The plan is built through the API on a database of its own. Today of the site is Friday 2026-12-04. Synthetic names only.
import type { Locator, Page } from '@playwright/test';
import { entryTest, expect, expectNoSeriousViolations, visit, write } from '../support/entry.ts';

const test = entryTest('lf');
test.describe.configure({ mode: 'serial' });

const KEY = 'late-first';
const LONG = 'Every last requirement of the synthetic feed and of each of the other feeds that depend on it is agreed, one by one'; // 120 characters at most
const item = (page: Page, text: string) => page.getByTestId(`projects-peek-milestones-${KEY}`).getByRole('listitem').filter({ hasText: text });

interface Rect { left: number; right: number; width: number }
interface Node { getBoundingClientRect(): Rect; scrollWidth: number; clientWidth: number }
const measure = (locator: Locator) => locator.evaluate((node) => { const one = node as unknown as Node; const { left, right, width } = one.getBoundingClientRect(); return { left, right, width, scrollWidth: one.scrollWidth, clientWidth: one.clientWidth }; });

test.beforeAll(async ({ request, entrySite, bearer }) => {
  const add = (path: string, data: Record<string, unknown>) => write(request, entrySite, bearer, 'post', path, data);
  await add('/projects', { key: KEY, title: 'Late First', startDate: '2026-11-02', lifecycle: 'active' });
  await add(`/projects/${KEY}/milestones`, { name: LONG, date: '2026-11-09' });
  await add(`/projects/${KEY}/milestones`, { name: 'Short one', date: '2026-12-03' });
  await add(`/projects/${KEY}/milestones`, { name: 'Not late', date: '2026-12-11' });
});

for (const [name, path] of [['Home', '/'], ['Projects', '/projects']] as const) {
  for (const width of [1440, 900, 390]) {
    test(`OWN-D116 [e2e] ${name} at ${width} px: a late milestone is one line that shows its warning whole and is cut after it`, async ({ page, entrySite }, info) => {
      await page.setViewportSize({ width, height: 900 });
      await visit(page, entrySite, `${path}?open=${KEY}`, 'projects-ready');
      const long = item(page, 'Every last requirement');
      await expect(long).toHaveText(`Late 25 days · 1. ${LONG}, 11/9/26`); // the whole text stays for a screen reader
      await expect(item(page, 'Short one')).toHaveText('Late 1 day · 2. Short one, 12/3/26');
      await expect(item(page, 'Not late')).toHaveText('3. Not late, 12/11/26');

      const line = await measure(long);
      expect(line.scrollWidth, 'the line is cut').toBeGreaterThan(line.clientWidth);
      await expect(long).toHaveCSS('text-overflow', 'ellipsis');
      const warning = await measure(long.getByText('Late 25 days', { exact: true }));
      const link = await measure(long.getByRole('link'));
      expect(warning.width).toBeGreaterThan(0);
      expect(warning.left).toBeGreaterThanOrEqual(line.left);
      expect(warning.right, 'the warning is inside the visible part').toBeLessThan(line.right);
      expect(warning.right, 'the warning comes before the name').toBeLessThanOrEqual(link.left);
      expect(link.left, 'the name starts in the visible part').toBeLessThan(line.right);
      await expect(long.getByRole('link')).toHaveAttribute('href', new RegExp(`^/projects/${KEY}#`));
      await expect(long.getByText('Late 25 days', { exact: true })).toHaveClass('muted'); // styled as before
      await info.attach('card', { body: await page.screenshot({ path: info.outputPath('card.png') }), contentType: 'image/png' });
      await expectNoSeriousViolations(page, `${name} at ${width} px with a late milestone`);
    });
  }
}

test('OWN-D116 [e2e] the project page keeps "Late by N days"', async ({ page, entrySite }) => {
  await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
  await expect(page.getByTestId('project-section-milestones')).toContainText('Late by 25 days');
});

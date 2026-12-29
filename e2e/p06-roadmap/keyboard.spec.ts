// R3-DRAG (OWN-D143, UI-247): the arrow keys inside the chart, and the way back from a mark. The synthetic `plan` fixture; nothing is written.
import { test, expect, signedIn, FIXED_TIME } from '../support/site.ts';
import type { Page } from '@playwright/test';

type Site = Parameters<typeof signedIn>[1];
async function open(page: Page, site: Site, path: string): Promise<void> {
  await page.clock.setFixedTime(FIXED_TIME);
  await signedIn(page, site, path);
  await expect(page.getByTestId('roadmap-ready')).toBeAttached();
}
const focused = (page: Page) => page.locator(':focus');

test.describe('The keyboard in the Roadmap chart (UI-247)', () => {
  test('S06-4 [e2e] with the keyboard alone: from the name of Beta to its milestone 2, Open in the menu goes to that milestone on the project page, and Back returns the keyboard to the mark; a reload does not', async ({ page, site }) => {
    await open(page, site, '/roadmap?open=beta-migration');
    await page.getByTestId('roadmap-button-legend').focus();
    await page.keyboard.press('Tab'); // the chart
    await page.keyboard.press('Tab'); // the first row
    const beta = page.getByTestId('roadmap-label-beta-migration');
    for (let i = 0; i < 9 && !(await beta.evaluate((el) => el.matches(':focus'))); i += 1) await page.keyboard.press('ArrowDown');
    await expect(beta).toBeFocused();
    for (let i = 0; i < 9 && !/^Milestone 2,/.test((await focused(page).getAttribute('aria-label')) ?? ''); i += 1) await page.keyboard.press('ArrowRight');
    await expect(focused(page)).toHaveAttribute('aria-label', /^Milestone 2,/);
    const mark = (await focused(page).getAttribute('data-testid')) as string;
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menuitem', { name: 'Open' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(`/projects/beta-migration#project-row-milestone-${mark.replace('roadmap-milestone-', '')}$`));
    await expect(page.getByTestId('project-ready')).toBeAttached();
    await page.goBack();
    await expect(page).toHaveURL(/\/roadmap\?open=beta-migration$/);
    await expect(page.getByTestId(mark)).toBeFocused();
    await expect(page).toHaveTitle(/^Roadmap/); // set together with the focus of the heading, which leaves the mark alone
    await expect(page.getByTestId(mark)).toBeFocused();
    await page.reload();
    await expect(page.getByTestId('roadmap-ready')).toBeAttached();
    await expect(page.getByTestId(mark)).not.toBeFocused();
  });

  test('OWN-D143-AC-07 [e2e] the arrow keys go from row to row, on names or on bars, and between the name, the bar and the marks of a row in the order of their dates; on the chart itself they still scroll it; the map lists them', async ({ page, site }) => {
    await open(page, site, '/roadmap?open=alpha-upgrade');
    const chart = page.getByTestId('roadmap-chart');
    const keys = await page.locator('[data-testid^="roadmap-bar-"]').evaluateAll((nodes) => nodes.map((node) => (node.getAttribute('data-testid') ?? '').replace('roadmap-bar-', '')));
    const alpha = keys.indexOf('alpha-upgrade');
    const beside = keys[alpha + 1] ?? keys[alpha - 1] as string;
    const [to, back] = alpha + 1 < keys.length ? ['ArrowDown', 'ArrowUp'] : ['ArrowUp', 'ArrowDown'];
    await page.getByTestId('roadmap-label-alpha-upgrade').focus();
    await page.keyboard.press('ArrowLeft'); // the first place: it stays
    await expect(page.getByTestId('roadmap-label-alpha-upgrade')).toBeFocused();
    await page.keyboard.press(to);
    await expect(page.getByTestId(`roadmap-label-${beside}`)).toBeFocused(); // a group heading between them is passed
    await page.keyboard.press(back);
    const left = await chart.evaluate((el) => el.scrollLeft);
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('roadmap-bar-alpha-upgrade')).toBeFocused();
    expect(await chart.evaluate((el) => el.scrollLeft)).toBeGreaterThanOrEqual(left); // brought into view, not scrolled by the key
    await page.keyboard.press(to);
    await expect(page.getByTestId(`roadmap-bar-${beside}`)).toBeFocused();
    await page.keyboard.press(back);
    const seen: string[] = [];
    for (let i = 0; i < 3; i += 1) { await page.keyboard.press('ArrowRight'); seen.push((await focused(page).getAttribute('data-date')) ?? ''); }
    expect(seen).toEqual(['2027-02-17', '2027-02-24', '2027-03-31']);
    await page.keyboard.press(to);
    await expect(page.getByTestId(`roadmap-bar-${beside}`)).toBeFocused();
    await page.keyboard.press('?');
    for (const id of ['roadmap-rows', 'roadmap-marks', 'roadmap-move', 'move-day', 'move-week', 'move-review', 'move-cancel']) await expect(page.getByTestId(`shortcut-row-${id}`)).toBeAttached();
    await page.keyboard.press('Escape');
    await chart.focus();
    const from = await chart.evaluate((el) => el.scrollLeft);
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => chart.evaluate((el) => el.scrollLeft)).toBeGreaterThan(from);
  });
});

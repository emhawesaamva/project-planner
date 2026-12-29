// R3-COMFORT (OWN-D142, UI-718): the hover card of a project bar on the synthetic `plan` fixture; nothing is written. Today of the site is 2026-12-04.
import { test, expect, expectNoSeriousViolations, signedIn, FIXED_TIME } from '../support/site.ts';
import { asRole } from '../support/entry.ts';
import type { Page } from '@playwright/test';

type Site = Parameters<typeof signedIn>[1];
const bar = (page: Page, key: string) => page.getByTestId(`roadmap-bar-${key}`);
const card = (page: Page, key: string) => page.getByTestId(`roadmap-card-${key}`);
const fact = (page: Page, key: string, name: string) => page.getByTestId(`roadmap-card-${key}-${name}`);
const away = (page: Page) => page.mouse.move(5, 5);

/** The day is fixed and the timers run: the card waits 400 ms. */
async function open(page: Page, site: Site, path = '/roadmap'): Promise<void> {
  await page.clock.setFixedTime(FIXED_TIME);
  await signedIn(page, site, path);
  await expect(page.getByTestId('roadmap-ready')).toBeAttached();
}

/** Notes every card that opens from now on, and how long after the pointer or the keyboard came to a bar: in the page, so nothing between two looks is missed. */
const watchCards = (page: Page): Promise<void> => page.evaluate(`(() => {
  window.__cards = []; let came = 0;
  for (const type of ['pointerover', 'focusin']) document.addEventListener(type, (event) => { if (event.target.closest('.gantt-bar')) came = event.timeStamp; }, true);
  document.addEventListener('beforetoggle', (event) => { if (event.newState === 'open' && event.target.matches('.gantt-card')) window.__cards.push({ card: event.target.dataset.testid, after: event.timeStamp - came }); }, true);
})()`);
const cards = (page: Page) => page.evaluate<{ card: string; after: number }[]>('window.__cards');

test.describe('The hover card of a Roadmap bar (UI-718)', () => {
  test('P06-AC-13 [e2e] hover or keyboard focus for 400 ms shows the card of a bar: title, status and health, dates and working days, Scope, people with allocations, next milestone, open dependencies; it asks the server for nothing, and the viewer reads no internal text in it', async ({ page, site }) => {
    await open(page, site);
    const asked: string[] = [];
    page.on('request', (request) => { if (request.url().includes('/api/v1/plan/') || request.url().includes('/api/v1/projects')) asked.push(request.url()); });
    const alpha = bar(page, 'alpha-upgrade');
    const reads = async (): Promise<void> => {
      await expect(card(page, 'alpha-upgrade')).toBeVisible();
      await expect(alpha).toHaveAccessibleDescription(/Alpha Upgrade/);
      await expect(card(page, 'alpha-upgrade')).toContainText('Alpha Upgrade');
      for (const [name, text] of [['start', 'StartMon 2/1/27'], ['end', 'End dateThu 2/25/27 (calculated)'], ['next', 'Next milestoneDesign approved, 2/17/27']] as const) await expect(fact(page, 'alpha-upgrade', name)).toHaveText(text);
      await expect(fact(page, 'alpha-upgrade', 'days')).toHaveText(/^Working days\d+$/);
      await expect(fact(page, 'alpha-upgrade', 'scope')).toHaveText(/^Scope[\d.]+ days, [\d.]+ remaining/);
      await expect(fact(page, 'alpha-upgrade', 'people')).toHaveText(/^PeopleAvery \d+%/);
      await expect(fact(page, 'alpha-upgrade', 'dependencies')).toHaveText(/^Open dependencies\d+$/);
      await expect(card(page, 'alpha-upgrade').locator('a, button, input, [tabindex]')).toHaveCount(0); // nothing to press in it
    };
    await alpha.hover({ position: { x: 20, y: 10 } });
    await reads();
    await away(page);
    await expect(card(page, 'alpha-upgrade')).toHaveCount(0);
    await page.getByTestId('roadmap-open-alpha-upgrade').focus();
    await page.keyboard.press('Tab'); // the People control
    await page.keyboard.press('Tab');
    await expect(alpha).toBeFocused();
    await reads();
    await page.keyboard.press('Tab');
    await expect(card(page, 'alpha-upgrade')).toHaveCount(0);
    expect(asked).toEqual([]);

    await asRole(page, 'viewer');
    await page.reload();
    await expect(page.getByTestId('roadmap-ready')).toBeAttached();
    await alpha.hover({ position: { x: 20, y: 10 } });
    await reads();
    const labels = await card(page, 'alpha-upgrade').locator('dt').allTextContents();
    expect(labels).toEqual(['Start', 'End date', 'Working days', 'Scope', 'People', 'Next milestone', 'Open dependencies']); // no rank, no owner, no note
  });

  test('OWN-D142 [e2e] the card waits: a pointer that only passes over a bar opens none; Esc closes it, by hover and by focus, and the keyboard stays on the bar', async ({ page, site }) => {
    await open(page, site);
    const alpha = bar(page, 'alpha-upgrade');
    await watchCards(page);
    await alpha.hover({ position: { x: 20, y: 10 } });
    await bar(page, 'kappa-vendor-review').hover({ position: { x: 20, y: 10 } });
    await expect(card(page, 'kappa-vendor-review')).toBeVisible();
    const seen = await cards(page);
    expect(seen.map((one) => one.card)).toEqual(['roadmap-card-kappa-vendor-review']); // Alpha was only passed
    expect(seen[0]?.after).toBeGreaterThanOrEqual(395);
    await alpha.hover({ position: { x: 20, y: 10 } });
    await expect(card(page, 'alpha-upgrade')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(card(page, 'alpha-upgrade')).toHaveCount(0);
    await away(page);
    await page.getByTestId('roadmap-people-alpha-upgrade').focus();
    await page.keyboard.press('Tab');
    await expect(card(page, 'alpha-upgrade')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(card(page, 'alpha-upgrade')).toHaveCount(0);
    await expect(alpha).toBeFocused();
    await expect(page).toHaveURL(/\/roadmap$/);
  });

  test('OWN-D142 [e2e] a project without a schedule says what is missing; an event has no Scope; a card at the right or lower edge is whole on the screen', async ({ page, site }) => {
    await open(page, site);
    await bar(page, 'kappa-vendor-review').focus();
    await expect(fact(page, 'kappa-vendor-review', 'end')).toHaveText('End dateNo schedule: missing start, scope, people');
    await expect(fact(page, 'kappa-vendor-review', 'start')).toHaveText('StartNo start date');
    await expect(card(page, 'kappa-vendor-review')).toBeVisible();
    const box = await card(page, 'kappa-vendor-review').boundingBox();
    if (!box) throw new Error('no card');
    expect(box.x >= 0 && box.y >= 0 && box.x + box.width <= 1440 && box.y + box.height <= 900).toBe(true);
    await bar(page, 'eta-reporting').focus();
    await expect(card(page, 'kappa-vendor-review')).toHaveCount(0);
    await expect(fact(page, 'eta-reporting', 'end')).toContainText('(entered)');
    await expect(fact(page, 'eta-reporting', 'scope')).toHaveCount(0);
  });

  test('OWN-D142 [e2e] with the card open a click on the bar opens the project, a press on the chart under the card pans it, and a drag shows no card', async ({ page, site }) => {
    await open(page, site);
    const chart = page.getByTestId('roadmap-chart');
    const alpha = bar(page, 'alpha-upgrade');
    await alpha.hover({ position: { x: 20, y: 10 } });
    await expect(card(page, 'alpha-upgrade')).toBeVisible();
    const box = await card(page, 'alpha-upgrade').boundingBox();
    if (!box) throw new Error('no card');
    await alpha.focus(); // the card stays while the pointer goes to it
    const at = { x: box.x + box.width - 6, y: box.y + box.height - 6 };
    const under = await page.evaluate(({ x, y }) => { const node = (globalThis as unknown as { document: { elementFromPoint(x: number, y: number): { closest(q: string): unknown } | null } }).document.elementFromPoint(x, y); return [node?.closest('.gantt-card') != null, node?.closest('[data-testid="roadmap-chart"]') != null]; }, at);
    expect(under).toEqual([false, true]);
    const left = await chart.evaluate((el) => el.scrollLeft);
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await watchCards(page);
    await page.mouse.move(at.x - 120, at.y, { steps: 6 });
    await expect(page.locator('.gantt-card')).toHaveCount(0);
    await page.mouse.up();
    expect(await chart.evaluate((el) => el.scrollLeft)).toBeGreaterThan(left + 60);
    await alpha.hover({ position: { x: 20, y: 10 } });
    await expect(card(page, 'alpha-upgrade')).toBeVisible();
    expect((await cards(page)).map((one) => one.card)).toEqual(['roadmap-card-alpha-upgrade']); // this one only: the drag opened none
    await page.mouse.down();
    await page.mouse.up();
    await expect(page).toHaveURL(/\/projects\/alpha-upgrade$/);
  });

  test('OWN-D142 [e2e] axe is clean with the card open at 1440, 900 and 390 px, and the card is whole on the screen', async ({ page, site }) => {
    await open(page, site);
    for (const width of [1440, 900, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.reload();
      await expect(page.getByTestId('roadmap-ready')).toBeAttached();
      await bar(page, 'alpha-upgrade').focus();
      await expect(card(page, 'alpha-upgrade')).toBeVisible();
      const box = await card(page, 'alpha-upgrade').boundingBox();
      expect(box !== null && box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= 900, `the card at ${width} px`).toBe(true);
      await expectNoSeriousViolations(page, `the hover card at ${width} px`);
      await page.screenshot({ path: test.info().outputPath(`card-${width}.png`) });
    }
  });
});

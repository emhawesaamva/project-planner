// OWN-D61 (R2-JOURNEYS close-out, 2026-12-22): the Roadmap holds its place when its own horizontal scrollbar is dragged across range loads.
// Playwright's headless Chromium hides scrollbars, so this file starts the browser with them (a launch option is per worker: hence a file of its
// own). The thumb is pressed and moved with the real mouse; the chart loads later months on the way right and earlier months on the way back, and
// a month on screen must move a little with every step and never the other way. Reads the plan fixture (`site`) and changes nothing.
import { test, expect, visit } from '../support/screens.ts';
import type { Page } from '@playwright/test';

test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'], args: ['--disable-features=OverlayScrollbar'] } });

const settle = (page: Page): Promise<void> => page.evaluate('new Promise((resolve) => { requestAnimationFrame(() => requestAnimationFrame(() => { setTimeout(resolve, 20); })); })');
interface Box { left: number; scrollWidth: number; clientWidth: number; bar: number; first: string; last: string }
const chart = (page: Page): Promise<Box> => page.evaluate<Box>(`(() => { const el = document.querySelector('[data-testid="roadmap-chart"]'); const months = [...document.querySelectorAll('[data-testid^="roadmap-month-"]')].map((n) => n.getAttribute('data-testid')); return { left: el.scrollLeft, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, bar: el.offsetHeight - el.clientHeight - 2 * el.clientTop, first: months[0], last: months[months.length - 1] }; })()`);
const monthOnScreen = (page: Page): Promise<string> => page.evaluate<string>(`(() => { const box = document.querySelector('[data-testid="roadmap-chart"]').getBoundingClientRect(); const middle = box.x + 350 + (box.width - 350) / 2; let best = ''; let gap = Infinity; for (const cell of document.querySelectorAll('[data-testid^="roadmap-month-"]')) { const d = Math.abs(cell.getBoundingClientRect().x - middle); if (d < gap) { gap = d; best = cell.getAttribute('data-testid'); } } return best; })()`);
const xOfMonth = (page: Page, id: string): Promise<number> => page.evaluate<number>(`document.querySelector('[data-testid="${id}"]')?.getBoundingClientRect().x ?? Number.NaN`);

test.describe('The Roadmap holds its place under its scrollbar (OWN-D61)', () => {
  test('OWN-D61 [e2e] dragging the horizontal scrollbar to later months and back to earlier ones, across range loads, moves the chart a little with every step and never throws it back', async ({ page, site }) => {
    test.setTimeout(120_000);
    await visit(page, site, '/roadmap', 'roadmap-ready');
    const box = await page.getByTestId('roadmap-chart').boundingBox();
    const start = await chart(page);
    expect(start.bar, 'the chart has a scrollbar with a thumb to press (the browser was started with its scrollbars shown)').toBeGreaterThanOrEqual(8);
    const y = (box?.y ?? 0) + (box?.height ?? 0) - 1 - start.bar / 2; // the middle of the scrollbar, inside the chart's border
    const thumb = (box?.x ?? 0) + (start.left / start.scrollWidth) * start.clientWidth + 30;
    const PX = 8;
    const wrong: string[] = [];
    let measured = 0;
    /** One pointer step with the thumb held; the chart must move the way the thumb does (or wait for months), by no more than a thumb step can mean. */
    const step = async (x: number, direction: 1 | -1, label: string): Promise<void> => {
      const mark = await monthOnScreen(page);
      const before = await xOfMonth(page, mark);
      await page.mouse.move(x, y);
      await settle(page);
      await settle(page);
      const moved = (await xOfMonth(page, mark)) - before;
      if (!Number.isFinite(moved)) return;
      measured += 1;
      const travelled = -direction * moved;
      if (travelled < -2 || travelled > 80) wrong.push(`${label}: ${mark} moved ${moved} px`);
    };
    await page.mouse.move(thumb, y);
    await page.mouse.down();
    for (let i = 1; i <= 60; i += 1) await step(thumb + i * PX, 1, `right ${i}`);
    const right = await chart(page);
    expect(right.left, 'the thumb moved the chart to later months').toBeGreaterThan(start.left + 400);
    expect(right.last > start.last, `later months were loaded during the drag (${start.last} to ${right.last})`).toBe(true);
    for (let i = 59; i >= -40; i -= 1) await step(thumb + i * PX, -1, `left ${i}`);
    await page.mouse.up();
    await expect(page.getByTestId('roadmap-ready')).toBeAttached();
    const left = await chart(page);
    expect(left.first < start.first, `earlier months were loaded during the drag (${start.first} to ${left.first})`).toBe(true);
    expect(measured).toBeGreaterThan(120);
    expect(wrong, 'steps where the chart did not follow the scrollbar').toEqual([]);
    // the button is up: the mouse moving over the chart moves nothing
    const mark = await monthOnScreen(page);
    const rest = await xOfMonth(page, mark);
    await page.mouse.move(thumb + 300, y - 200);
    await settle(page);
    expect(Math.abs((await xOfMonth(page, mark)) - rest)).toBeLessThanOrEqual(1);
  });
});

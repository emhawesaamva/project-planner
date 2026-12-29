// OWN-D81 (2026-12-22): a drag that starts in the Roadmap's name column never moves the timeline. The browser scrolls a box to follow a text selection, and the
// name column lies inside the chart's scroll padding, so a selection there threw the timeline to other months. The position is read in every frame of the
// drag, not only at its end. A drag that starts in the chart or on the date header pans as before (OWN-D61). Reads the plan fixture, changes nothing.
import { test, expect, visit, expectNoSeriousViolations } from '../support/screens.ts';
import type { Page } from '@playwright/test';

interface Point { x: number; y: number }
const scrollLeft = (page: Page): Promise<number> => page.getByTestId('roadmap-chart').evaluate((el) => el.scrollLeft);
const selected = (page: Page): Promise<string> => page.evaluate<string>('String(window.getSelection() ?? "")');
const frames = (page: Page, count: number): Promise<void> => page.evaluate(`new Promise((resolve) => { let left = ${count}; const next = () => { left -= 1; if (left <= 0) resolve(undefined); else requestAnimationFrame(next); }; requestAnimationFrame(next); })`);
/** The range the chart asked for and the months it holds. */
const months = (page: Page): Promise<string> => page.evaluate<string>('(() => { const el = document.querySelector(\'[data-testid="roadmap-chart"]\'); const asked = new URLSearchParams(window.location.search); return `${asked.get("from")} ${asked.get("to")} ${el.dataset.from} ${el.dataset.to}`; })()');
/** Records the furthest the chart is from `scrollLeft` now, in every frame that is drawn. */
const watch = (page: Page): Promise<void> => page.evaluate('(() => { const el = document.querySelector(\'[data-testid="roadmap-chart"]\'); const from = el.scrollLeft; window.__worst = 0; window.__watch = true; const look = () => { window.__worst = Math.max(window.__worst, Math.abs(el.scrollLeft - from)); if (window.__watch) requestAnimationFrame(look); }; requestAnimationFrame(look); })()');
const worst = (page: Page): Promise<number> => page.evaluate<number>('(() => { window.__watch = false; return window.__worst; })()');

async function chartBox(page: Page): Promise<{ x: number; y: number; width: number; height: number }> {
  const box = await page.getByTestId('roadmap-chart').boundingBox();
  if (!box) throw new Error('no chart');
  return box;
}
async function inside(page: Page, selector: string): Promise<Point> {
  const box = await page.locator(selector).first().boundingBox();
  if (!box) throw new Error(`no ${selector}`);
  return { x: box.x + Math.min(box.width / 2, 60), y: box.y + box.height / 2 };
}
/** The chart away from its left edge, with months on both sides, and nothing selected. */
async function openAt(page: Page, left: number): Promise<void> {
  await page.getByTestId('roadmap-chart').evaluate((el, to) => { el.scrollLeft = to; }, left);
  await page.evaluate('window.getSelection()?.removeAllRanges()');
  await frames(page, 6);
  await expect(page.getByTestId('roadmap-ready')).toBeAttached();
  expect(await scrollLeft(page)).toBe(left);
}

test.describe('A drag in the name column leaves the timeline alone (OWN-D81)', () => {
  test('OWN-D81-AC-01 [e2e] a mouse drag from any part of the name column, inside it, across the chart and held past either edge, moves the timeline by nothing in any frame and loads no months; text is selected', async ({ page, site }) => {
    test.setTimeout(120_000);
    await visit(page, site, '/roadmap?open=alpha-upgrade', 'roadmap-ready');
    await openAt(page, 600);
    const box = await chartBox(page);
    const starts: Record<string, { at: Point; selects: boolean }> = {
      'the goal and people line': { at: await inside(page, '.gantt-sub > span:nth-child(2)'), selects: true },
      'an expanded fact': { at: await inside(page, '[data-testid="roadmap-info-alpha-upgrade"] li'), selects: true },
      'a group name': { at: await inside(page, '.gantt-group-name'), selects: true },
      'the Project header cell': { at: await inside(page, '.gantt-corner'), selects: true },
      'the empty right end of a name cell': { at: { x: box.x + 340, y: (await inside(page, '.gantt-sub')).y }, selects: true },
      'a project title': { at: await inside(page, '.gantt-title'), selects: false }, // a button: its text cannot be selected
    };
    const asked = await months(page);
    for (const [name, start] of Object.entries(starts)) {
      const ends: Record<string, number> = { 'a little to the left': Math.max(box.x + 4, start.at.x - 40), 'into the chart': box.x + 900, 'past the right edge': box.x + box.width + 12, 'past the left edge': box.x - 30 };
      for (const [where, x] of Object.entries(ends)) {
        await page.evaluate('window.getSelection()?.removeAllRanges()');
        await watch(page);
        await page.mouse.move(start.at.x, start.at.y);
        await page.mouse.down();
        await page.mouse.move(x, start.at.y, { steps: 12 });
        for (let i = 0; i < 8; i += 1) { await page.mouse.move(x + (i % 2), start.at.y); await frames(page, 4); } // held there: the browser goes on scrolling
        const text = await selected(page);
        await page.mouse.up();
        await frames(page, 6);
        expect(await worst(page), `${name}, ${where}: how far the timeline moved`).toBeLessThanOrEqual(1);
        if (start.selects && where === 'into the chart') expect(text.trim().length, `${name}: text is selected`).toBeGreaterThan(0);
      }
    }
    expect(await months(page), 'the months of the chart').toBe(asked);
    // the column's own text did not slide inside its cells either
    expect(await page.locator('.gantt-label, .gantt-sub, .gantt-title, .gantt-info li').evaluateAll((nodes) => nodes.filter((node) => node.scrollLeft !== 0).length)).toBe(0);
    // and the timeline is free again: the wheel moves it
    await page.mouse.move(box.x + 700, box.y + 200);
    await page.mouse.wheel(120, 0);
    await expect.poll(() => scrollLeft(page)).toBe(720);
  });

  test('OWN-D81-AC-01 [e2e] dragging the open-link arrow, or text that is already selected, keeps the timeline too; clicks on the title and the arrow still work', async ({ page, site }) => {
    await visit(page, site, '/roadmap', 'roadmap-ready');
    await openAt(page, 600);
    const box = await chartBox(page);
    const arrow = page.getByTestId('roadmap-open-alpha-upgrade');
    const from = await inside(page, '[data-testid="roadmap-open-alpha-upgrade"]');
    const drag = async (at: Point): Promise<void> => {
      await watch(page);
      await page.mouse.move(at.x, at.y);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width - 6, at.y, { steps: 10 });
      for (let i = 0; i < 6; i += 1) { await page.mouse.move(box.x + box.width - 6 - (i % 2), at.y); await frames(page, 4); }
      await page.mouse.up();
      await frames(page, 6);
      expect(await worst(page)).toBeLessThanOrEqual(1);
    };
    await drag({ x: from.x - 6, y: from.y });
    await expect(page).toHaveURL(/\/roadmap/);
    const word = await inside(page, '.gantt-sub > span:nth-child(2)');
    await watch(page);
    await page.mouse.dblclick(word.x, word.y); // selects a word
    await frames(page, 6);
    expect(await worst(page), 'a double click on a name').toBeLessThanOrEqual(1);
    expect((await selected(page)).trim().length).toBeGreaterThan(0);
    await drag(word);
    await page.evaluate('window.getSelection()?.removeAllRanges()');
    // after both drags the timeline is free, the title opens its row and the arrow opens the project
    await page.mouse.move(box.x + 700, box.y + 200);
    await page.mouse.wheel(100, 0);
    await expect.poll(() => scrollLeft(page)).toBe(700);
    await page.getByTestId('roadmap-label-alpha-upgrade').click();
    await expect(page.getByTestId('roadmap-row-alpha-upgrade')).toHaveAttribute('data-expanded', 'true');
    expect(await scrollLeft(page)).toBe(700);
    await arrow.click();
    await expect(page).toHaveURL(/\/projects\/alpha-upgrade$/);
  });

  test('OWN-D81-AC-02 [e2e] a drag that starts in the chart keeps panning while it passes over the name column, and the date header pans like the rows', async ({ page, site }) => {
    await visit(page, site, '/roadmap', 'roadmap-ready');
    await openAt(page, 600);
    const box = await chartBox(page);
    // a month header is a fixed point of the timeline: months may load during the pan, which moves the pixels of `scrollLeft` and not the picture
    const monthX = async (): Promise<number> => (await page.getByTestId('roadmap-month-2027-05').boundingBox())?.x ?? Number.NaN;
    const low = box.y + box.height - 40;
    const start = await monthX();
    await page.mouse.move(box.x + 700, low);
    await page.mouse.down();
    await page.mouse.move(box.x + 420, low, { steps: 10 });
    await frames(page, 4);
    expect(Math.abs((await monthX()) - start + 280)).toBeLessThanOrEqual(2);
    await page.mouse.move(box.x + 100, low, { steps: 10 }); // over the name column, the button still down
    await frames(page, 4);
    expect(Math.abs((await monthX()) - start + 600)).toBeLessThanOrEqual(2);
    await page.mouse.up();
    // the date header: it follows the pointer and selects nothing
    for (const y of [box.y + 12, box.y + 36]) {
      const before = await monthX();
      await page.mouse.move(box.x + 600, y);
      await page.mouse.down();
      await page.mouse.move(box.x + 700, y, { steps: 8 });
      await expect(page.getByTestId('roadmap-chart')).toHaveClass(/gantt-dragging/);
      await page.mouse.up();
      await expect(page.getByTestId('roadmap-chart')).not.toHaveClass(/gantt-dragging/);
      expect(Math.abs((await monthX()) - before - 100)).toBeLessThanOrEqual(2);
      expect(await selected(page)).toBe('');
    }
    expect(await page.evaluate('getComputedStyle(document.querySelector(".gantt-head-track")).cursor')).toBe('grab');
    expect(await page.evaluate('getComputedStyle(document.querySelector(".gantt-corner")).cursor')).toBe('default');
  });

  test('OWN-D81-AC-03 [e2e] a pen drag in the name column leaves the timeline alone and pans in the chart; a finger in the name column scrolls the rows and never the dates, and in the chart scrolls the dates', async ({ page, site }) => {
    await page.setViewportSize({ width: 1440, height: 420 }); // short: there are rows to scroll to
    await visit(page, site, '/roadmap', 'roadmap-ready');
    await openAt(page, 600);
    const box = await chartBox(page);
    const cdp = await page.context().newCDPSession(page);
    const pen = async (from: Point, to: Point): Promise<void> => {
      const send = (type: 'mousePressed' | 'mouseMoved' | 'mouseReleased', at: Point): Promise<unknown> => cdp.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'pen' });
      await send('mousePressed', from);
      for (let i = 1; i <= 10; i += 1) await send('mouseMoved', { x: from.x + ((to.x - from.x) * i) / 10, y: from.y + ((to.y - from.y) * i) / 10 });
      await frames(page, 6);
      await send('mouseReleased', to);
      await frames(page, 6);
    };
    const name = await inside(page, '.gantt-sub > span:nth-child(2)');
    await watch(page);
    await pen(name, { x: box.x + 900, y: name.y });
    await pen(name, { x: box.x + 6, y: name.y });
    expect(await worst(page)).toBeLessThanOrEqual(1);
    await page.evaluate('window.getSelection()?.removeAllRanges()');
    await pen({ x: box.x + 800, y: box.y + 12 }, { x: box.x + 700, y: box.y + 12 });
    expect(Math.abs((await scrollLeft(page)) - 700)).toBeLessThanOrEqual(1);

    // a real touch gesture, handled by the browser itself
    const swipe = (at: Point, xDistance: number, yDistance: number): Promise<unknown> => cdp.send('Input.synthesizeScrollGesture', { x: at.x, y: at.y, xDistance, yDistance, gestureSourceType: 'touch', speed: 800, preventFling: true });
    const top = (): Promise<number> => page.getByTestId('roadmap-chart').evaluate((el) => el.scrollTop);
    const middle = { x: box.x + 150, y: box.y + box.height / 2 };
    await swipe(middle, -140, 0);
    await frames(page, 6);
    expect(Math.abs((await scrollLeft(page)) - 700), 'a finger moved sideways over the names').toBeLessThanOrEqual(1);
    await swipe(middle, 0, -80);
    await expect.poll(top, { message: 'a finger moved up over the names scrolls the rows' }).toBeGreaterThan(20);
    expect(Math.abs((await scrollLeft(page)) - 700)).toBeLessThanOrEqual(1);
    await swipe({ x: box.x + 900, y: middle.y }, -200, 0);
    await expect.poll(() => scrollLeft(page), { message: 'a finger moved sideways over the chart' }).toBeGreaterThan(800);
  });

  test('OWN-D81 [e2e] axe finds no serious violation on the Roadmap at 1440, 900 and 390 px', async ({ page, site }) => {
    for (const width of [1440, 900, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await visit(page, site, '/roadmap?open=alpha-upgrade', 'roadmap-ready');
      await expectNoSeriousViolations(page, `the Roadmap at ${width} px`);
    }
  });
});

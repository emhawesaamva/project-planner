// OWN-D61 (2026-12-21) and REL-138-AC-01: the Roadmap holds its place under real pointer input. A planner drags the chart background a
// long way (far enough for the chart to load earlier months while the button is still down), and the chart must follow the pointer the
// whole time: the today line moves exactly as far as the pointer did. Focus landing in the name column must not pull the timeline back.
// Reads the plan fixture (`site`) and changes nothing. Synthetic data only.
import { test, expect, visit } from '../support/screens.ts';
import type { Page } from '@playwright/test';

const todayX = async (page: Page): Promise<number> => (await page.getByTestId('roadmap-today').boundingBox())?.x ?? Number.NaN;
/** Two animation frames and a short network turn: what the page needs to apply a pointer move and to land a range load (no fixed sleep, QA-003). */
const settle = (page: Page): Promise<void> => page.evaluate('new Promise((resolve) => { requestAnimationFrame(() => requestAnimationFrame(() => { setTimeout(resolve, 20); })); })');
const scrollLeft = (page: Page): Promise<number> => page.getByTestId('roadmap-chart').evaluate((el) => el.scrollLeft);
/** A month header that is on screen now, near the middle of the timeline: a fixed point of the chart to measure a step against (the loaded range slides, so no one month stays in the page). */
const monthOnScreen = (page: Page): Promise<string> => page.evaluate<string>(`(() => { const box = document.querySelector('[data-testid="roadmap-chart"]').getBoundingClientRect(); const middle = box.x + 350 + (box.width - 350) / 2; let best = ''; let gap = Infinity; for (const cell of document.querySelectorAll('[data-testid^="roadmap-month-"]')) { const d = Math.abs(cell.getBoundingClientRect().x - middle); if (d < gap) { gap = d; best = cell.getAttribute('data-testid'); } } return best; })()`);
const xOfMonth = (page: Page, id: string): Promise<number> => page.evaluate<number>(`document.querySelector('[data-testid="${id}"]')?.getBoundingClientRect().x ?? Number.NaN`);
const range = (page: Page): { from: string | null; to: string | null } => { const params = new URL(page.url()).searchParams; return { from: params.get('from'), to: params.get('to') }; };
/** The chart has stopped: no range load is under way and two reads a frame apart give the same position. */
async function atRest(page: Page): Promise<void> {
  await expect(page.getByTestId('roadmap-ready')).toBeAttached();
  let last = Number.NaN;
  await expect.poll(async () => { await settle(page); const now = await scrollLeft(page); const still = now === last; last = now; return still; }, { message: 'the chart has stopped scrolling' }).toBe(true);
  await expect(page.getByTestId('roadmap-ready')).toBeAttached();
}

test.describe('The Roadmap holds its place (OWN-D61)', () => {
  test('OWN-D61-AC-02 [e2e] a long drag of the chart background follows the pointer, also while more months load', async ({ page, site }) => {
    await visit(page, site, '/roadmap', 'roadmap-ready');
    const chart = page.getByTestId('roadmap-chart');
    const box = await chart.boundingBox();
    expect(box).toBeTruthy();
    const y = (box?.y ?? 0) + (box?.height ?? 0) - 40; // low in the chart: below the rows of the fixture, on the background
    const left = (box?.x ?? 0) + 420;
    const right = (box?.x ?? 0) + (box?.width ?? 0) - 60;
    /** One drag from `from` to `to` in 12 px steps. Returns the largest distance the chart was away from the pointer, and how far the pointer went. */
    const drag = async (from: number, to: number): Promise<{ worst: number; moved: number }> => {
      const sign = to > from ? 1 : -1;
      await page.mouse.move(from, y);
      const start = await todayX(page);
      await page.mouse.down();
      let x = from;
      let worst = 0;
      for (let step = 0; Math.abs(to - x) >= 12; step += 1) {
        x += 12 * sign;
        await page.mouse.move(x, y);
        if (step % 5 === 4) {
          // Let a range load land while the button is down. Waited for and not only given a moment (OWN-D134): with a slow answer the pointer, which goes 240 px in
          // a few frames here, reaches the end of the loaded months first, and the chart then waits there, as it should (the next test allows for that)
          await settle(page);
          await expect(page.getByTestId('roadmap-ready')).toBeAttached();
          await settle(page);
          worst = Math.max(worst, Math.abs((await todayX(page)) - start - (x - from)));
        }
      }
      await page.mouse.up();
      await settle(page);
      worst = Math.max(worst, Math.abs((await todayX(page)) - start - (x - from)));
      return { worst, moved: x - from };
    };
    // three drags to later dates (the chart loads later months on the way), then one long drag back
    for (let i = 0; i < 3; i += 1) {
      const out = await drag(right, left);
      expect(out.worst, `drag ${i + 1} to later dates: the chart stayed under the pointer`).toBeLessThanOrEqual(2);
    }
    expect(await scrollLeft(page)).toBeGreaterThan(1200);
    const back = await drag(left, right);
    expect(back.worst, 'the drag back: the chart stayed under the pointer').toBeLessThanOrEqual(2);
    // moving the mouse after the release does not drag the chart any further
    const settled = await todayX(page);
    await page.mouse.move(left, y);
    await settle(page);
    expect(Math.abs((await todayX(page)) - settled)).toBeLessThanOrEqual(1);
  });

  test('OWN-D61-AC-02 [e2e] dragging back past where the chart opened loads earlier months without a jump', async ({ page, site }) => {
    await visit(page, site, '/roadmap', 'roadmap-ready');
    const box = await page.getByTestId('roadmap-chart').boundingBox();
    const y = (box?.y ?? 0) + (box?.height ?? 0) - 40;
    const left = (box?.x ?? 0) + 420;
    const right = (box?.x ?? 0) + (box?.width ?? 0) - 60;
    test.setTimeout(120_000);
    // a fixed point of the timeline: the header cell of the month the fixture's today is in (the header is never virtualised)
    const markX = (): Promise<number> => page.evaluate('document.querySelector(\'[data-testid="roadmap-month-2026-12"]\')?.getBoundingClientRect().x ?? Number.NaN');
    const firstMonth = async (): Promise<string> => (await page.locator('[data-testid^="roadmap-month-"]').first().getAttribute('data-testid')) ?? '';
    const opened = await firstMonth();
    // one drag to later dates, then drags back toward earlier dates, well past the first month that was loaded
    await page.mouse.move(right, y);
    await page.mouse.down();
    await page.mouse.move(left, y, { steps: 30 });
    await page.mouse.up();
    let jumps = 0;
    let worstJump = 0;
    for (let pass = 0; pass < 4; pass += 1) {
      await page.mouse.move(left, y);
      await page.mouse.down();
      let last = await markX();
      for (let x = left + 12; x <= right; x += 12) {
        await page.mouse.move(x, y);
        await settle(page);
        const now = await markX();
        // the today line moves right with the pointer, at most as far as the pointer moved (it may stall at the edge while months load); never left, never ahead
        const delta = now - last;
        if (Number.isFinite(delta) && (delta < -2 || delta > 14)) { jumps += 1; worstJump = Math.max(worstJump, Math.abs(delta)); }
        last = now;
      }
      await page.mouse.up();
      await settle(page);
    }
    await expect.poll(firstMonth, { message: 'earlier months were loaded during the drags' }).not.toBe(opened);
    expect(jumps, `the chart jumped ${jumps} times (worst ${worstJump} px)`).toBe(0);
  });

  test('OWN-D61-AC-03 [e2e] focus landing in the name column keeps the timeline where it is', async ({ page, site }) => {
    await visit(page, site, '/roadmap', 'roadmap-ready');
    const box = await page.getByTestId('roadmap-chart').boundingBox();
    await page.mouse.move((box?.x ?? 0) + 700, (box?.y ?? 0) + 200);
    await page.mouse.wheel(400, 0);
    await expect.poll(() => scrollLeft(page)).toBeGreaterThan(300);
    const before = await scrollLeft(page);
    // keyboard focus on a project link in the sticky name column (what a click on the name, or Tab, does)
    await page.locator('[data-testid^="roadmap-open-"]').first().focus();
    await settle(page);
    expect(Math.abs((await scrollLeft(page)) - before), 'the horizontal position is unchanged').toBeLessThanOrEqual(1);
  });
  test('OWN-D61 [e2e] wheel-scrolling across range loads, to later months and back past where the chart opened, never jumps: a month on screen moves by the wheel distance, or less where the chart waits at its edge for more months', async ({ page, site }) => {
    test.setTimeout(120_000);
    await visit(page, site, '/roadmap', 'roadmap-ready');
    const box = await page.getByTestId('roadmap-chart').boundingBox();
    await page.mouse.move((box?.x ?? 0) + 700, (box?.y ?? 0) + 200);
    const opened = (await page.locator('[data-testid^="roadmap-month-"]').first().getAttribute('data-testid')) ?? '';
    const STEP = 300;
    const ranges = new Set<string>();
    const wrong: string[] = [];
    let measured = 0;
    const wheel = async (direction: 1 | -1, steps: number): Promise<void> => {
      for (let i = 0; i < steps; i += 1) {
        const mark = await monthOnScreen(page);
        const before = await xOfMonth(page, mark);
        await page.mouse.wheel(direction * STEP, 0);
        await atRest(page); // a range load started by this step has landed
        ranges.add(JSON.stringify(range(page)));
        const moved = (await xOfMonth(page, mark)) - before; // a wheel to later months moves the chart left
        if (!Number.isFinite(moved)) continue; // the month left the loaded range: nothing to measure this step
        measured += 1;
        const travelled = -direction * moved;
        if (travelled < -2 || travelled > STEP + 2) wrong.push(`${direction === 1 ? 'later' : 'earlier'} step ${i + 1}: ${mark} moved ${moved} px`);
      }
    };
    await wheel(1, 14); // later: the range grows to the right, then slides (earlier months are dropped on the left)
    expect(ranges.size, 'the range in the URL changed several times on the way to later months').toBeGreaterThan(3);
    const far = range(page);
    await wheel(-1, 22); // earlier: back through the dropped months and past the month the chart opened on
    expect((range(page).from ?? '') < opened.replace('roadmap-month-', ''), `earlier months than ${opened} were loaded (from ${range(page).from})`).toBe(true);
    expect((range(page).to ?? '') < (far.to ?? ''), 'the range slid back').toBe(true);
    expect(measured, 'steps with a month to measure').toBeGreaterThan(30);
    expect(wrong, 'steps where the chart did not follow the wheel').toEqual([]);
  });

  test('OWN-D61 [e2e] after range loads, Back from a project page returns to the same months at the same place, and a reload keeps the range in the URL and the place', async ({ page, site }) => {
    await visit(page, site, '/roadmap', 'roadmap-ready');
    const box = await page.getByTestId('roadmap-chart').boundingBox();
    await page.mouse.move((box?.x ?? 0) + 700, (box?.y ?? 0) + 200);
    for (let i = 0; i < 6; i += 1) { await page.mouse.wheel(300, 0); await atRest(page); }
    const asked = range(page);
    expect(asked.from, 'the pan wrote the range it loaded into the URL').toMatch(/^\d{4}-\d{2}$/);
    expect(asked.to).toMatch(/^\d{4}-\d{2}$/);
    const mark = await monthOnScreen(page);
    const place = await xOfMonth(page, mark);
    await expect.poll(() => page.evaluate('Boolean(window.history.state && window.history.state.ppRoadmap)'), { message: 'the place is in the history entry' }).toBe(true);
    const address = page.url();

    // a project link of the chart, then Back
    const link = page.locator('[data-testid^="roadmap-open-"]').first();
    const key = ((await link.getAttribute('data-testid')) ?? '').replace('roadmap-open-', '');
    await link.click();
    await expect(page.getByTestId('project-ready')).toBeAttached();
    await expect(page).toHaveURL(new RegExp(`/projects/${key}$`));
    await page.goBack();
    await atRest(page);
    expect(page.url(), 'the address with its range').toBe(address);
    expect(Math.abs((await xOfMonth(page, mark)) - place), `${mark} is where it was before the link`).toBeLessThanOrEqual(1);
    await expect(page.getByTestId(`roadmap-open-${key}`)).toBeVisible(); // the row that was opened is on screen again

    // a reload: the same range is asked for again and the chart opens at the same place
    await page.reload();
    await atRest(page);
    expect(range(page)).toEqual(asked);
    expect(Math.abs((await xOfMonth(page, mark)) - place), `${mark} is where it was before the reload`).toBeLessThanOrEqual(1);
    // ... and Today leaves the range (the default window) and puts today on screen
    await page.getByTestId('roadmap-button-today').click();
    await atRest(page);
    expect(range(page)).toEqual({ from: null, to: null });
    await expect(page.getByTestId('roadmap-today')).toBeInViewport();
  });
});

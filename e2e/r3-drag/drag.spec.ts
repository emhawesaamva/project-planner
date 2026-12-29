// R3-DRAG (OWN-D143): the bar drag beside its criteria (`e2e/p09-drag`): a holiday, Cancel, a click and a pan as before, other projects in the effect, refusals, what
// cannot be moved, and axe. The plan is built through the API on a database of its own. Today of the site is Friday 2026-12-04. Synthetic names only.
import { entryTest, expect, expectNoSeriousViolations, problem, read, visit, write, writesOf } from '../support/entry.ts';
import { DAY, bar, cancel, drag, drawn, effect, label, pull, save, strip, title } from './bars.ts';

const test = entryTest('db');
test.describe.configure({ mode: 'serial' });

const ONE = 'bar-one';
const PATH = '/roadmap?zoom=week';
interface Project { id: string; version: number; startDate: string | null }

test.beforeAll(async ({ playwright, entrySite, bearer }) => {
  const request = await playwright.request.newContext();
  const add = <T,>(path: string, body: Record<string, unknown>) => write<T>(request, entrySite, bearer, 'post', path, body);
  const blake = await add<{ id: string }>('/people', { name: 'Blake', kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }] });
  await add('/projects', { key: ONE, title: 'Bar One', startDate: '2026-12-24', lifecycle: 'active', sizeDays: 10 });
  await add('/projects', { key: 'bar-two', title: 'Bar Two', startDate: '2026-12-07', lifecycle: 'active', sizeDays: 20 });
  for (const key of [ONE, 'bar-two']) await add(`/projects/${key}/assignments`, { personId: blake.id, allocationPercent: 100 });
  await add('/projects', { key: 'bar-none', title: 'Bar None', lifecycle: 'proposed' });
  await request.dispose();
});

test.describe('The Roadmap bar drag beside its criteria (OWN-D143)', () => {
  test('OWN-D143-AC-02 [e2e] a bar jumps a holiday and the weekend after it, both ways, at each zoom by its own days; a finger moves none; the strip says the load; Cancel and Esc put the bar back and nothing is written; a bar that waits is dragged on from where it is', async ({ page, entrySite }) => {
    await visit(page, entrySite, PATH, 'roadmap-ready');
    const sent = writesOf(page);
    const before = await drawn(page, ONE);
    await pull(page, ONE, 1); // Christmas Day
    await expect(label(page)).toHaveText('Start Mon 12/28/26');
    await page.mouse.up();
    await expect(effect(page)).toContainText('Total load changes for 1 person: Blake');
    await expect(bar(page, ONE)).toHaveAttribute('data-moved-to', '2026-12-28');
    await pull(page, ONE, -3); // back over them, from where it stands
    await expect(label(page)).toHaveText('Start Thu 12/24/26');
    await page.mouse.up();
    await expect(strip(page)).toHaveCount(0); // where it was: nothing to ask
    expect(await drawn(page, ONE)).toBe(before);

    await drag(page, ONE, -9); // onto the other project of the same person
    await expect(title(page)).toHaveText('Move "Bar One" to start Tue 12/15/26');
    await expect(effect(page)).toContainText('Blake becomes over-allocated.');
    await cancel(page).click();
    await expect(strip(page)).toHaveCount(0);
    await expect(bar(page, ONE)).not.toHaveAttribute('data-moved-to');
    await expect(bar(page, ONE)).toBeFocused();
    await drag(page, ONE, 5);
    await expect(strip(page)).toBeVisible();
    await page.getByTestId('roadmap-chart').focus(); // Esc works wherever the keyboard is
    await page.keyboard.press('Escape');
    await expect(strip(page)).toHaveCount(0);
    await expect(bar(page, ONE)).not.toHaveAttribute('data-moved-to');

    // at Month zoom a day is 4 px: the same way of the pointer is four times the days
    await page.getByTestId('roadmap-button-zoom-month').click();
    await expect(page.getByTestId('roadmap-chart')).toHaveAttribute('data-zoom', 'month');
    await pull(page, ONE, 28 / DAY);
    await expect(label(page)).toHaveText('Start Thu 12/31/26');
    await page.keyboard.press('Escape');
    await page.mouse.up();

    // a finger scrolls the chart and moves no bar (OWN-D64)
    const box = await bar(page, ONE).boundingBox();
    if (!box) throw new Error('no bar');
    for (const [type, x] of [['pointerdown', 6], ['pointermove', 60], ['pointermove', 90]] as const) await bar(page, ONE).dispatchEvent(type, { pointerType: 'touch', pointerId: 7, button: 0, buttons: 1, clientX: box.x + x, clientY: box.y + 10 });
    await expect(label(page)).toHaveCount(0);
    await expect(bar(page, ONE)).not.toHaveAttribute('data-moved-to');
    expect(sent).toEqual([]);
  });

  test('OWN-D143-AC-03 [e2e] a click, also one with a small slip, still opens the project; a press beside the bar still pans; the hover card is away during a drag and while the strip asks; the bar follows the date when the chart is scrolled under it', async ({ page, entrySite }) => {
    await visit(page, entrySite, PATH, 'roadmap-ready');
    const chart = page.getByTestId('roadmap-chart');
    const card = page.getByTestId(`roadmap-card-${ONE}`);
    const box = await bar(page, ONE).boundingBox();
    if (!box) throw new Error('no bar');
    const left = await chart.evaluate((el) => el.scrollLeft);
    await page.mouse.move(box.x - 60, box.y + 12);
    await page.mouse.down();
    await page.mouse.move(box.x - 160, box.y + 12, { steps: 6 });
    await page.mouse.up();
    expect(await chart.evaluate((el) => el.scrollLeft)).toBe(left + 100);
    await expect(strip(page)).toHaveCount(0);

    await bar(page, ONE).hover({ position: { x: 20, y: 12 } });
    await expect(card).toBeVisible();
    await pull(page, ONE, 4);
    await expect(card).toHaveCount(0);
    await expect(label(page)).toHaveText('Start Mon 12/28/26');
    await chart.evaluate((el) => { el.scrollLeft += 160; }); // ten days, under a pointer that holds still
    await expect(label(page)).toHaveText('Start Thu 1/7/27');
    await page.mouse.up();
    await expect(strip(page)).toBeVisible();
    await expect(effect(page)).toHaveAttribute('data-state', 'ready');
    await expect(card).toHaveCount(0);
    await expect(bar(page, ONE)).not.toHaveAttribute('aria-describedby'); // none is on its way: a card is in the page as soon as it is due
    await page.keyboard.press('Escape');
    await expect(strip(page)).toHaveCount(0);

    const now = await bar(page, ONE).boundingBox();
    if (!now) throw new Error('no bar');
    await page.mouse.move(now.x + 40, now.y + 12);
    await page.mouse.down();
    await page.mouse.move(now.x + 42, now.y + 13);
    await page.mouse.up();
    await expect(page).toHaveURL(new RegExp(`/projects/${ONE}$`));
  });

  test('OWN-D143-AC-04 [e2e] a move the server refuses is said and the bar goes back, with Move to try again; one its dry run already refuses cannot be sent', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, PATH, 'roadmap-ready');
    const refusal = problem(422, 'validation_failed', [{ path: '/operations/0/data/startDate', code: 'project.date_invalid', message: 'Not a day of this plan: 2026-12-29.' }]);
    await page.route('**/api/v1/changes', (route) => route.fulfill(refusal));
    await drag(page, ONE, 5);
    await save(page).click();
    await expect(page.getByTestId('roadmap-move-error')).toHaveText('Not a day of this plan: 12/29/26.');
    await expect(bar(page, ONE)).not.toHaveAttribute('data-moved-to');
    expect((await read<Project>(request, entrySite, bearer, `/projects/${ONE}`)).startDate).toBe('2026-12-24');
    await page.unroute('**/api/v1/changes');
    await save(page).click();
    await expect(bar(page, ONE)).toHaveAttribute('data-start', '2026-12-29');
    await page.getByTestId('toast-button-undo').last().click();
    await expect(bar(page, ONE)).toHaveAttribute('data-start', '2026-12-24');

    await page.route('**/api/v1/changes/preview', async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as { data: Record<string, unknown> };
      Object.assign(body.data, { valid: false, impact: null, errors: [{ code: 'x', message: 'Not a day of this plan.', path: '', source: 'body' }] });
      await route.fulfill({ response, json: body });
    });
    await drag(page, ONE, 5);
    await expect(effect(page)).toHaveText('This cannot be saved: Not a day of this plan.');
    await expect(save(page)).toBeDisabled();
    await expect(cancel(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(strip(page)).toHaveCount(0);
  });

  test('OWN-D143-AC-05 [e2e] a project with no start date and a closed one cannot be moved, by mouse or by keyboard', async ({ page, entrySite }) => {
    await page.route('**/api/v1/plan/roadmap*', async (route) => { // the chart lists no closed project today; the page holds on its own
      const response = await route.fetch();
      const body = (await response.json()) as { data: { rows: { type: string; project?: { key: string; lifecycle: string } }[] } };
      for (const row of body.data.rows) if (row.project?.key === 'bar-two') row.project.lifecycle = 'complete';
      await route.fulfill({ response, json: body });
    });
    await visit(page, entrySite, PATH, 'roadmap-ready');
    await expect(bar(page, ONE)).toHaveAttribute('data-movable', ONE);
    for (const key of ['bar-none', 'bar-two']) {
      await expect(bar(page, key)).not.toHaveAttribute('data-movable');
      await bar(page, key).focus();
      await page.keyboard.press('m');
      await expect(label(page)).toHaveCount(0);
      const box = await bar(page, key).boundingBox();
      if (!box) throw new Error('no bar');
      await page.mouse.move(box.x + 5, box.y + 10);
      await page.mouse.down();
      await page.mouse.move(box.x + 5 + 3 * DAY, box.y + 10, { steps: 6 });
      await expect(page.locator('[data-moved-to]')).toHaveCount(0);
      await page.mouse.up();
      await expect(strip(page)).toHaveCount(0);
    }
  });

  test('OWN-D143-AC-06 [e2e] axe is clean with the strip open at 1440, 900 and 390 px, and the strip is whole on the screen, also when its bar is scrolled away', async ({ page, entrySite }) => {
    await visit(page, entrySite, PATH, 'roadmap-ready');
    for (const width of [1440, 900, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.reload();
      await expect(page.getByTestId('roadmap-ready')).toBeAttached();
      await bar(page, ONE).focus();
      await page.keyboard.press('m');
      await page.keyboard.press('Shift+ArrowLeft');
      await expect(label(page)).toBeVisible();
      await page.screenshot({ path: test.info().outputPath(`label-${width}.png`) });
      await page.keyboard.press('Enter');
      await expect(effect(page)).toHaveAttribute('data-state', 'ready');
      await expectNoSeriousViolations(page, `the strip at ${width} px`);
      const whole = async () => { const box = await strip(page).boundingBox(); return box !== null && box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= 900; };
      expect(await whole(), `${width} px`).toBe(true);
      await page.screenshot({ path: test.info().outputPath(`strip-${width}.png`) });
      await page.getByTestId('roadmap-chart').evaluate((el) => { el.scrollLeft += 1500; });
      await expect(strip(page)).toBeVisible();
      expect(await whole(), `scrolled, ${width} px`).toBe(true);
      await page.keyboard.press('Escape');
      await expect(strip(page)).toHaveCount(0);
    }
  });
});

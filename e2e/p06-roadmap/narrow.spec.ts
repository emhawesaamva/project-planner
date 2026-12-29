// OWN-D165: on a phone the name column of the Roadmap leaves the room to the timeline, and everything in it can still be used. The plan is built through the
// API on a database of its own; today of the site is Friday 2026-12-04. Synthetic names only.
import type { Locator, Page } from '@playwright/test';
import { entryTest, expect, expectNoSeriousViolations, visit, write } from '../support/entry.ts';

const test = entryTest('nw');
test.use({ hasTouch: true });

const LONG = 'narrow-long';
const EVENT = 'narrow-event';
const box = async (item: Locator) => { const found = await item.boundingBox(); if (!found) throw new Error('no box'); return found; };
const sideways = (page: Page) => page.locator('html').evaluate((el) => el.scrollWidth - el.clientWidth);

test('OWN-D165 [e2e] at 390 px the timeline has more than half of the chart, names keep two lines, and the People control, the page link, a mark and its menu work by touch and by keyboard; dates and marks stay in line; at 900 and 1440 px the column is 350 px', async ({ page, request, entrySite, bearer }) => {
  const post = <T = { id: string }>(path: string, body: Record<string, unknown>) => write<T>(request, entrySite, bearer, 'post', path, body);
  const group = await post('/groups', { name: 'Member programmes' });
  await post('/projects', { key: LONG, title: 'Vendor Contract Renewal', startDate: '2026-11-30', sizeDays: 30, lifecycle: 'active', groupId: group.id });
  await post('/projects', { key: EVENT, title: 'Annual Regional Conference', type: 'event', startDate: '2026-12-07', finishDate: '2026-12-11', lifecycle: 'active', groupId: group.id });
  const mark = await post(`/projects/${LONG}/milestones`, { name: 'First region', date: '2026-12-15' });

  await page.setViewportSize({ width: 390, height: 844 });
  await visit(page, entrySite, '/roadmap', 'roadmap-ready');
  const chart = page.getByTestId('roadmap-chart');
  const outer = await box(chart);
  const corner = page.locator('.gantt-corner');
  expect((await box(corner)).width).toBeLessThan(outer.width / 2);
  for (const key of [LONG, EVENT]) {
    const cell = await box(page.getByTestId(`roadmap-row-${key}`).locator('.gantt-label'));
    const title = page.getByTestId(`roadmap-label-${key}`);
    expect(await title.locator('.gantt-title').evaluate((el) => el.scrollHeight - el.clientHeight), `${key} is not cut`).toBeLessThanOrEqual(1);
    const name = await box(title);
    for (const control of [title, page.getByTestId(`roadmap-open-${key}`), page.getByTestId(`roadmap-people-${key}`)]) {
      const at = await box(control);
      expect(Math.min(at.width, at.height), key).toBeGreaterThanOrEqual(24);
      expect(at.x >= cell.x && at.x + at.width <= cell.x + cell.width && at.y >= cell.y && at.y + at.height <= cell.y + cell.height + 0.5, `${key} inside its cell`).toBe(true);
      if (control !== title) expect(at.y, `${key} under the name`).toBeGreaterThanOrEqual(name.y + name.height - 0.5);
    }
  }
  const heading = page.getByTestId(`roadmap-row-group-${group.id}`).locator('.gantt-group-name');
  expect(await heading.evaluate((el) => el.scrollHeight - el.clientHeight), 'the group name is not cut').toBeLessThanOrEqual(1);
  expect((await box(heading)).height).toBeLessThanOrEqual(32);
  // the header, the rows and the calendar behind them follow the same column
  const today = await box(page.getByTestId('roadmap-today'));
  expect(Math.abs((await box(page.getByTestId('roadmap-today-tab'))).x - today.x)).toBeLessThanOrEqual(2);
  expect(today.x).toBeGreaterThanOrEqual(outer.x + (await box(corner)).width);
  expect(today.x).toBeLessThan(outer.x + outer.width);
  for (const zoom of ['week', 'quarter', 'month']) {
    await page.getByRole('button', { name: new RegExp(`^${zoom}$`, 'i') }).tap();
    await expect(chart).toHaveAttribute('data-zoom', zoom);
    expect(await sideways(page), zoom).toBeLessThanOrEqual(0);
  }
  await expectNoSeriousViolations(page, 'the Roadmap at 390 px');

  // touch
  const people = page.getByTestId(`roadmap-people-${LONG}`);
  await people.tap();
  await expect(page.getByTestId('roadmap-people-add')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('roadmap-people-add')).toHaveCount(0);
  await page.getByTestId(`roadmap-label-${LONG}`).tap();
  await expect(page.getByTestId(`roadmap-info-${LONG}`)).toBeVisible();
  const [open, last] = [await box(page.getByTestId(`roadmap-row-${LONG}`)), await box(page.getByTestId(`roadmap-info-${LONG}`).locator('li').last())];
  expect(last.y + last.height, 'the last line of an open row is whole').toBeLessThanOrEqual(open.y + open.height + 0.5);
  await expectNoSeriousViolations(page, 'an open row at 390 px');

  // keyboard: name, page link, People, bar; then the mark and its menu
  await page.getByTestId(`roadmap-label-${LONG}`).focus();
  await page.keyboard.press('Tab');
  await expect(page.getByTestId(`roadmap-open-${LONG}`)).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(people).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('roadmap-people-add')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(people).toBeFocused();
  const diamond = page.getByTestId(`roadmap-milestone-${mark.id}`);
  await diamond.focus();
  const at = await box(diamond);
  expect(at.x >= outer.x + (await box(corner)).width && at.x + at.width <= outer.x + outer.width, 'the mark is on the visible timeline').toBe(true);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem', { name: 'Edit date…' })).toBeVisible();
  const menu = await box(page.getByRole('menu'));
  expect(menu.x >= 0 && menu.x + menu.width <= 390).toBe(true);
  await page.keyboard.press('Escape');
  await expect(diamond).toBeFocused();

  // the window is turned or widened with the page open: the column follows, and so do the dates
  for (const width of [900, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(async () => (await box(corner)).width).toBe(350);
    expect(Math.abs((await box(page.getByTestId('roadmap-today-tab'))).x - (await box(page.getByTestId('roadmap-today'))).x)).toBeLessThanOrEqual(2);
    expect(await sideways(page), `${width}`).toBeLessThanOrEqual(0);
    await expectNoSeriousViolations(page, `the Roadmap at ${width} px`);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await diamond.tap();
  await expect(page).toHaveURL(new RegExp(`/projects/${LONG}`)); // a tap on a mark opens its row, as a click does (OWN-D19)
});

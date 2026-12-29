// OWN-D173: the text filter beside a pressed pointer, a move that follows at once, and an edit that is not saved. It is also in the smoke set of the other
// browsers (`playwright.cross.config.ts`): each ends a press and a drag in its own way. Today of the site is Friday 2026-12-04. Synthetic names only.
import type { Page } from '@playwright/test';
import { entryTest, expect, read, visit, write } from '../support/entry.ts';

const test = entryTest('fb');
test.describe.configure({ mode: 'default' }); // one plan, one worker; a failure does not stop the others

interface Doc { version: number; lifecycle: string }
const edit = (page: Page, key: string, column: string, part = '') => page.getByTestId(`projects-edit-${key}-${column}${part === '' ? '' : `-${part}`}`);
const status = (page: Page, key: string) => page.getByTestId(`projects-status-${key}`);
const TABLE = '/projects?view=table';

const ids: Record<string, string> = {};
test.beforeAll(async ({ request, entrySite, bearer }) => {
  const add = async (path: string, data: Record<string, unknown>) => (await write<{ id: string }>(request, entrySite, bearer, 'post', path, data)).id;
  ids.goal = await add('/goals', { name: 'Modernise', color: '#1f6feb' });
  ids.avery = await add('/people', { name: 'Avery Able', kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }] });
  await add('/projects', { key: 'alpha', title: 'Alpha', startDate: '2026-12-07', sizeDays: 10, lifecycle: 'active', goalIds: [ids.goal] });
  await add('/projects', { key: 'beta', title: 'Beta', startDate: '2026-12-07', sizeDays: 10, lifecycle: 'active' });
  ids.work = await add('/projects/beta/assignments', { personId: ids.avery, allocationPercent: 50 });
  await add('/projects', { key: 'gym', title: 'Gym', startDate: '2026-12-07', sizeDays: 10, lifecycle: 'active' });
});

const keepEditing = async (page: Page) => {
  await page.getByTestId('dialog-unsaved-keep').click();
  await expect(page.getByTestId('dialog-unsaved')).toBeHidden(); // and it stays away: it is asked once
};

/** A cell changed and not saved; returns what was typed: another day than the stored one, which a test before may have saved. */
const change = async (page: Page) => {
  const day = (await page.getByTestId('projects-cell-alpha-start').innerText()).includes('12/8/26') ? '12/09/26' : '12/08/26';
  await edit(page, 'alpha', 'start').click();
  await edit(page, 'alpha', 'start', 'input').fill(day);
  return day;
};

test('OWN-D173-AC-12 [e2e] a form opened and changed right after a filter was typed: the filter counts when its field is left, and nobody is asked about an edit that is not left', async ({ page, entrySite, request, bearer }) => {
  const now = await read<Doc>(request, entrySite, bearer, '/projects/alpha');
  const to = now.lifecycle === 'active' ? 'paused' : 'active';
  await visit(page, entrySite, TABLE, 'projects-ready');
  // the wait of the filter ends when the test says so (set after the page is open: the fixed clock of the test sets its own timers)
  await page.evaluate('window.late = []; { const wait = window.setTimeout; window.setTimeout = (run, ms, ...rest) => (ms === 200 ? -window.late.push(run) : wait(run, ms, ...rest)); }');
  await page.getByTestId('projects-select-alpha').check();
  await page.getByTestId('filter-input-q').fill('a');
  await page.getByTestId('projects-bulkbar-edit').click();
  await page.getByTestId('projects-bulkform-lifecycle').selectOption(to);
  expect(await page.evaluate('window.late.length')).toBeGreaterThan(0);
  await page.evaluate('for (const run of window.late.splice(0)) run()');
  await expect(page).toHaveURL(/[?&]q=a(&|$)/);
  await expect(page.getByTestId('dialog-unsaved')).toBeHidden();
  await page.getByTestId('projects-bulkform-save').click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(status(page, 'alpha')).toHaveText(to === 'paused' ? 'Paused' : 'Active');
});

for (const delay of [100, 300]) {
  test(`OWN-D173-AC-13 [e2e] a button pressed for ${delay} ms right after a filter was typed is pressed: the page does not move under the pointer, and the filter counts after it`, async ({ page, entrySite }) => {
    await visit(page, entrySite, TABLE, 'projects-ready');
    await page.getByTestId('projects-select-alpha').check();
    await page.getByTestId('filter-input-q').fill('a');
    await page.getByTestId('projects-bulkbar-edit').click({ delay }); // held down as a person does
    await expect(page.getByTestId('projects-bulkform-lifecycle')).toBeVisible();
    await expect(page).toHaveURL(/[?&]q=a(&|$)/);
  });
}

test('OWN-D173-AC-13 [e2e] a link pressed right after a filter was typed opens its page, and the filter does not bring the list back', async ({ page, entrySite }) => {
  await visit(page, entrySite, TABLE, 'projects-ready');
  await page.getByTestId('filter-input-q').fill('a');
  await page.getByRole('link', { name: 'Alpha', exact: true }).click({ delay: 300 });
  await expect(page).toHaveURL(/\/projects\/alpha$/);
  await expect(page.getByTestId('filter-input-q')).toHaveCount(0);
  await expect(page).toHaveURL(/\/projects\/alpha$/);
});

test('OWN-D173-AC-14 [e2e] Clear all, a removed chip and Back in the same moment as the text: the box says what the list is filtered by', async ({ page, entrySite }) => {
  const box = page.getByTestId('filter-input-q');
  // all in one task of the page: nothing is drawn between the text and what follows it
  const typeThen = (then: string) => page.evaluate(`{
    const box = document.querySelector('[data-testid="filter-input-q"]');
    box.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(box, 'b');
    box.dispatchEvent(new Event('input', { bubbles: true }));
    box.blur();
    ${then};
  }`);
  await visit(page, entrySite, `${TABLE}&goal=${ids.goal}`, 'projects-ready');
  await typeThen(`document.querySelector('[data-testid="filter-button-clear"]').click()`);
  await expect(page).not.toHaveURL(/[?&](q|goal)=/);
  await expect(box).toHaveValue('');

  await box.fill('a');
  await expect(page).toHaveURL(/[?&]q=a(&|$)/);
  await page.getByRole('button', { name: /Text: a/ }).waitFor();
  await typeThen(`document.querySelector('[data-testid="filter-chip-q"] button, button[data-testid="filter-chip-q"]').click()`);
  await expect(page).not.toHaveURL(/[?&]q=/);
  await expect(box).toHaveValue('');

  await page.getByTestId('filter-button-lifecycle').click();
  await page.getByTestId('filter-option-lifecycle-paused').click();
  await expect(page).toHaveURL(/lifecycle=/);
  await page.keyboard.press('Escape');
  await typeThen('history.back()');
  await expect(page).not.toHaveURL(/lifecycle=|[?&]q=/);
  await expect(box).toHaveValue('');
});

test('OWN-D173-AC-14 [e2e] Clear all held by an edit that is not saved: the box keeps the filter the list has', async ({ page, entrySite }) => {
  await visit(page, entrySite, `${TABLE}&q=a`, 'projects-ready');
  await change(page);
  await page.getByTestId('filter-button-clear').click();
  await keepEditing(page);
  await expect(page).toHaveURL(/[?&]q=a(&|$)/);
  await expect(page.getByTestId('filter-input-q')).toHaveValue('a');
  await page.getByTestId('filter-button-clear').click();
  await page.getByTestId('dialog-unsaved-leave').click();
  await expect(page).not.toHaveURL(/[?&]q=/);
  await expect(page.getByTestId('filter-input-q')).toHaveValue('');
});

test('OWN-D173-AC-15 [e2e] a project link was dragged and dropped: a filter typed after it by keyboard counts', async ({ page, entrySite }) => {
  await visit(page, entrySite, '/projects?view=cards', 'projects-ready');
  const box = page.getByTestId('filter-input-q');
  await box.focus(); // the pointer is not used again after the drag
  const from = await page.getByTestId('projects-card-link-alpha').boundingBox();
  if (!from) throw new Error('the link is not on the page');
  await page.evaluate("window.drags = 0; window.addEventListener('dragstart', () => { window.drags += 1; }, true)");
  await page.mouse.move(from.x + 5, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y + 60, { steps: 5 });
  await page.mouse.up();
  expect(await page.evaluate('window.drags')).toBe(1); // the browser's own drag
  await box.focus();
  await page.keyboard.type('al');
  await page.keyboard.press('Tab');
  await expect(page).toHaveURL(/[?&]q=al(&|$)/);
});

test('OWN-D173-AC-15 [e2e] a pointer whose release was never told (outside the window) does not hold the filter back: a key or the next move of the pointer ends it', async ({ page, entrySite }) => {
  await visit(page, entrySite, TABLE, 'projects-ready');
  const box = page.getByTestId('filter-input-q');
  const pressOnly = () => page.evaluate("document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, buttons: 1 }))");
  await pressOnly();
  await box.focus();
  await page.keyboard.type('al');
  await expect(page).toHaveURL(/[?&]q=al(&|$)/);
  await box.fill('');
  await expect(page).not.toHaveURL(/[?&]q=/);
  await pressOnly();
  await box.fill('be'); // no key
  await page.mouse.move(300, 300);
  await page.mouse.move(310, 310);
  await expect(page).toHaveURL(/[?&]q=be(&|$)/);
});

test('OWN-D173-AC-16 [e2e] a filter held by an edit that is not saved, then Keep editing: it counts when its field is left after the edit is finished', async ({ page, entrySite }) => {
  await visit(page, entrySite, TABLE, 'projects-ready');
  const day = await change(page);
  const box = page.getByTestId('filter-input-q');
  await box.fill('al');
  await keepEditing(page);
  await expect(edit(page, 'alpha', 'start', 'input')).toHaveValue(day);
  await expect(page).not.toHaveURL(/[?&]q=/);
  await edit(page, 'alpha', 'start', 'save').click();
  await expect(edit(page, 'alpha', 'start', 'input')).toHaveCount(0);
  await expect(box).toHaveValue('al');
  await box.focus();
  await page.keyboard.press('Tab');
  await expect(page).toHaveURL(/[?&]q=al(&|$)/);
  await expect(page.getByRole('link', { name: 'Gym', exact: true })).toHaveCount(0);
});

test('OWN-D173-AC-16 [e2e] the same on Load, with an allocation that is not saved in the drawer', async ({ page, entrySite }) => {
  await visit(page, entrySite, '/people', 'load-ready');
  await page.getByTestId(`load-cell-${ids.avery}-2026-12`).click();
  await page.getByTestId(`load-allocation-${ids.work}`).click();
  const allocation = page.getByTestId(`load-allocation-${ids.work}-input`);
  await allocation.fill('40');
  const box = page.getByTestId('filter-input-q');
  await box.fill('al');
  await keepEditing(page);
  await expect(allocation).toHaveValue('40');
  await page.getByTestId(`load-allocation-${ids.work}-save`).click();
  await expect(allocation).toHaveCount(0);
  await box.focus();
  await page.keyboard.press('Tab');
  await expect(page).toHaveURL(/[?&]q=al(&|$)/);
});

test('OWN-D173-AC-17 [e2e] a link pressed right after a filter was typed beside an edit that is not saved: Discard opens the page of the link', async ({ page, entrySite }) => {
  await visit(page, entrySite, TABLE, 'projects-ready');
  await change(page);
  await page.getByTestId('filter-input-q').fill('b');
  await page.getByRole('link', { name: 'Beta', exact: true }).click();
  await page.getByTestId('dialog-unsaved-leave').click();
  await expect(page).toHaveURL(/\/projects\/beta$/);
  await expect(page.getByTestId('project-ready')).toBeAttached();
  await expect(page).toHaveURL(/\/projects\/beta$/);
});

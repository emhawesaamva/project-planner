// OWN-D125 (the Entry clause of P06-AC-12): the writes of the action menu of a Roadmap mark. The plan is built through the API on a database of its
// own; the page does every write under test, by keyboard. Today of the site is Friday 2026-12-04. Synthetic names only.
import type { Page } from '@playwright/test';
import { entryTest, expect, read, write, visit, writesOf, asRole, expectNoSeriousViolations, discardEdit } from '../support/entry.ts';

const test = entryTest('mk');
test.describe.configure({ mode: 'serial' });

const KEY = 'mark-main';
const PATH = `/roadmap?open=${KEY}`;
interface Row { id: string; version: number; name: string; date: string | null; status: string; doneWhen: string | null; deadlineType: string | null }
type Request = Parameters<typeof read>[0];
type Site = Parameters<typeof read>[1];

const rows = (request: Request, site: Site, bearer: string) => read<Row[]>(request, site, bearer, `/projects/${KEY}/milestones`);
const named = async (request: Request, site: Site, bearer: string, name: string): Promise<Row> => (await rows(request, site, bearer)).find((row) => row.name === name) as Row;
const diamond = (page: Page, row: Row) => page.getByTestId(`roadmap-milestone-${row.id}`);
const flag = (page: Page, row: Row) => page.getByTestId(`roadmap-deadline-${row.id}`);
const dialog = (page: Page) => page.getByTestId('dialog-mark-form');
const field = (page: Page, name: string) => page.getByTestId(`roadmap-markform-${name}`);

/** Enter on the focused mark, then the arrow keys and Enter to the item. */
async function choose(page: Page, mark: ReturnType<typeof diamond>, item: string): Promise<void> {
  await mark.focus();
  await page.keyboard.press('Enter');
  const wanted = page.getByRole('menuitem', { name: item });
  await expect(page.getByRole('menuitem', { name: 'Open' })).toBeFocused();
  for (let i = 0; i < 3 && !(await wanted.evaluate((el) => el.matches(':focus'))); i += 1) await page.keyboard.press('ArrowDown');
  await expect(wanted).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menu')).toHaveCount(0);
}

const inView = (page: Page, mark: ReturnType<typeof diamond>) => expect.poll(async () => {
  const box = await mark.boundingBox();
  const chart = await page.getByTestId('roadmap-chart').boundingBox();
  return box !== null && chart !== null && box.x >= chart.x + 350 && box.x + box.width <= chart.x + chart.width;
}).toBe(true);

/** R3-FLUENT (UI-706): a milestone with an open task asks first; Mark done in the dialog writes. */
async function markDone(page: Page, mark: ReturnType<typeof diamond>): Promise<void> {
  await choose(page, mark, 'Mark done');
  await expect(page.getByTestId('dialog-followups')).toBeVisible();
  await page.getByTestId('project-followups-save').click();
}

test.describe('The action menu of a Roadmap mark (OWN-D125)', () => {
  test('OWN-D125-AC-02 [e2e] Edit date… changes the date alone in one write with If-Match, the chart is read again, and the keyboard is back on the mark at its new place; typing in the form does not zoom or pan the chart', async ({ page, request, entrySite, bearer }) => {
    const post = <T,>(path: string, body: Record<string, unknown>) => write<T>(request, entrySite, bearer, 'post', path, body);
    const person = await post<{ id: string }>('/people', { name: 'Mark Menu', kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }] });
    await post('/projects', { key: KEY, title: 'Mark Main', startDate: '2026-12-07', lifecycle: 'active' });
    await post(`/projects/${KEY}/assignments`, { personId: person.id, allocationPercent: 100 });
    const design = await post<Row>(`/projects/${KEY}/milestones`, { name: 'Design agreed', date: '2026-12-16', doneWhen: 'The board has signed it.' });
    const build = await post<Row>(`/projects/${KEY}/milestones`, { name: 'Build' }); // no date: calculated from its task
    await post(`/projects/${KEY}/tasks`, { name: 'Plan it', milestoneId: design.id, effortDays: 3 });
    await post(`/projects/${KEY}/tasks`, { name: 'Make it', milestoneId: build.id, effortDays: 5 });
    await post(`/projects/${KEY}/milestones`, { kind: 'deadline', name: 'Contract ends', date: '2027-03-31', deadlineType: 'hard' });

    await visit(page, entrySite, PATH, 'roadmap-ready');
    const chart = page.getByTestId('roadmap-chart');
    const sent = writesOf(page);
    const mark = diamond(page, design);
    await choose(page, mark, 'Edit date…');
    await expect(page.getByRole('dialog', { name: 'Edit date of Design agreed' })).toBeVisible();
    await expect(field(page, 'date')).toBeFocused();
    await expect(field(page, 'date')).toHaveValue('12/16/26');
    const left = await chart.evaluate((el) => el.scrollLeft);
    await field(page, 'date').press('ControlOrMeta+a');
    await page.keyboard.type('+1w'); // the chart zooms on + when it has the keyboard
    await expect(field(page, 'note-date')).toHaveText('Wed 12/23/26');
    await expect(chart).toHaveAttribute('data-zoom', 'month');
    expect(await chart.evaluate((el) => el.scrollLeft)).toBe(left);
    await page.keyboard.press('Enter');
    await expect(dialog(page)).toBeHidden();
    await expect(page.getByTestId('toast-milestone')).toContainText('Milestone "Design agreed" saved.');
    await expect(mark).toHaveAttribute('data-date', '2026-12-23');
    await expect(mark).toBeFocused();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: 'PATCH', path: `/milestones/${design.id}`, body: { date: '2026-12-23' } });
    expect(sent[0]?.ifMatch).toMatch(/^"\d+"$/);
    expect((await named(request, entrySite, bearer, 'Design agreed')).doneWhen).toBe('The board has signed it.');

    // far to the right, still in the loaded months: the chart follows the mark
    await choose(page, mark, 'Edit date…');
    await field(page, 'date').fill('10/15/27');
    await page.keyboard.press('Enter');
    await expect(mark).toHaveAttribute('data-date', '2027-10-15');
    await expect(mark).toBeFocused();
    await inView(page, mark);

    // out of the loaded months: the mark is gone, the keyboard is on its project
    await choose(page, mark, 'Edit date…');
    await field(page, 'date').fill('10/16/28');
    await page.keyboard.press('Enter');
    await expect(dialog(page)).toBeHidden();
    await expect(mark).toHaveCount(0);
    await expect(page.getByTestId(`roadmap-label-${KEY}`)).toBeFocused();
    const now = await named(request, entrySite, bearer, 'Design agreed');
    await write(request, entrySite, bearer, 'patch', `/milestones/${now.id}`, { date: '2026-12-16' }, now.version);
  });

  test('OWN-D125-AC-02 [e2e] a calculated milestone: the form says so and is empty, a date pins it, Unpin lets it go; saving with nothing changed sends nothing', async ({ page, request, entrySite, bearer }) => {
    const build = await named(request, entrySite, bearer, 'Build');
    await visit(page, entrySite, PATH, 'roadmap-ready');
    const sent = writesOf(page);
    const mark = diamond(page, build);
    await expect(mark).toHaveAttribute('data-calculated', 'true');
    await choose(page, mark, 'Edit date…');
    await expect(field(page, 'date')).toHaveValue('');
    await expect(dialog(page)).toContainText(/No date entered\. Calculated from the tasks: \d+\/\d+\/26\. A date entered here pins it\./);
    await expect(field(page, 'unpin')).toHaveCount(0);
    await page.keyboard.press('Enter');
    await expect(dialog(page)).toBeHidden();
    await expect(mark).toBeFocused();
    expect(sent).toEqual([]);

    await choose(page, mark, 'Edit date…');
    await page.keyboard.type('1/20/27');
    await page.keyboard.press('Enter');
    await expect(mark).toHaveAttribute('data-date', '2027-01-20');
    await expect(mark).not.toHaveAttribute('data-calculated');
    await expect(mark).toBeFocused();

    await choose(page, mark, 'Edit date…');
    await field(page, 'unpin').click();
    await expect(field(page, 'date')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(mark).toHaveAttribute('data-calculated', 'true');
    await expect(mark).toBeFocused();
    expect(sent.map((one) => one.body)).toEqual([{ date: '2027-01-20' }, { date: null }]);
  });

  test('OWN-D125-AC-03 [e2e] Mark done and Mark upcoming are one status write each and the mark follows; a calculated milestone marked done is dated and says so; focus stays on the mark', async ({ page, request, entrySite, bearer }) => {
    const design = await named(request, entrySite, bearer, 'Design agreed');
    const build = await named(request, entrySite, bearer, 'Build');
    await visit(page, entrySite, PATH, 'roadmap-ready');
    const sent = writesOf(page);
    const mark = diamond(page, design);
    await markDone(page, mark);
    await expect(mark).toHaveAttribute('data-state', 'done');
    await expect(mark).toHaveAttribute('aria-label', /, done, opens its row on the project page$/);
    await expect(mark).toBeFocused();
    await choose(page, mark, 'Mark upcoming');
    await expect(mark).toHaveAttribute('data-state', 'open');
    await expect(mark).toBeFocused();
    expect(sent.map(({ method, path }) => `${method} ${path}`)).toEqual(['POST /changes', `POST /milestones/${design.id}/status`]);
    const operations = (sent[0]?.body as { operations: { expectedVersion: number }[] }).operations;
    expect(operations).toMatchObject([{ op: 'update', entity: 'milestones', id: design.id, data: { status: 'done' } }]);
    expect(sent[1]?.body).toEqual({ status: 'upcoming' });
    expect(sent[1]?.ifMatch).toBe(`"${(operations[0]?.expectedVersion ?? 0) + 1}"`); // the second carries the version the chart read after the first

    await markDone(page, diamond(page, build));
    await expect(page.getByTestId('toast-milestone-done')).toContainText(/Milestone "Build" marked done\. Its date is set to \d+\/\d+\/\d+\./);
    await expect(diamond(page, build)).toHaveAttribute('data-state', 'done');
    await expect(diamond(page, build)).toBeFocused();
    await expect(diamond(page, build)).not.toHaveAttribute('data-calculated');
  });

  test('OWN-D125-AC-04 [e2e] Edit deadline… opens the form of the deadline with the warning chip; the changed fields are one write; a changed form asks before Esc drops it', async ({ page, request, entrySite, bearer }) => {
    const contract = await named(request, entrySite, bearer, 'Contract ends');
    await visit(page, entrySite, PATH, 'roadmap-ready');
    const sent = writesOf(page);
    const mark = flag(page, contract);
    await choose(page, mark, 'Edit deadline…');
    await expect(page.getByRole('dialog', { name: 'Edit deadline' })).toBeVisible();
    await expect(field(page, 'warning')).toHaveText('Changing a real deadline');
    await expect(field(page, 'name')).toHaveValue('Contract ends');
    await expect(field(page, 'deadlineType')).toHaveValue('hard');
    await field(page, 'date').fill('');
    await page.keyboard.press('Enter');
    await expect(field(page, 'error-date')).toHaveText('Enter the date of the deadline.');
    await page.keyboard.press('Escape');
    await discardEdit(page);
    await expect(dialog(page)).toBeHidden();
    await expect(mark).toBeFocused();
    expect(sent).toEqual([]);

    await choose(page, mark, 'Edit deadline…');
    await field(page, 'date').fill('4/30/27');
    await field(page, 'deadlineType').selectOption('soft');
    await field(page, 'save').click();
    await expect(page.getByTestId('toast-milestone')).toContainText('Deadline "Contract ends" saved.');
    await expect(mark).toHaveAttribute('data-date', '2027-04-30');
    await expect(mark).toHaveAttribute('data-type', 'soft');
    await expect(mark).toBeFocused();
    expect(sent.map(({ method, path, body }) => ({ method, path, body }))).toEqual([{ method: 'PATCH', path: `/milestones/${contract.id}`, body: { date: '2027-04-30', deadlineType: 'soft' } }]);
  });

  test('OWN-D125-AC-05 [e2e] a version conflict overwrites nothing: the form says so and keeps what was typed, Cancel shows theirs and a second Save keeps mine; marking done says so in its dialog and the next try has the new version', async ({ page, request, entrySite, bearer }) => {
    const change = async (body: Record<string, unknown>) => { const now = await named(request, entrySite, bearer, 'Design agreed'); await write(request, entrySite, bearer, 'patch', `/milestones/${now.id}`, body, now.version); };
    const design = await named(request, entrySite, bearer, 'Design agreed');
    await visit(page, entrySite, PATH, 'roadmap-ready');
    const mark = diamond(page, design);
    await choose(page, mark, 'Edit date…');
    await change({ date: '2026-12-18' });
    await field(page, 'date').fill('12/21/26');
    await page.keyboard.press('Enter');
    await expect(field(page, 'error')).toHaveText('Someone changed this since you opened it. Save again to keep your values, or Cancel to see theirs.');
    await expect(field(page, 'date')).toHaveValue('12/21/26');
    expect((await named(request, entrySite, bearer, 'Design agreed')).date).toBe('2026-12-18');
    await page.keyboard.press('Escape');
    await discardEdit(page);
    await expect(mark).toHaveAttribute('data-date', '2026-12-18'); // read again
    await expect(mark).toBeFocused();

    await choose(page, mark, 'Edit date…');
    await change({ date: '2026-12-17' });
    await field(page, 'date').fill('12/21/26');
    await page.keyboard.press('Enter');
    await expect(field(page, 'error')).toBeVisible();
    await expect(mark).toHaveAttribute('data-date', '2026-12-17'); // the chart under the form was read again
    await field(page, 'date').press('Enter');
    await expect(dialog(page)).toBeHidden();
    await expect(mark).toHaveAttribute('data-date', '2026-12-21');
    await expect(mark).toBeFocused();

    // moved by someone else to a day the chart does not hold: Save again still keeps mine
    await choose(page, mark, 'Edit date…');
    await change({ date: '2028-10-16' });
    await field(page, 'date').fill('12/23/26');
    await page.keyboard.press('Enter');
    await expect(field(page, 'error')).toBeVisible();
    await expect(mark).toHaveCount(0);
    await field(page, 'date').press('Enter');
    await expect(dialog(page)).toBeHidden();
    await expect(mark).toHaveAttribute('data-date', '2026-12-23');

    await change({ date: '2026-12-22' });
    await markDone(page, mark);
    await expect(page.getByTestId('project-followups-error')).toHaveText('Someone changed this since you opened it. Save again to keep your values, or Cancel to see theirs.');
    await expect(mark).toHaveAttribute('data-date', '2026-12-22');
    await expect(mark).toHaveAttribute('data-state', 'open');
    await page.getByTestId('project-followups-save').click();
    await expect(mark).toHaveAttribute('data-state', 'done');
    await expect(mark).toBeFocused();
    await expect(page.getByTestId('roadmap-mark-error')).toHaveCount(0);
  });

  test('OWN-D125-AC-06 [e2e] the menu leaves by Tab from the mark and by a press outside, which writes nothing; a click on a mark follows its link; a held Enter chooses nothing', async ({ page, request, entrySite, bearer }) => {
    const design = await named(request, entrySite, bearer, 'Design agreed');
    const contract = await named(request, entrySite, bearer, 'Contract ends');
    await visit(page, entrySite, PATH, 'roadmap-ready');
    const sent = writesOf(page);
    const menu = page.getByRole('menu');
    await flag(page, contract).focus();
    await page.keyboard.press('Tab');
    const next = await page.locator(':focus').getAttribute('data-testid');
    await flag(page, contract).focus();
    await page.keyboard.down('Enter');
    await page.keyboard.down('Enter'); // the key repeats
    await page.keyboard.up('Enter');
    await expect(menu).toBeVisible();
    await expect(page).toHaveURL(/\/roadmap/);
    await page.keyboard.press('Tab');
    await expect(menu).toHaveCount(0);
    await expect(page.locator(':focus')).toHaveAttribute('data-testid', next ?? '');
    await flag(page, contract).focus();
    await page.keyboard.press('Enter');
    await expect(menu).toBeVisible();
    await page.getByTestId('roadmap-header').click({ position: { x: 20, y: 20 } });
    await expect(menu).toHaveCount(0);
    await asRole(page, 'viewer');
    await page.reload();
    await expect(page.getByTestId('roadmap-ready')).toBeAttached();
    await diamond(page, design).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menuitem')).toHaveText(['Open']);
    await page.keyboard.press('Escape');
    await diamond(page, design).click();
    await expect(page).toHaveURL(new RegExp(`/projects/${KEY}#project-row-milestone-${design.id}$`));
    expect(sent).toEqual([]);
  });

  test('OWN-D125-AC-07 [e2e] axe is clean with the menu and with each form open at 1440, 900 and 390 px, and the menu is whole on the screen', async ({ page, request, entrySite, bearer }) => {
    const design = await named(request, entrySite, bearer, 'Design agreed');
    const contract = await named(request, entrySite, bearer, 'Contract ends');
    await visit(page, entrySite, PATH, 'roadmap-ready');
    for (const width of [1440, 900, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await diamond(page, design).focus();
      await page.keyboard.press('Enter');
      const box = await page.getByRole('menu').boundingBox();
      expect(box !== null && box.x >= 0 && box.x + box.width <= width && box.y + box.height <= 900, `${width}`).toBe(true);
      await expectNoSeriousViolations(page, `the mark menu at ${width}`);
      await page.keyboard.press('Escape');
      for (const [mark, item] of [[diamond(page, design), 'Edit date…'], [flag(page, contract), 'Edit deadline…']] as const) {
        await choose(page, mark, item);
        await expectNoSeriousViolations(page, `${item} at ${width}`);
        await page.keyboard.press('Escape');
        await expect(dialog(page)).toBeHidden();
      }
    }
  });
});

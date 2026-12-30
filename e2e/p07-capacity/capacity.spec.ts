// OWN-D132 (R2-PEOPLE): a person's capacity is edited from their row on Workload, with the server's preview while the dialog is open (OWN-D123, OWN-D124).
// The plan fixture on a database of its own. Today of the site is Friday 2026-12-04. The figures are those of apps/api/test/p07/availability-impact.test.ts.
import { MongoClient } from 'mongodb';
import type { Page } from '@playwright/test';
import { MONGO_URI } from '../support/api-process.ts';
import { asRole, discardEdit, expect, expectNoSeriousViolations, read, visit, writesOf } from '../support/entry.ts';
import { personNamed, planTest, setCapacity } from './plan-site.ts';
import type { Person, Row } from './plan-site.ts';

const test = planTest('cp');
test.describe.configure({ mode: 'serial' });

interface Load { months: { ym: string }[]; rows: { personId: string; allocated: number[] }[] }
interface Change { personId: string; ym: string; before: number; after: number }
const PREVIEW = 'person-capacityform-preview';
const LINE = 'Load: Avery Feb 27 47% → 50%, Blake Feb 27 19% → 20%, Avery Mar 27 0% → 6%, Blake Mar 27 0% → 2%.';
let avery: Person;
let blake: Person;
let start: Row[];

const cell = (page: Page, person: Person, ym: string) => page.getByTestId(`load-cell-${person.id}-${ym}`);
const openFor = async (page: Page, person: Person) => {
  await page.getByTestId(`load-button-capacity-${person.id}`).click();
  await expect(page.getByTestId('person-capacityform')).toBeVisible();
};
/** Adds the row 60% from 2027-01-15 in the open dialog. */
const addRow = async (page: Page, from = '1/15/27', percent = '60') => {
  const at = await page.locator('[data-testid^="person-capacityform-row-"]').count();
  await page.getByTestId('person-capacityform-add').click();
  await expect(page.getByTestId(`person-capacityform-from-${at}`)).toBeFocused();
  await page.keyboard.type(from);
  await page.getByTestId(`person-capacityform-percent-${at}`).fill(percent);
};

test.beforeAll(async ({ request, planSite, bearer }) => {
  avery = await personNamed(request, planSite, bearer, 'Avery');
  blake = await personNamed(request, planSite, bearer, 'Blake');
  start = avery.capacity;
});
test.beforeEach(async ({ request, planSite, bearer }) => { await setCapacity(request, planSite, bearer, avery.id, start); });

test.describe('Capacity on Workload (OWN-D132)', () => {
  test('owner 2026-12-30 [e2e] a note from before the text rule: the dialog says, once a row differs, that it loses its hidden characters with the save, and it does', async ({ page, request, planSite, bearer }) => {
    await setCapacity(request, planSite, bearer, avery.id, [{ from: null, percent: 80, note: 'Agreed' }]);
    const client = await new MongoClient(MONGO_URI, { serverSelectionTimeoutMS: 5_000 }).connect(); // no request can store such a text any more
    try {
      await client.db(planSite.api.dbName).collection('people').updateOne({ _id: avery.id as never }, { $set: { 'capacity.0.note': 'Agr\u0085eed' } });
    } finally { await client.close(); }
    await visit(page, planSite, '/workload', 'load-ready');
    await openFor(page, avery);
    const cut = page.getByTestId('person-capacityform-cut');
    await expect(page.getByTestId('person-capacityform-percent-0')).toHaveValue('80');
    await expect(cut).toHaveCount(0);
    await addRow(page);
    await expect(cut).toHaveText('Hidden characters that cannot be saved are left out of the note of the row from the start. Every character you can see stays.');
    await expectNoSeriousViolations(page, 'the capacity dialog with the line about hidden characters');
    await page.getByTestId('person-capacityform-save').click();
    await expect(page.getByTestId('toast-capacity')).toBeVisible();
    expect((await personNamed(request, planSite, bearer, 'Avery')).capacity.map((row) => [row.from, row.percent, row.note])).toEqual([[null, 80, 'Agreed'], ['2027-01-15', 60, null]]);
  });

  test('P07-AC-06 [e2e] "Capacity…" on the row header: 60 from 2027-01-15 for Avery shows within 1 s the End date and the load that move, and the new figures in the cells, before anything is saved; the saved figures equal the preview', async ({ page, request, planSite, bearer }) => {
    await visit(page, planSite, '/workload', 'load-ready');
    const sent = writesOf(page);
    const answers: { finishChanges: { projectKey: string; before: string; after: string }[]; load: { changedCells: Change[] } }[] = [];
    page.on('response', async (response) => {
      if (response.url().endsWith('/changes/preview') && response.ok()) answers.push(((await response.json()) as { data: { impact: (typeof answers)[number] } }).data.impact);
    });
    const button = page.getByTestId(`load-button-capacity-${avery.id}`);
    await expect(button).toHaveText('Capacity…');
    await openFor(page, avery);
    await expect(page.getByRole('dialog', { name: 'Capacity of Avery' })).toBeVisible();
    await addRow(page);
    await expect(page.getByTestId(PREVIEW)).toContainText(LINE, { timeout: 1000 });
    const moved = answers.at(-1)?.finishChanges ?? [];
    expect(moved.map((change) => [change.projectKey, change.after])).toEqual([['alpha-upgrade', '2027-03-03']]);
    await expect(page.getByTestId(PREVIEW)).toContainText('alpha-upgrade End date 2/25/27 → 3/3/27.');
    await expect(cell(page, avery, '2027-02')).toHaveText('50%');
    await expect(cell(page, avery, '2027-02')).toHaveAttribute('data-preview', 'true');
    await expect(cell(page, avery, '2027-03')).toHaveText('6%');
    await expect(cell(page, avery, '2027-03')).toHaveAttribute('aria-label', 'Avery, Mar 27: 6% allocated after the change, no assignment now');
    await expect(cell(page, avery, '2027-01')).not.toHaveAttribute('data-preview', 'true');
    await expectNoSeriousViolations(page, 'the Capacity dialog on Workload');
    expect(sent).toEqual([]);

    await page.getByTestId('person-capacityform-save').click();
    await expect(page.getByTestId('dialog-capacity')).toBeHidden();
    await expect(page.getByTestId('toast-capacity')).toHaveText(/^Capacity of Avery saved\./);
    await expect(button).toBeFocused();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: 'PUT', path: `/people/${avery.id}/capacity`, ifMatch: expect.stringMatching(/^"\d+"$/) });
    expect(JSON.stringify(sent[0]?.body)).not.toContain('reason');
    await expect(cell(page, avery, '2027-02')).toHaveText('50%');
    await expect(page.locator('[data-preview="true"]')).toHaveCount(0);
    const load = await read<Load>(request, planSite, bearer, '/plan/load');
    const cells = answers.at(-1)?.load.changedCells ?? [];
    expect(cells).toHaveLength(4);
    for (const change of cells) {
      const saved = load.rows.find((row) => row.personId === change.personId)?.allocated[load.months.findIndex((month) => month.ym === change.ym)];
      expect(saved, `${change.personId} ${change.ym}`).toBeCloseTo(change.after, 9);
    }
  });

  test('S07-1 [e2e] the row 2027-01-15, 60 for Avery saved on Workload: February reads 50% and March 6%, Blake\'s February 20%, and Team agrees', async ({ page, planSite }) => {
    await visit(page, planSite, '/workload', 'load-ready');
    await expect(cell(page, avery, '2027-02')).toHaveText('47%');
    await openFor(page, avery);
    await addRow(page);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('dialog-capacity')).toBeHidden();
    await expect(cell(page, avery, '2027-02')).toHaveText('50%');
    await expect(cell(page, avery, '2027-03')).toHaveText('6%');
    await expect(cell(page, blake, '2027-02')).toHaveText('20%');
    await page.getByTestId('nav-link-team').click();
    await expect(page.getByTestId(`team-person-${avery.id}-changes`)).toContainText('From 1/15/27: 60%');
  });

  test('S07-2 [e2e] 120 and a non-number show the message of capacity.percent_range and save nothing; 0 saves', async ({ page, request, planSite, bearer }) => {
    await visit(page, planSite, '/workload', 'load-ready');
    const sent = writesOf(page);
    await openFor(page, avery);
    await addRow(page, '9/1/27', '120');
    const at = start.length;
    for (const wrong of ['120', 'half']) {
      await page.getByTestId(`person-capacityform-percent-${at}`).fill(wrong);
      await page.getByTestId('person-capacityform-save').click();
      await expect(page.getByTestId(`person-capacityform-error-percent-${at}`)).toHaveText('Capacity must be from 0 to 100.');
      await expect(page.getByTestId(`person-capacityform-percent-${at}`)).toBeFocused();
      await expect(page.getByTestId(PREVIEW)).toHaveText('');
    }
    expect(sent).toEqual([]);
    await page.getByTestId(`person-capacityform-percent-${at}`).fill('0');
    await expect(page.getByTestId(`person-capacityform-error-percent-${at}`)).toHaveCount(0);
    await page.getByTestId('person-capacityform-save').click();
    await expect(page.getByTestId('dialog-capacity')).toBeHidden();
    expect((await read<Person>(request, planSite, bearer, `/people/${avery.id}`)).capacity.at(-1)).toEqual({ from: '2027-09-01', percent: 0, note: null });
  });

  test('S07-5 [e2e] two contexts on one person\'s capacity: the second save is refused, the dialog keeps its rows and shows theirs, and Save again keeps mine', async ({ page, request, planSite, bearer }) => {
    await visit(page, planSite, '/workload', 'load-ready');
    await openFor(page, avery);
    await addRow(page);
    await setCapacity(request, planSite, bearer, avery.id, [...start, { from: '2027-06-01', percent: 40, note: null }]);
    await page.getByTestId('person-capacityform-save').click();
    const error = page.getByTestId('person-capacityform-error');
    await expect(error).toContainText('Someone changed this since you opened it. Save again to keep your values, or Cancel to see theirs.');
    await expect(error).toContainText('From 6/1/27: 40%');
    await expect(page.getByTestId(`person-capacityform-percent-${start.length}`)).toHaveValue('60');
    await expect(page.getByTestId('person-capacityform-save')).toBeEnabled();
    await page.getByTestId('person-capacityform-save').click();
    await expect(page.getByTestId('dialog-capacity')).toBeHidden();
    expect((await read<Person>(request, planSite, bearer, `/people/${avery.id}`)).capacity).toEqual([...start, { from: '2027-01-15', percent: 60, note: null }]);
  });

  test('OWN-D132-AC-02 [e2e] with other months on screen the dialog says which months the load preview covers; a table filtered by project keeps its own figures', async ({ page, planSite }) => {
    await visit(page, planSite, '/workload?from=2027-03&to=2028-02', 'load-ready');
    await openFor(page, avery);
    await addRow(page);
    await expect(page.getByTestId(PREVIEW)).toContainText('The load preview covers Dec 26 to Nov 27 only.');
    await expect(cell(page, avery, '2027-03')).toHaveText('6%');
    await page.getByTestId('person-capacityform-cancel').click();
    await discardEdit(page);
    await expect(page.locator('[data-preview="true"]')).toHaveCount(0);
    await expect(cell(page, avery, '2027-03')).toHaveText('—');

    await visit(page, planSite, '/workload?q=alpha', 'load-ready');
    await openFor(page, avery);
    await addRow(page);
    await expect(page.getByTestId(PREVIEW)).toContainText('The table is filtered by project, so it does not show the new figures.');
    await expect(page.locator('[data-preview="true"]')).toHaveCount(0);
  });

  test('OWN-D132-AC-03 [e2e] by keyboard: Esc on a changed dialog asks first, Keep editing goes back to the field, a row left is put in date order, and deleting the added row leaves nothing to save', async ({ page, planSite }) => {
    await visit(page, planSite, '/workload', 'load-ready');
    const sent = writesOf(page);
    await page.getByTestId(`load-button-capacity-${avery.id}`).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('person-capacityform-from-0')).toBeFocused();
    await addRow(page, '9/1/27', '50');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('dialog-unsaved')).toBeVisible();
    await page.getByTestId('dialog-unsaved-keep').click();
    const last = start.length;
    await expect(page.getByTestId(`person-capacityform-percent-${last}`)).toBeFocused();
    await addRow(page, '2027-02-01', '70');
    await page.getByTestId('person-capacityform-save').focus(); // the row is left: it moves above the later one and its date reads as the others
    await expect(page.getByTestId(`person-capacityform-from-${last}`)).toHaveValue('2/1/27');
    await expect(page.getByTestId(`person-capacityform-from-${last + 1}`)).toHaveValue('9/1/27');
    await page.getByTestId(`person-capacityform-delete-${last}`).click();
    await expect(page.getByTestId('person-capacityform-add')).toBeFocused();
    await page.getByTestId(`person-capacityform-delete-${last}`).click();
    await page.keyboard.press('Escape'); // as it was opened: no question
    await expect(page.getByTestId('dialog-capacity')).toBeHidden();
    await expect(page.getByTestId('dialog-unsaved')).toBeHidden();
    await expect(page.getByTestId(`load-button-capacity-${avery.id}`)).toBeFocused();
    expect(sent).toEqual([]);
  });

  test('OWN-D132-AC-08 [e2e] going from a row whose date was changed to another row keeps the keyboard in the field chosen, by click and by Shift+Tab, and Delete on another row works at the first click', async ({ page, planSite }) => {
    await visit(page, planSite, '/workload', 'load-ready');
    await openFor(page, avery);
    const n = start.length;
    const from = (index: number) => page.getByTestId(`person-capacityform-from-${index}`);
    const percent = (index: number) => page.getByTestId(`person-capacityform-percent-${index}`);
    await addRow(page, '9/1/27', '50');
    await addRow(page, '2/1/27', '70'); // earlier than the row above it
    await percent(n).click();
    await expect(from(n)).toHaveValue('2/1/27');
    await expect(percent(n + 1)).toBeFocused(); // the 50% row, one place lower now
    await expect(percent(n + 1)).toHaveValue('50');

    await from(n + 1).fill('1/4/27'); // the last row becomes the earlier one again
    await page.keyboard.press('Shift+Tab');
    await expect(from(n)).toHaveValue('1/4/27');
    await expect(page.getByTestId(`person-capacityform-delete-${n + 1}`)).toBeFocused(); // of the 70% row
    await expect(percent(n + 1)).toHaveValue('70');

    await from(n + 1).fill('12/7/26');
    await page.getByTestId(`person-capacityform-delete-${n}`).click();
    await expect(page.locator('[data-testid^="person-capacityform-row-"]')).toHaveCount(n + 1);
    await expect(from(n)).toHaveValue('12/7/26');
    await expect(percent(n)).toHaveValue('70');
    await page.keyboard.press('Escape');
    await discardEdit(page);
  });

  test('OWN-D132-AC-04 [e2e] a contributor and a viewer see no Capacity action on Workload; the dialog fits a phone with no axe violation', async ({ page, planSite }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await visit(page, planSite, '/workload', 'load-ready');
    await openFor(page, avery);
    await addRow(page);
    await expectNoSeriousViolations(page, 'the Capacity dialog on a phone');
    expect(await page.getByTestId('dialog-capacity').evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await page.keyboard.press('Escape');
    await discardEdit(page);
    for (const role of ['contributor', 'viewer']) {
      await asRole(page, role);
      await visit(page, planSite, '/workload', 'load-ready');
      await expect(page.getByRole('button', { name: /^Capacity…/ })).toHaveCount(0);
    }
  });
});

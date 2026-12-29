// R2-DEPS (OWN-D127): the writes of the Dependencies screen: Resolve (button and `v`), needed by and owner, on the synthetic `plan` fixture in a database of
// its own. Today of the site is Friday 2026-12-04. The page does every write under test; `beforeEach` puts the dependencies back through the API.
// P08-AC-12 is the owner's own check and has no test. Synthetic names only.
import { MongoClient } from 'mongodb';
import type { APIRequestContext, Page } from '@playwright/test';
import { entryTest, expect, read, write, visit, writesOf, asRole, expectNoSeriousViolations } from '../support/entry.ts';
import type { Site } from '../support/entry.ts';
import { MONGO_URI } from '../support/api-process.ts';
import { loadFixture } from '../../fixtures/synthetic/loader.ts';

const test = entryTest('dt');
test.describe.configure({ mode: 'serial' });

interface Row { dependencyId: string; dependencyVersion: number; projectKey: string; projectTitle: string }
interface Group { key: string; name: string; state: string; need: string | null; owners: string[]; rows: Row[] }
interface Tracker { groups: Group[]; counts: Record<string, number> }
interface Stored { id: string; version: number; status: string; resolvedOn: string | null; needBy: string | null; ownerId: string | null; ownerText: string | null }
interface Changes { operations: { op: string; entity: string; id: string; expectedVersion: number; data: Record<string, unknown> }[] }

const VENDOR = 'vendor-vendor-licence-key';
const STAFFING = 'staffing-backfill-for-devon';
const EVENT = 'event-year-end-change-freeze';
let start: Stored[] = [];
let vendorRows: Row[] = [];
let staffingId = '';

const tracker = (request: APIRequestContext, site: Site, bearer: string) => read<Tracker>(request, site, bearer, '/plan/dependency-tracker');
const stored = (request: APIRequestContext, site: Site, bearer: string, id: string) => read<Stored>(request, site, bearer, `/dependencies/${id}`);
const tile = (page: Page, name: string) => page.getByTestId(`deps-kpi-value-${name}`);
const line = (page: Page, slug: string) => page.getByTestId(`deps-line-${slug}`);
const toggle = (page: Page, slug: string) => page.getByTestId(`deps-toggle-${slug}`);
const resolveDialog = (page: Page) => page.getByRole('dialog', { name: 'Resolve dependency' });
const editDialog = (page: Page) => page.getByRole('dialog', { name: 'Edit dependency' });
const open = (page: Page, site: Site, query = '') => visit(page, site, `/dependencies${query}`, 'deps-ready');

test.beforeAll(async ({ playwright, entrySite, bearer }) => {
  const client = await new MongoClient(MONGO_URI, { serverSelectionTimeoutMS: 5_000 }).connect();
  try {
    await loadFixture(client.db(entrySite.api.dbName), { target: 'plan', uri: MONGO_URI, dbName: entrySite.api.dbName, nodeEnv: 'test' });
  } finally {
    await client.close();
  }
  const request = await playwright.request.newContext();
  const { groups } = await tracker(request, entrySite, bearer);
  vendorRows = groups.find((group) => group.name === 'Vendor licence key')?.rows ?? [];
  staffingId = groups.find((group) => group.name === 'Backfill for Devon')?.rows[0]?.dependencyId ?? '';
  start = await Promise.all([...vendorRows.map((row) => row.dependencyId), staffingId].map((id) => stored(request, entrySite, bearer, id)));
  await request.dispose();
});

test.beforeEach(async ({ request, entrySite, bearer }) => {
  for (const was of start) {
    const now = await stored(request, entrySite, bearer, was.id);
    if (now.status === was.status && now.needBy === was.needBy && now.ownerId === was.ownerId && now.ownerText === was.ownerText) continue;
    await write(request, entrySite, bearer, 'patch', `/dependencies/${was.id}`, { status: was.status, needBy: was.needBy, ownerId: was.ownerId, ownerText: was.ownerText }, now.version);
  }
});

test.describe('Resolve on the tracker', () => {
  test('P08-AC-04 [e2e] Resolve on the Vendor line opens the Resolve dialog with both projects ticked and no reason asked; it is one changes.apply with an update per dependency; the line leaves Overdue and the tiles count down', async ({ page, request, entrySite, bearer }) => {
    await open(page, entrySite);
    await expect(tile(page, 'overdue')).toHaveText('1');
    await expect(tile(page, 'open')).toHaveText('9');
    const sent = writesOf(page);
    const before = (await tracker(request, entrySite, bearer)).groups.find((group) => group.name === 'Vendor licence key')?.rows ?? [];
    await page.getByRole('button', { name: 'Resolve dependency Vendor licence key' }).click();
    await expect(resolveDialog(page)).toContainText('Vendor licence key');
    await expect(resolveDialog(page).getByLabel(/^Resolved on/)).toBeFocused();
    await expect(resolveDialog(page).getByRole('checkbox')).toHaveCount(2);
    for (const title of ['Beta Migration', 'Alpha Upgrade']) await expect(resolveDialog(page).getByRole('checkbox', { name: title })).toBeChecked();
    await expect(resolveDialog(page).getByLabel(/reason/i)).toHaveCount(0);
    expect(sent).toEqual([]); // nothing before Resolve is pressed
    await resolveDialog(page).getByRole('button', { name: 'Resolve' }).click();
    await expect(resolveDialog(page)).toBeHidden();
    await expect(page.getByTestId('toast-dependency')).toContainText('"Vendor licence key" resolved for all 2 dependencies.');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: 'POST', path: '/changes' });
    expect(sent[0]?.body).toEqual({ operations: before.map((row) => ({ op: 'update', entity: 'dependencies', id: row.dependencyId, expectedVersion: row.dependencyVersion, data: { status: 'resolved' } })) });
    await expect(line(page, VENDOR)).toHaveCount(0);
    await expect(page.getByTestId('deps-section-overdue')).toHaveCount(0);
    await expect(tile(page, 'overdue')).toHaveText('0');
    await expect(tile(page, 'open')).toHaveText('8');
    for (const row of before) expect(await stored(request, entrySite, bearer, row.dependencyId)).toMatchObject({ status: 'resolved', resolvedOn: '2026-12-04' });
    await expect(page.locator('button[data-line-button]').first()).toBeFocused(); // the line that took its place
  });

  test('OWN-D173-AC-08 [e2e] the answer to Resolve, and to Edit, is lost: the dialog leaves open whether it was saved, and the same press again, also after the page was read again, sends the same and gets that answer; no other user is blamed, and it is one change set with its Undo', async ({ page, request, entrySite, bearer }) => {
    const changes = async () => (await read<object[]>(request, entrySite, bearer, '/changes?limit=100')).length;
    for (const kind of ['edit', 'resolve'] as const) {
      await open(page, entrySite);
      const tries: { key: string | undefined; body: string | null; status: number }[] = [];
      await page.route('**/api/v1/changes', async (route) => {
        const answer = await route.fetch();
        tries.push({ key: route.request().headers()['idempotency-key'], body: route.request().postData(), status: answer.status() });
        if (tries.length === 1) await route.abort('connectionreset'); else await route.fulfill({ response: answer });
      });
      const before = await changes();
      const dialog = kind === 'edit' ? editDialog(page) : resolveDialog(page);
      await page.getByTestId(`deps-${kind}-${VENDOR}`).click();
      if (kind === 'edit') await dialog.getByLabel(/^Needed by/).fill('1/15/27');
      const save = dialog.getByRole('button', { name: kind === 'edit' ? 'Save' : 'Resolve' });
      await save.click();
      await expect(dialog.getByRole('alert')).toHaveText("Can't reach the server, so it is not known whether this was saved. Your input is kept. Check the connection, then try again without changing anything: it is saved only once.");
      expect(await changes()).toBe(before + 1); // the server has it
      const reread = page.waitForResponse((response) => response.url().includes('/api/v1/plan/dependency-tracker'));
      await page.evaluate("document.dispatchEvent(new Event('visibilitychange'))");
      await reread;
      if (kind === 'resolve') await expect(line(page, VENDOR)).toHaveCount(0); // the page behind the dialog has it already
      await save.click();
      await expect(dialog).toBeHidden();
      const toast = page.getByTestId('toast-dependency');
      await expect(toast).toContainText('Vendor licence key');
      expect(tries).toHaveLength(2);
      expect(tries[0]?.status).toBeLessThan(300);
      expect(tries[0]?.key).toMatch(/^web-/);
      expect(tries[1]).toEqual(tries[0]);
      expect(await changes()).toBe(before + 1);
      await toast.getByRole('button', { name: /^Undo/ }).click();
      await expect.poll(async () => (await stored(request, entrySite, bearer, vendorRows[0]?.dependencyId ?? '')).status).toBe('open');
      await expect(page.getByTestId('toast-undone')).toBeVisible();
      await page.unrouteAll({ behavior: 'ignoreErrors' });
    }
  });

  test('S08-1 [e2e] happy: `v` on the Vendor line, then Resolve with no date typed: both dependencies are resolved on 2026-12-04, the line leaves the Overdue section and the Overdue tile drops by one', async ({ page, request, entrySite, bearer }) => {
    await open(page, entrySite);
    const sent = writesOf(page);
    await toggle(page, VENDOR).focus();
    await page.keyboard.press('v');
    await expect(resolveDialog(page).getByLabel(/^Resolved on/)).toBeFocused();
    await expect(resolveDialog(page).getByLabel(/^Resolved on/)).toHaveValue(''); // the key is not typed into the field
    await page.keyboard.press('v'); // in a field it is a letter
    await expect(resolveDialog(page).getByLabel(/^Resolved on/)).toHaveValue('v');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Enter');
    await expect(resolveDialog(page)).toBeHidden();
    await expect(line(page, VENDOR)).toHaveCount(0);
    await expect(tile(page, 'overdue')).toHaveText('0');
    expect(sent.map((one) => one.path)).toEqual(['/changes']);
    for (const row of vendorRows) expect(await stored(request, entrySite, bearer, row.dependencyId)).toMatchObject({ status: 'resolved', resolvedOn: '2026-12-04' });
  });

  test('OWN-D127 [e2e] a shared line can be resolved for one of its projects, on an earlier day; with none ticked, or a day after today, nothing is sent; with only the Overdue view the emptied view keeps the keyboard on the page', async ({ page, request, entrySite, bearer }) => {
    await open(page, entrySite, '?show=overdue');
    const sent = writesOf(page);
    await page.getByTestId(`deps-resolve-${VENDOR}`).click();
    const alpha = resolveDialog(page).getByRole('checkbox', { name: 'Alpha Upgrade' });
    const beta = resolveDialog(page).getByRole('checkbox', { name: 'Beta Migration' });
    await alpha.uncheck();
    await beta.uncheck();
    await resolveDialog(page).getByLabel(/^Resolved on/).fill('12/7/26');
    await resolveDialog(page).getByRole('button', { name: 'Resolve' }).click();
    await expect(page.getByTestId('deps-resolveform-error-rows')).toHaveText('Choose at least one project.');
    await expect(page.getByTestId('deps-resolveform-error-resolvedOn')).toContainText('The resolved date cannot be after today.');
    expect(sent).toEqual([]);
    await beta.check();
    await resolveDialog(page).getByLabel(/^Resolved on/).fill('11/20');
    await page.getByTestId('deps-resolveform-save').click();
    await expect(resolveDialog(page)).toBeHidden();
    await expect(page.getByTestId('toast-dependency')).toContainText('resolved for 1 of 2 dependencies.');
    const id = (key: string) => vendorRows.find((row) => row.projectKey === key)?.dependencyId ?? '';
    expect(await stored(request, entrySite, bearer, id('beta-migration'))).toMatchObject({ status: 'resolved', resolvedOn: '2026-11-20' });
    expect(await stored(request, entrySite, bearer, id('alpha-upgrade'))).toMatchObject({ status: 'open', resolvedOn: null });
    await expect(page.getByTestId('state-filtered-empty-deps')).toBeVisible(); // Alpha needs it by 1/15/27: not overdue
    await expect(page.locator('#filters')).toBeFocused();
    await page.getByTestId('deps-kpi-open').click();
    await expect(page.getByTestId('deps-section-later').getByTestId(`deps-line-${VENDOR}`)).toContainText('1/15/27');
  });

  test('S08-5 [e2e] conflict: two people press `v` on the Vendor line; the second is told "Already resolved by another user", nothing of theirs is written and the page shows the line as the server has it', async ({ page, browser, request, entrySite, bearer }) => {
    const context = await browser.newContext({ locale: 'en-US', timezoneId: 'America/New_York' });
    try {
      const other = await context.newPage();
      for (const one of [page, other]) {
        await open(one, entrySite);
        await toggle(one, VENDOR).focus();
        await one.keyboard.press('v');
        await expect(resolveDialog(one)).toBeVisible();
      }
      await other.keyboard.press('Enter');
      await expect(resolveDialog(other)).toBeHidden();
      await page.keyboard.type('12/1/26');
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('deps-resolveform-error')).toContainText('Already resolved by another user');
      await expect(line(page, VENDOR)).toHaveCount(0);
      await expect(tile(page, 'overdue')).toHaveText('0');
      for (const row of vendorRows) expect((await stored(request, entrySite, bearer, row.dependencyId)).resolvedOn).toBe('2026-12-04'); // the first one's day
    } finally {
      await context.close();
    }
  });

  test('OWN-D127 [e2e] all or nothing: when one of the two was changed elsewhere, neither is resolved; the next press resolves both as they are now', async ({ page, request, entrySite, bearer }) => {
    await open(page, entrySite);
    await toggle(page, VENDOR).focus();
    await page.keyboard.press('v');
    const [first, second] = vendorRows.map((row) => row.dependencyId) as [string, string];
    await write(request, entrySite, bearer, 'patch', `/dependencies/${second}`, { needBy: '2027-01-20' }, (await stored(request, entrySite, bearer, second)).version);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('deps-resolveform-error')).toContainText('Someone changed this since you opened it. Resolve again');
    for (const id of [first, second]) expect((await stored(request, entrySite, bearer, id)).status).toBe('open');
    await page.getByTestId('deps-resolveform-save').click();
    await expect(resolveDialog(page)).toBeHidden();
    for (const id of [first, second]) expect((await stored(request, entrySite, bearer, id)).status).toBe('resolved');
  });
});

test.describe('Needed by and owner on the tracker', () => {
  test('P08-AC-05 [e2e] a needed-by date on the Gamma staffing line moves it from "No date" to Later, a nearer one to Due soon; an owner removes it from "No owner"', async ({ page, request, entrySite, bearer }) => {
    await open(page, entrySite);
    await expect(page.getByTestId('deps-section-nodate').getByTestId(`deps-line-${STAFFING}`)).toBeVisible();
    await expect(tile(page, 'nodate')).toHaveText('3');
    await expect(tile(page, 'noOwner')).toHaveText('2');
    const sent = writesOf(page);
    const edit = page.getByRole('button', { name: 'Edit dependency Backfill for Devon' });
    await edit.click();
    await expect(editDialog(page).getByLabel(/^Needed by/)).toBeFocused();
    await editDialog(page).getByLabel(/^Needed by/).fill('2/26/27');
    await page.keyboard.press('Enter');
    await expect(editDialog(page)).toBeHidden();
    await expect(page.getByTestId('deps-section-later').getByTestId(`deps-line-${STAFFING}`)).toContainText('2/26/27');
    await expect(tile(page, 'nodate')).toHaveText('2');
    await expect(toggle(page, STAFFING)).toBeFocused(); // the line is in another section: the keyboard goes with it
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: 'POST', path: '/changes' });
    expect((sent[0]?.body as Changes).operations.map((one) => [one.id, one.data])).toEqual([[staffingId, { needBy: '2027-02-26' }]]);

    await edit.click();
    await expect(editDialog(page).getByLabel(/^Needed by/)).toHaveValue('2/26/27');
    await editDialog(page).getByLabel(/^Needed by/).fill('12/18');
    await editDialog(page).getByLabel(/^Owner/).selectOption({ label: 'Casey' });
    await page.getByTestId('deps-lineform-save').click();
    await expect(editDialog(page)).toBeHidden();
    await expect(page.getByTestId('deps-section-soon').getByTestId(`deps-line-${STAFFING}`)).toContainText('Casey');
    await expect(tile(page, 'noOwner')).toHaveText('1');
    expect(await stored(request, entrySite, bearer, staffingId)).toMatchObject({ needBy: '2026-12-18', ownerText: null });

    // someone who is not in the list, and Save with nothing changed
    await edit.click();
    await editDialog(page).getByLabel(/^Owner/).selectOption({ label: 'Someone else (type the name)' });
    await editDialog(page).getByLabel("Owner's name").fill('Hiring desk');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId(`deps-owner-${STAFFING}`)).toHaveText('Hiring desk');
    await expect(edit).toBeFocused();
    await edit.click();
    await page.getByTestId('deps-lineform-save').click();
    await expect(editDialog(page)).toBeHidden();
    expect(sent).toHaveLength(3);
  });

  test('S08-2 [e2e] validation: `31/31` as the needed-by date of the Gamma staffing line shows "Not a date — try +2w, mon, eom or 2/17/27" and nothing is saved', async ({ page, request, entrySite, bearer }) => {
    await open(page, entrySite);
    const sent = writesOf(page);
    await page.getByTestId(`deps-edit-${STAFFING}`).click();
    await editDialog(page).getByLabel(/^Needed by/).fill('31/31');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('deps-lineform-error-needBy')).toHaveText('Not a date — try +2w, mon, eom or 2/17/27');
    await expect(editDialog(page).getByLabel(/^Needed by/)).toBeFocused();
    expect(sent).toEqual([]);
    expect((await stored(request, entrySite, bearer, staffingId)).needBy).toBeNull();
    await expect(page.getByTestId('deps-section-nodate').getByTestId(`deps-line-${STAFFING}`)).toBeAttached();
  });

  test('OWN-D127 [e2e] a shared line: its projects\' different dates are named and kept when only the owner changes; one date is then written for both in one change set', async ({ page, request, entrySite, bearer }) => {
    await open(page, entrySite);
    const sent = writesOf(page);
    await page.getByTestId(`deps-edit-${VENDOR}`).click();
    await expect(editDialog(page)).toContainText('for every project of this line: Beta Migration, Alpha Upgrade');
    await expect(editDialog(page)).toContainText('Now: Beta Migration 12/1/26; Alpha Upgrade 1/15/27.');
    await expect(editDialog(page).getByLabel(/^Needed by/)).toHaveValue('');
    await editDialog(page).getByLabel(/^Owner/).selectOption({ label: 'Casey' });
    await page.getByTestId('deps-lineform-save').click();
    await expect(editDialog(page)).toBeHidden();
    await expect(page.getByTestId(`deps-owner-${VENDOR}`)).toHaveText('Casey');
    const dates = async () => await Promise.all(vendorRows.map(async (row) => (await stored(request, entrySite, bearer, row.dependencyId)).needBy));
    expect(await dates()).toEqual(['2026-12-01', '2027-01-15']);
    await page.getByTestId(`deps-edit-${VENDOR}`).click();
    await editDialog(page).getByLabel(/^Needed by/).fill('+2w');
    await page.keyboard.press('Enter');
    await expect(editDialog(page)).toBeHidden();
    expect(await dates()).toEqual(['2026-12-18', '2026-12-18']);
    expect(sent.map((one) => [one.path, (one.body as Changes).operations.length])).toEqual([['/changes', 2], ['/changes', 2]]);
    await expect(page.getByTestId('deps-section-soon').getByTestId(`deps-line-${VENDOR}`)).toBeVisible();
  });

  test('OWN-D127 [e2e] an owner typed by someone else meanwhile is not passed over unseen; Save again keeps the person chosen here', async ({ page, request, entrySite, bearer }) => {
    await open(page, entrySite);
    await page.getByTestId(`deps-edit-${STAFFING}`).click();
    await editDialog(page).getByLabel(/^Owner/).selectOption({ label: 'Casey' });
    const casey = await editDialog(page).getByLabel(/^Owner/).inputValue();
    await write(request, entrySite, bearer, 'patch', `/dependencies/${staffingId}`, { ownerText: 'Hiring desk' }, (await stored(request, entrySite, bearer, staffingId)).version);
    await page.getByTestId('deps-lineform-save').click();
    await expect(page.getByTestId('deps-lineform-error')).toHaveText('Someone changed this since you opened it. Save again to keep your values, or Cancel to see theirs.');
    expect(await stored(request, entrySite, bearer, staffingId)).toMatchObject({ ownerId: null, ownerText: 'Hiring desk' });
    await expect(editDialog(page).getByLabel(/^Owner/)).toHaveValue(casey);
    await page.getByTestId('deps-lineform-save').click();
    await expect(editDialog(page)).toBeHidden();
    expect(await stored(request, entrySite, bearer, staffingId)).toMatchObject({ ownerId: casey, ownerText: null });
  });

  test('OWN-D127 [e2e] a line resolved elsewhere after the page was read has nothing to edit; an event line takes its date from the calendar window', async ({ page, request, entrySite, bearer }) => {
    await open(page, entrySite);
    const sent = writesOf(page);
    await page.getByTestId(`deps-edit-${EVENT}`).click();
    await expect(editDialog(page).getByLabel(/^Needed by/)).toBeDisabled();
    await expect(editDialog(page)).toContainText('The date comes from the calendar window');
    await expect(editDialog(page).getByLabel(/^Owner/)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(editDialog(page)).toBeHidden();

    await write(request, entrySite, bearer, 'patch', `/dependencies/${staffingId}`, { status: 'resolved' }, (await stored(request, entrySite, bearer, staffingId)).version);
    await page.getByTestId(`deps-edit-${STAFFING}`).click();
    await expect(page.getByTestId('deps-lineform-closed')).toHaveText('Already resolved by another user.');
    await expect(page.getByTestId('deps-lineform-close')).toBeFocused();
    await expect(line(page, STAFFING)).toHaveCount(0); // read again behind the dialog
    await page.keyboard.press('Enter');
    await expect(editDialog(page)).toBeHidden();
    expect(sent).toEqual([]);
  });
});

test.describe('Who may write, and the dialogs on every width', () => {
  test('OWN-D127 [e2e] a planner has the controls; a contributor and a viewer have none, and `v` does nothing', async ({ page, entrySite }) => {
    await open(page, entrySite);
    for (const role of ['planner', 'contributor', 'viewer']) {
      await asRole(page, role);
      await open(page, entrySite);
      const count = role === 'planner' ? 9 : 0;
      await expect(page.getByTestId('deps-sections').getByRole('button', { name: /^Resolve dependency/ })).toHaveCount(count);
      await expect(page.getByTestId('deps-sections').getByRole('button', { name: /^Edit dependency/ })).toHaveCount(count);
      await toggle(page, VENDOR).focus();
      await page.keyboard.press('v');
      await expect(page.getByRole('dialog')).toHaveCount(role === 'planner' ? 1 : 0);
      await page.unroute('**/api/v1/auth/session');
    }
  });

  test('OWN-D127 [e2e] axe finds no serious violation in the page and either dialog at 1440, 900 and 390 px, and the page does not scroll sideways; Esc in a changed form asks first', async ({ page, entrySite }) => {
    for (const width of [1440, 900, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await open(page, entrySite);
      await expectNoSeriousViolations(page, `the tracker with its actions at ${width} px`);
      expect(await page.evaluate('document.documentElement.scrollWidth <= document.documentElement.clientWidth')).toBe(true);
      await page.getByTestId(`deps-resolve-${VENDOR}`).click();
      await expect(resolveDialog(page)).toBeVisible();
      await expectNoSeriousViolations(page, `the Resolve dialog at ${width} px`);
      await page.keyboard.press('Escape');
      await expect(page.getByTestId(`deps-resolve-${VENDOR}`)).toBeFocused();
      await page.getByTestId(`deps-edit-${VENDOR}`).click();
      await expect(page.getByTestId('deps-lineform')).toBeVisible();
      await expectNoSeriousViolations(page, `the Edit dialog at ${width} px`);
      await editDialog(page).getByLabel(/^Needed by/).fill('12/18');
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('dialog-unsaved')).toBeVisible();
      await page.getByTestId('dialog-unsaved-leave').click();
      await expect(editDialog(page)).toBeHidden();
    }
  });
});

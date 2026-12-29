// OWN-D111 (R2-REFDATA): the phase 2 criteria of the Settings pages. The records are made through the API on a database of its own; the page does
// every write under test. Today of the site is Friday 2026-12-04. Synthetic names only. Two departures of OWN-D111 from the words of the criteria:
// Enter (not Tab) saves a field and Esc on changed text asks first (OWN-D71); a conflict is answered beside the field, not in a dialog.
import type { Page } from '@playwright/test';
import { discardEdit, entryTest, expect, read, visit, write, writesOf } from '../support/entry.ts';

const test = entryTest('sp');
test.describe.configure({ mode: 'serial' });

interface Named { id: string; name: string; version: number }
interface Settings { version: number; windowMonths: number; dependencySoonDays: number; sizeBands: { size: string; maxDays: number | null }[] }
const field = (page: Page, id: string) => page.getByTestId(`settings-edit-${id}`);

test.describe('Settings pages', () => {
  test('S02-2 [e2e] a size below the one before it: the error is under the field, the field stays open and nothing is sent', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, '/settings/general', 'settings-ready');
    const sent = writesOf(page);
    await field(page, 'size-s').click();
    await page.getByTestId('settings-edit-size-s-input').fill('3');
    await expect(page.getByTestId('settings-edit-size-s-error')).toHaveText('S must be above XS (5 days).'); // said while typing
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('settings-edit-size-s-input')).toHaveValue('3');
    await expect(page.getByTestId('settings-edit-size-s-input')).toHaveAttribute('aria-invalid', 'true');
    expect(sent).toEqual([]);
    expect((await read<Settings>(request, entrySite, bearer, '/settings')).sizeBands[1]).toEqual({ size: 'S', maxDays: 15 });
  });

  test('P02-AC-18 [e2e] a setting is edited in place, checked while typing, shown at once while it is saved, and a conflict offers Keep mine and Take theirs with both values', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, '/settings/general', 'settings-ready');
    const sent = writesOf(page);
    // live validation
    await field(page, 'window').click();
    await page.getByTestId('settings-edit-window-input').fill('40');
    await expect(page.getByTestId('settings-edit-window-error')).toHaveText('Months shown is a whole number from 1 to 36.');
    // optimistic: the new value shows, marked as saving, while the write is held
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route('**/api/v1/settings', async (route) => { if (route.request().method() === 'PATCH') await held; await route.continue(); });
    await page.getByTestId('settings-edit-window-input').fill('18');
    await expect(page.getByTestId('settings-edit-window-preview')).toHaveText('No End date moves.');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('settings-edit-window-saving')).toContainText('18 months');
    release();
    await expect(field(page, 'window')).toHaveText('18 months');
    await expect(field(page, 'window')).toBeFocused();
    await page.unroute('**/api/v1/settings');
    // the same document is written again with the version the first save left
    await field(page, 'soon').click();
    await page.getByTestId('settings-edit-soon-input').fill('21');
    await page.keyboard.press('Enter');
    await expect(field(page, 'soon')).toHaveText('21 days');
    const first = Number(sent[0]?.ifMatch?.replaceAll('"', ''));
    expect(sent.map((write) => `${write.method} ${write.path} ${write.ifMatch}`)).toEqual([`PATCH /settings "${first}"`, `PATCH /settings "${first + 1}"`]);
    for (const write of sent) expect(write.body).toMatchObject({ previewHash: expect.stringMatching(/^ph_[0-9a-f]{16}$/) });

    // someone else changes it while the field is open
    const change = async (value: number) => {
      const now = await read<Settings>(request, entrySite, bearer, '/settings');
      const reason = 'P02-AC-18 e2e conflict (synthetic)';
      const headers = { authorization: `Bearer ${bearer}` };
      const operations = [{ op: 'update', entity: 'settings', id: 'settings', expectedVersion: now.version, data: { dependencySoonDays: value } }];
      const preview = await request.post(`${entrySite.api.baseUrl}/api/v1/changes/preview`, { headers, data: { operations, reason } });
      const { previewHash } = ((await preview.json()) as { data: { previewHash: string } }).data;
      const answer = await request.patch(`${entrySite.api.baseUrl}/api/v1/settings`, { headers: { ...headers, 'if-match': `"${now.version}"` }, data: { dependencySoonDays: value, reason, previewHash } });
      expect(answer.status()).toBe(200);
    };
    await field(page, 'soon').click();
    await page.getByTestId('settings-edit-soon-input').fill('45');
    await change(10);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('settings-edit-soon-conflict')).toContainText('Someone changed this since you opened it. It is now 10 days.');
    await expect(page.getByTestId('settings-edit-soon-mine')).toHaveText('Yours: 45.');
    await page.getByTestId('settings-edit-soon-keep').click();
    await expect(field(page, 'soon')).toHaveText('45 days');
    await expect(page.getByTestId('settings-edit-soon-conflict')).toHaveCount(0);
    expect((await read<Settings>(request, entrySite, bearer, '/settings')).dependencySoonDays).toBe(45);

    await field(page, 'soon').click();
    await page.getByTestId('settings-edit-soon-input').fill('60');
    await change(12);
    await page.keyboard.press('Enter');
    await page.getByTestId('settings-edit-soon-reload').click(); // Take theirs
    await expect(field(page, 'soon')).toHaveText('12 days');
    expect((await read<Settings>(request, entrySite, bearer, '/settings')).dependencySoonDays).toBe(12);
  });

  test('OWN-D111 [e2e] two limits of one list: a save made while another is under way, and Keep mine after someone changed the other limit, each leave the other limit as it was saved', async ({ page, request, entrySite, bearer }) => {
    const bounds = async () => (await read<Settings>(request, entrySite, bearer, '/settings')).sizeBands.map((band) => band.maxDays);
    await visit(page, entrySite, '/settings/general', 'settings-ready');
    expect(await bounds()).toEqual([5, 15, 30, 60, null]);
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route('**/api/v1/settings', async (route) => { if (route.request().method() === 'PATCH') await held; await route.continue(); });
    await field(page, 'size-s').click();
    await page.getByTestId('settings-edit-size-s-input').fill('10');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('settings-edit-size-s-saving')).toBeVisible();
    await field(page, 'size-m').click();
    await page.getByTestId('settings-edit-size-m-input').fill('25');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('settings-edit-size-m-saving')).toBeVisible();
    release();
    await expect(field(page, 'size-m')).toHaveText('up to 25 days');
    await expect(field(page, 'size-s')).toHaveText('up to 10 days');
    expect(await bounds()).toEqual([5, 10, 25, 60, null]);
    await page.unroute('**/api/v1/settings');

    await field(page, 'size-s').click();
    await page.getByTestId('settings-edit-size-s-input').fill('12');
    const now = await read<Settings>(request, entrySite, bearer, '/settings');
    const theirs = now.sizeBands.map((band) => (band.size === 'M' ? { ...band, maxDays: 28 } : band));
    const reason = 'OWN-D111 e2e conflict (synthetic)';
    const headers = { authorization: `Bearer ${bearer}` };
    const preview = await request.post(`${entrySite.api.baseUrl}/api/v1/changes/preview`, { headers, data: { reason, operations: [{ op: 'update', entity: 'settings', id: 'settings', expectedVersion: now.version, data: { sizeBands: theirs } }] } });
    const { previewHash } = ((await preview.json()) as { data: { previewHash: string } }).data;
    expect((await request.patch(`${entrySite.api.baseUrl}/api/v1/settings`, { headers: { ...headers, 'if-match': `"${now.version}"` }, data: { sizeBands: theirs, reason, previewHash } })).status()).toBe(200);
    await page.keyboard.press('Enter');
    await page.getByTestId('settings-edit-size-s-keep').click();
    await expect(field(page, 'size-s')).toHaveText('up to 12 days');
    expect(await bounds()).toEqual([5, 12, 28, 60, null]);
  });

  test('S02-4 [e2e] keyboard only on Goals: Tab reaches the table, Enter opens a name and saves it; another edit left with Esc is restored without a request', async ({ page, request, entrySite, bearer }) => {
    const goals: Named[] = [];
    for (const [index, name] of ['Keep it running', 'Serve members'].entries()) goals.push(await write<Named>(request, entrySite, bearer, 'post', '/goals', { name, color: ['#2a78d6', '#eb6834'][index], outcome: '' }));
    const [one, two] = goals as [Named, Named];
    await visit(page, entrySite, '/settings/goals', 'settings-ready');
    const sent = writesOf(page);
    await page.getByTestId('settings-goal-add').focus();
    const name = page.getByTestId(`settings-goal-${one.id}-name`);
    for (let step = 0; step < 6 && !(await name.evaluate((node) => node === node.ownerDocument.activeElement)); step += 1) await page.keyboard.press('Tab');
    await expect(name).toBeFocused();
    await page.keyboard.press('Enter');
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('Keep it steady');
    await page.keyboard.press('Enter');
    await expect(name).toHaveText('Keep it steady');
    await expect(name).toBeFocused();
    expect((await read<Named>(request, entrySite, bearer, `/goals/${one.id}`)).name).toBe('Keep it steady');

    const other = page.getByTestId(`settings-goal-${two.id}-name`);
    await other.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.type(' better');
    await page.keyboard.press('Escape');
    await discardEdit(page);
    await expect(other).toHaveText('Serve members');
    expect(sent).toHaveLength(1);
  });

  test('S02-5 [e2e] two people rename one group: the second sees both names, takes theirs, and the first name is shown', async ({ page, browser, request, entrySite, bearer }) => {
    const group = await write<Named>(request, entrySite, bearer, 'post', '/groups', { name: 'Platform renewal' });
    const id = `settings-group-${group.id}-name`;
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      const second = await context.newPage();
      await visit(page, entrySite, '/settings/groups', 'settings-ready');
      await visit(second, entrySite, '/settings/groups', 'settings-ready');
      await second.getByTestId(id).click();
      await second.getByTestId(`${id}-input`).fill('Second name');
      await page.getByTestId(id).click();
      await page.getByTestId(`${id}-input`).fill('First name');
      await page.keyboard.press('Enter');
      await expect(page.getByTestId(id)).toHaveText('First name');
      await second.keyboard.press('Enter');
      await expect(second.getByTestId(`${id}-conflict`)).toContainText('It is now First name.');
      await second.getByTestId(`${id}-reload`).click();
      await expect(second.getByTestId(id)).toHaveText('First name');
    } finally {
      await context.close();
    }
    expect((await read<Named>(request, entrySite, bearer, `/groups/${group.id}`)).name).toBe('First name');
  });

  test('S02-6 [e2e] +2w in the first day of a calendar window reads back as Fri 12/18/26 and is stored as 2026-12-18', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, '/settings/events', 'settings-ready');
    await page.getByTestId('settings-window-add').click();
    await page.getByTestId('settings-windowform-name').fill('Patch week');
    await page.getByTestId('settings-windowform-start').fill('+2w');
    await expect(page.getByTestId('settings-windowform-note-start')).toContainText('Fri 12/18/26');
    await page.getByTestId('settings-windowform-finish').fill('+2w');
    await page.getByTestId('settings-windowform-save').click();
    await expect(page.getByTestId('dialog-settings-window')).toBeHidden();
    const stored = (await read<{ name: string; start: string }[]>(request, entrySite, bearer, '/events')).find((window) => window.name === 'Patch week');
    expect(stored?.start).toBe('2026-12-18');
  });

  test('P02-AC-17 [e2e] the days of a calendar window take the date grammar, counted from today (12/4/26): tmrw, +3wd, +2w, mon, 2tue jan and eom are read back and stored; text that is no date is said at the field and nothing is saved', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, '/settings/events', 'settings-ready');
    const sent = writesOf(page);
    const part = (id: string) => page.getByTestId(`settings-windowform-${id}`);
    const cases: [typed: string, shown: string, stored: string][] = [
      ['tmrw', 'Sat 12/5/26', '2026-12-05'], ['+3wd', 'Wed 12/9/26', '2026-12-09'], ['+2w', 'Fri 12/18/26', '2026-12-18'],
      ['mon', 'Mon 12/7/26', '2026-12-07'], ['2tue jan', 'Tue 1/12/27', '2027-01-12'], ['eom', 'Thu 12/31/26', '2026-12-31'],
    ];
    for (const [typed, shown, stored] of cases) {
      await page.getByTestId('settings-window-add').click();
      await part('name').fill(`Window ${typed}`);
      await part('start').fill(typed);
      await expect(part('note-start')).toContainText(shown);
      await part('finish').fill(typed);
      await expect(part('note-finish')).toContainText(shown);
      await part('save').click();
      await expect(page.getByTestId('dialog-settings-window')).toBeHidden();
      const window = (await read<{ name: string; start: string; finish: string }[]>(request, entrySite, bearer, '/events')).find((one) => one.name === `Window ${typed}`);
      expect(window, typed).toMatchObject({ start: stored, finish: stored });
    }
    expect(sent).toHaveLength(cases.length);

    await page.getByTestId('settings-window-add').click();
    await part('name').fill('Window of garbage');
    await part('start').fill('some day soon');
    await part('finish').fill('eom');
    await part('save').click();
    await expect(part('error-start')).toHaveText('Not a date — try +2w, mon, eom or 2/17/27');
    await expect(part('start')).toBeFocused();
    await expect(part('start')).toHaveValue('some day soon');
    await expect(page.getByTestId('dialog-settings-window')).toBeVisible();
    expect(sent).toHaveLength(cases.length);
    expect((await read<{ name: string }[]>(request, entrySite, bearer, '/events')).some((one) => one.name === 'Window of garbage')).toBe(false);
  });
});

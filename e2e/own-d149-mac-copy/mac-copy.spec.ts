// OWN-D149 (R3-BACKUPCHECK): the line of the copy on the owner's Mac in Settings, General, under the server's own backup line. The test server makes no
// backups, so "not set up" is the real answer of the API and there is no Mac line; the other states are the answer replaced on its way to the page. How
// the server reads the Mac's report is tested in apps/api/test/p10/backup-status.test.ts, and how the Mac writes it in apps/api/test/p10/backup.test.ts.
import type { Page } from '@playwright/test';
import { asRole, entryTest, expect, expectNoSeriousViolations, visit } from '../support/entry.ts';

const test = entryTest('mcp');
const PAGE = '/settings/general';
const PATH = '**/api/v1/system/backup-status';
const serverLine = (page: Page) => page.getByTestId('settings-backup-line');
const serverWarning = (page: Page) => page.getByTestId('settings-backup-warning');
const line = (page: Page) => page.getByTestId('settings-mac-copy-line');
const warning = (page: Page) => page.getByTestId('settings-mac-copy-warning');
const SERVER = { configured: true, state: 'success', lastSuccessAt: '2026-12-04T07:30:00.000Z', backupName: 'pp-20261204T073000Z-d', ageHours: 1, fresh: true, maxAgeHours: 36 };
const NONE = { checkedAt: null, newestSet: null, sets: null, holdsNewest: null, silentDays: null };
const OK = { state: 'ok', checkedAt: '2026-12-04T08:10:00.000Z', newestSet: 'pp-20261204T073000Z-d', sets: 21, holdsNewest: true, silentDays: 0 };
const CHECKED = 'Copy on your Mac: checked 12/4/26, 3:10 AM, 21 backups, newest from 12/4/26.'; // the time zone of the settings, New York

test.describe('the copy on the Mac in Settings', () => {
  const answer = async (page: Page, site: Parameters<typeof visit>[1], macCopy: object, server: object = {}): Promise<void> => {
    await page.unroute(PATH);
    await page.route(PATH, (route) => route.fulfill({ json: { data: { ...SERVER, ...server, macCopy } } }));
    await visit(page, site, PAGE, 'settings-ready');
  };

  test('OWN-D149-AC-08 [e2e] the owner reads, under the last backup, how the copy on the Mac is: checked and whole, silent, never reported, a copy that failed, a pull that broke off, a report that cannot be read; each warning in words with the word Warning and an icon; axe passes', async ({ page, entrySite }) => {
    // the real server of the test makes no backups: one plain line, and nothing about a Mac
    await visit(page, entrySite, PAGE, 'settings-ready');
    await expect(serverLine(page)).toHaveText('Backups are not set up on this server.');
    await expect(line(page)).toHaveCount(0);
    await expect(warning(page)).toHaveCount(0);

    await answer(page, entrySite, OK);
    await expect(serverLine(page)).toHaveText('Last backup: 12/4/26, 2:30 AM, 1 hour ago');
    await expect(line(page)).toHaveText(CHECKED);
    await expect(warning(page)).toHaveCount(0);
    await expect(serverWarning(page)).toHaveCount(0);
    // the Mac's line is the second one of the section, below the server's
    expect(await page.getByTestId('settings-section-backups').locator('p').evaluateAll((all) => all.map((p) => p.getAttribute('data-testid')))).toEqual(['settings-backup-line', 'settings-mac-copy-line']);
    await expectNoSeriousViolations(page, 'checked and whole');

    await answer(page, entrySite, { ...OK, newestSet: 'pp-20261203T073000Z-d', sets: 1, holdsNewest: false });
    await expect(line(page)).toHaveText('Copy on your Mac: checked 12/4/26, 3:10 AM, 1 backup, newest from 12/3/26.');
    await expect(warning(page)).toHaveCount(0);
    await answer(page, entrySite, { ...OK, newestSet: null, sets: 0, holdsNewest: false });
    await expect(line(page)).toHaveText('Copy on your Mac: checked 12/4/26, 3:10 AM, no backups there yet.');

    const warned = async (macCopy: object, words: string, withLine: boolean): Promise<void> => {
      await answer(page, entrySite, macCopy);
      await expect(warning(page)).toHaveText(`⚠ Warning: ${words}`); // the word and the icon, not colour alone
      await expect(warning(page).locator('strong')).toHaveText('Warning:');
      if (withLine) await expect(line(page)).toHaveText(CHECKED);
      else await expect(line(page)).toHaveCount(0);
      await expect(serverLine(page)).toHaveText('Last backup: 12/4/26, 2:30 AM, 1 hour ago'); // the server's own line is not changed by the Mac's
      await expect(serverWarning(page)).toHaveCount(0);
    };
    await warned({ ...NONE, state: 'stale', checkedAt: '2026-11-29T08:10:00.000Z', silentDays: 5 }, 'The Mac has not reported for 5 days.', false);
    await expectNoSeriousViolations(page, 'silent');
    await warned({ ...NONE, state: 'never' }, 'The Mac has not reported yet.', false);
    await warned({ ...OK, state: 'quarantined' }, 'A copy on the Mac failed its check.', true);
    await page.setViewportSize({ width: 390, height: 844 });
    await expectNoSeriousViolations(page, 'a failed copy at 390 px');
    expect(await page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')).toBeLessThanOrEqual(0);
    await page.setViewportSize({ width: 1280, height: 720 });
    await warned({ ...OK, state: 'pull_failed' }, 'The last pull on the Mac did not complete.', true);
    await warned({ ...NONE, state: 'unreadable' }, "The Mac's report cannot be read.", false);
    await expectNoSeriousViolations(page, 'cannot be read');

    // both can be wrong at once: two warnings, each its own
    await answer(page, entrySite, { ...NONE, state: 'stale', checkedAt: '2026-11-29T08:10:00.000Z', silentDays: 5 }, { state: 'failed' });
    await expect(serverWarning(page)).toContainText('Warning: The last backup run failed.');
    await expect(warning(page)).toContainText('Warning: The Mac has not reported for 5 days.');

    // an answer that fails says so once, for the section; the settings stay usable
    await page.unroute(PATH);
    await page.route(PATH, (route) => route.fulfill({ status: 500, contentType: 'application/problem+json', body: '{"status":500,"code":"internal"}' }));
    await visit(page, entrySite, PAGE, 'settings-ready');
    await expect(serverWarning(page)).toContainText('The backup status could not be loaded.');
    await expect(line(page)).toHaveCount(0);
    await expect(warning(page)).toHaveCount(0);
    await expect(page.getByTestId('settings-edit-window')).toBeVisible();
  });

  test('OWN-D149-AC-09 [e2e] the copy on the Mac is said in Settings only, and to the owner only: nothing on Home; a planner, a contributor and a viewer see no line and the page does not ask', async ({ page, entrySite }) => {
    await page.route(PATH, (route) => route.fulfill({ json: { data: { ...SERVER, macCopy: { ...OK, state: 'quarantined' } } } }));
    const asked: string[] = [];
    page.on('request', (request) => { if (request.url().includes('/system/backup-status')) asked.push(request.url()); });
    await visit(page, entrySite, '/', 'projects-ready');
    await expect(page.getByText(/on the Mac|on your Mac|The Mac /)).toHaveCount(0);
    expect(asked, 'Home does not ask for the backup status').toEqual([]);

    for (const role of ['planner', 'contributor', 'viewer']) {
      await page.unroute('**/api/v1/auth/session');
      await asRole(page, role);
      await visit(page, entrySite, PAGE, 'settings-ready');
      await expect(page.getByTestId('settings-note-readonly')).toBeVisible();
      await expect(line(page), role).toHaveCount(0);
      await expect(warning(page), role).toHaveCount(0);
      await expect(page.getByText(/on the Mac|on your Mac|The Mac /), role).toHaveCount(0);
    }
    expect(asked).toEqual([]);

    await page.unroute('**/api/v1/auth/session');
    await visit(page, entrySite, PAGE, 'settings-ready');
    await expect(warning(page)).toContainText('A copy on the Mac failed its check.');
    expect(asked.length).toBeGreaterThan(0);
  });
});

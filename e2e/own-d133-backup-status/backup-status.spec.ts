// OWN-D133: the backup line of Settings, General. The test server has no backups, so "not set up" is the real answer of the API; the other states are the
// answer replaced on its way to the page. How the server reads the status file is tested in apps/api/test/p10/backup-status.test.ts.
import type { Page } from '@playwright/test';
import { asRole, entryTest, expect, expectNoSeriousViolations, visit } from '../support/entry.ts';

const test = entryTest('bs');
const PAGE = '/settings/general';
const PATH = '**/api/v1/system/backup-status';
const line = (page: Page) => page.getByTestId('settings-backup-line');
const warning = (page: Page) => page.getByTestId('settings-backup-warning');
const GOOD = { configured: true, state: 'success', lastSuccessAt: '2026-12-04T07:30:00.000Z', backupName: 'pp-20261204T073000Z-d', ageHours: 1, fresh: true, maxAgeHours: 36,
  macCopy: { state: 'ok', checkedAt: '2026-12-04T08:10:00.000Z', newestSet: 'pp-20261204T073000Z-d', sets: 21, holdsNewest: true, silentDays: 0 } }; // not shown (owner 2026-12-30)

test.describe('the backup status in Settings', () => {
  test('OWN-D133-AC-04 [e2e] the owner reads the last backup, a warning in words when it is stale or failed, and a plain line where backups are not set up; axe passes', async ({ page, entrySite }) => {
    await visit(page, entrySite, PAGE, 'settings-ready');
    await expect(line(page)).toHaveText('Backups are not set up on this server.');
    await expect(warning(page)).toHaveCount(0);
    await expectNoSeriousViolations(page, 'not set up');

    const answer = async (change: object): Promise<void> => {
      await page.unroute(PATH);
      await page.route(PATH, (route) => route.fulfill({ json: { data: { ...GOOD, ...change } } }));
      await visit(page, entrySite, PAGE, 'settings-ready');
    };
    await answer({});
    await expect(line(page)).toHaveText('Last backup: 12/4/26, 2:30 AM, 1 hour ago'); // the time zone of the settings, New York
    await expect(warning(page)).toHaveCount(0);

    await answer({ lastSuccessAt: '2026-12-02T07:30:00.000Z', ageHours: 49, fresh: false });
    await expect(line(page)).toHaveText('Last good backup: 12/2/26, 2:30 AM, 49 hours ago');
    await expect(warning(page)).toContainText('Warning: The last good backup is older than 36 hours.');
    await page.setViewportSize({ width: 390, height: 844 });
    await expectNoSeriousViolations(page, 'stale at 390 px');
    expect(await page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')).toBeLessThanOrEqual(0);

    await answer({ state: 'failed' });
    await expect(warning(page)).toContainText('Warning: The last backup run failed.');

    // an answer that fails leaves the settings usable
    await page.unroute(PATH);
    await page.route(PATH, (route) => route.fulfill({ status: 500, contentType: 'application/problem+json', body: '{"status":500,"code":"internal"}' }));
    await visit(page, entrySite, PAGE, 'settings-ready');
    await expect(warning(page)).toContainText('The backup status could not be loaded.');
    await expect(page.getByTestId('settings-edit-window')).toBeVisible();
  });

  test('owner 2026-12-30 [e2e] Settings says nothing of the copy on the Mac, whatever the server reports of it: General shows the last backup alone, and System leaves it out of the backup line and the notices', async ({ page, entrySite }) => {
    const mac = page.getByText(/\bMac\b/);
    const notice = 'A copy of the backups on the Mac failed its check there.';
    let state = 'ok';
    await page.route(PATH, (route) => route.fulfill({ json: { data: { ...GOOD, macCopy: { ...GOOD.macCopy, state } } } }));
    // the server's own answer, with a good backup and the Mac's report put in
    await page.route('**/api/v1/system/status', async (route) => {
      const response = await route.fetch();
      const body = await response.json() as { data: object };
      const { state: run, lastSuccessAt, ageHours, fresh, maxAgeHours } = GOOD;
      await route.fulfill({ response, json: { ...body, data: { ...body.data, backup: { configured: true, state: run, lastSuccessAt, ageHours, fresh, maxAgeHours, macCopy: state }, notices: ['The connector (MCP) is read-only.', notice] } } });
    });
    for (state of ['ok', 'quarantined', 'pull_failed', 'stale', 'never', 'unreadable']) {
      await visit(page, entrySite, PAGE, 'settings-ready');
      await expect(line(page), state).toHaveText('Last backup: 12/4/26, 2:30 AM, 1 hour ago');
      await expect(page.getByTestId('settings-section-backups').locator('p'), state).toHaveCount(1);
      await expect(mac, state).toHaveCount(0);
      await visit(page, entrySite, '/settings/system', 'settings-ready');
      await expect(page.getByTestId('settings-system-backup-line'), state).toHaveText('Last good backup: 12/4/26, 2:30 AM, 1 hour ago.');
      await expect(page.getByTestId('settings-system-notice'), state).toHaveText(['⚠ The connector (MCP) is read-only.']);
      await expect(mac, state).toHaveCount(0);
    }
  });

  test('OWN-D133-AC-05 [e2e] a planner, a contributor and a viewer see no backup section and the page does not ask for it', async ({ page, entrySite }) => {
    const asked: string[] = [];
    page.on('request', (request) => { if (request.url().includes('/system/backup-status')) asked.push(request.url()); });
    for (const role of ['planner', 'contributor', 'viewer']) {
      await page.unroute('**/api/v1/auth/session');
      await asRole(page, role);
      await visit(page, entrySite, PAGE, 'settings-ready');
      await expect(page.getByTestId('settings-note-readonly')).toBeVisible();
      await expect(page.getByTestId('settings-section-backups'), role).toHaveCount(0);
    }
    expect(asked).toEqual([]);
  });
});

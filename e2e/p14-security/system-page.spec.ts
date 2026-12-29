// OWN-D158 (OPS-410, UI 4.14): Settings, System. The test server answers `system.status` itself (no backups, no API token... as it is started here); the other
// states are the answer replaced on its way to the page. What the server returns, and to whom, is tested in apps/api/test/p14/system-status.test.ts.
import type { Page } from '@playwright/test';
import { asRole, entryTest, expect, expectNoSeriousViolations, visit } from '../support/entry.ts';

const test = entryTest('sy');
const PAGE = '/settings/system';
const PATH = '**/api/v1/system/status';
const row = (page: Page, id: string) => page.getByTestId(`settings-system-${id}`);

const HEALTHY = {
  app: { version: '0.0.0', commit: 'abc1234def56', apiVersion: '1.66', environment: 'production', schemaVersion: 21, expectedSchemaVersion: 21, pendingMigrations: [], lastMigration: { id: '0021-baseline', appliedAt: '2026-12-01T13:00:00.000Z' }, startedAt: '2026-12-02T07:30:00.000Z', uptimeSeconds: 183_600, logLevel: 'info' },
  runtime: { node: '24.18.1', mongodb: '8.0.4', freeDiskBytes: 21_474_836_480 },
  database: { reachable: true, sizeBytes: 5_452_595, collections: [{ name: 'settings', count: 1 }, { name: 'tasks', count: 310 }, { name: 'projects', count: 42 }] },
  events: { last24h: { since: '2026-12-03T14:00:00.000Z', failedLogins: 2, throttledLogins: 0, refusedTokens: 1, rateLimitHits: 4, forbidden: 3, errors: 0 } },
  auth: { sessions: 2 },
  rateLimits: { enabled: true, perAddress: 300, session: { read: 1200, write: 240, heavy: 40 }, token: { read: 240, write: 60, heavy: 20, inFlight: 8 }, tokenInFlightNow: 1 },
  backup: { configured: true, state: 'success', lastSuccessAt: '2026-12-04T07:30:00.000Z', ageHours: 1, fresh: true, maxAgeHours: 36, macCopy: 'ok' },
  switches: { mcpEnabled: true, mcpReadOnly: false, apiToken: true, nonDefaultLimits: [] },
  notices: [],
};

test.describe('Settings, System', () => {
  test('P14-AC-09 [e2e] Settings, System shows the owner the versions, the schema state, the counts of the last 24 hours, the backup in one line, the switches and limits, and the notices; Refresh reads it again; axe and no sideways scroll at 1440, 900 and 390 px', async ({ page, entrySite }) => {
    const asked: string[] = [];
    page.on('request', (request) => { if (request.url().includes('/system/status')) asked.push(request.method()); });

    // the server's own answer: a test process with no backups; the page reads it once
    await visit(page, entrySite, PAGE, 'settings-ready');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Settings: System');
    await expect(page.getByTestId('settings-link-system')).toHaveAttribute('aria-current', 'page');
    await expect(row(page, 'version')).toHaveText(/^0\.0\.0, commit dev, API 1\.\d+$/);
    await expect(row(page, 'environment')).toHaveText('test');
    await expect(row(page, 'reachable')).toHaveText('Answers');
    await expect(row(page, 'schema')).toHaveText(/^\d+, as this version expects$/);
    await expect(row(page, 'pending')).toHaveText('None');
    await expect(row(page, 'last-migration')).toHaveText(/^\d{4}-[a-z0-9-]+, applied \d/);
    await expect(row(page, 'mongodb')).toHaveText(/^\d+\.\d+/);
    await expect(row(page, 'sessions')).toHaveText('1 session not yet expired');
    await expect(row(page, 'failed-logins')).toHaveText('0');
    await expect(row(page, 'backup-line')).toHaveText('Backups are not set up on this server.');
    await expect(row(page, 'mcp')).toHaveText('On');
    await expect(row(page, 'limits-session')).toHaveText('⚠ Warning: Switched off'); // a test process only: the server refuses to start that way anywhere else
    await expect(page.getByTestId('settings-system-notice').filter({ hasText: 'No backup is set up on this server.' })).toHaveCount(1);
    await expect(page.getByTestId('settings-system-records-table')).toContainText('settings');
    expect(asked).toEqual(['GET']);
    await expectNoSeriousViolations(page, 'the server as it runs in the test');

    // Refresh reads it again and nothing else
    await page.getByTestId('settings-system-refresh').click();
    await expect.poll(() => asked.length).toBe(2);
    await expect(page.getByTestId('settings-system-refresh')).toBeEnabled();

    // a healthy production server: every line in words, no warning anywhere
    const answer = async (change: object): Promise<void> => {
      await page.unroute(PATH);
      await page.route(PATH, (route) => route.fulfill({ json: { data: { ...HEALTHY, ...change } } }));
      await visit(page, entrySite, PAGE, 'settings-ready');
    };
    await answer({});
    await expect(page.getByTestId('settings-system-notices-none')).toHaveText('Nothing needs your attention.');
    await expect(page.getByTestId('settings-system-notice')).toHaveCount(0);
    await expect(row(page, 'version')).toHaveText('0.0.0, commit abc1234def56, API 1.66');
    await expect(row(page, 'started')).toHaveText('12/2/26, 2:30 AM (2 days 3 hours)'); // the time zone of the settings, New York
    await expect(row(page, 'log-level')).toHaveText('info');
    await expect(row(page, 'node')).toHaveText('24.18.1');
    await expect(row(page, 'disk')).toHaveText('20.0 GB');
    await expect(row(page, 'schema')).toHaveText('21, as this version expects');
    await expect(row(page, 'last-migration')).toHaveText('0021-baseline, applied 12/1/26, 8:00 AM');
    await expect(row(page, 'mongodb')).toHaveText('8.0.4');
    await expect(row(page, 'size')).toHaveText('5.2 MB');
    await expect(page.getByTestId('settings-system-events')).toContainText('Counted on this server since 12/3/26, 9:00 AM; a restart starts the count again.');
    await expect(row(page, 'failed-logins')).toHaveText('2');
    await expect(row(page, 'throttled-logins')).toHaveText('0');
    await expect(row(page, 'refused-tokens')).toHaveText('1');
    await expect(row(page, 'rate-limit-hits')).toHaveText('4');
    await expect(row(page, 'forbidden')).toHaveText('3');
    await expect(row(page, 'errors')).toHaveText('0');
    await expect(row(page, 'sessions')).toHaveText('2 sessions not yet expired');
    await expect(row(page, 'api-token')).toHaveText('Set');
    await expect(row(page, 'limits-session')).toHaveText('1,200 reads, 240 writes and 40 heavy calls a minute');
    await expect(row(page, 'limits-token')).toHaveText('240 reads, 60 writes and 20 heavy calls a minute; 8 at one time (1 now)');
    await expect(row(page, 'limits-address')).toHaveText('300 requests a minute');
    await expect(row(page, 'non-default')).toHaveText('None');
    await expect(row(page, 'backup-line')).toHaveText('Last good backup: 12/4/26, 2:30 AM, 1 hour ago; the copy on your Mac is good.');
    await expect(page.getByTestId('settings-system-backup').getByRole('link', { name: 'General' })).toHaveAttribute('href', '/settings/general');
    // the collections, the largest first
    await expect(page.getByTestId('settings-system-records-table').locator('tbody tr').first()).toContainText('tasks');
    await expect(page.getByTestId('settings-system-records-table').locator('tbody tr').first()).toContainText('310');
    for (const width of [1440, 900, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await expectNoSeriousViolations(page, `healthy at ${width} px`);
      expect(await page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth'), `${width} px`).toBeLessThanOrEqual(0);
    }
    await page.setViewportSize({ width: 1440, height: 900 });

    // a server with things to look at: each is said in words in the list, and its line is marked
    await answer({
      app: { ...HEALTHY.app, schemaVersion: 20, pendingMigrations: ['0021-baseline'], logLevel: 'debug' },
      backup: { ...HEALTHY.backup, lastSuccessAt: '2026-12-02T07:30:00.000Z', ageHours: 49, fresh: false, state: 'failed', macCopy: 'stale' },
      switches: { mcpEnabled: true, mcpReadOnly: true, apiToken: false, nonDefaultLimits: [{ name: 'PP_RATE_TOKEN_WRITE_PER_MIN', value: 30, default: 60 }] },
      notices: ['The database is at schema version 20; this version of the application expects 21.', 'The last backup run failed.', 'The connector (MCP) is read-only.'],
    });
    await expect(page.getByTestId('settings-system-notice')).toHaveText(['⚠ The database is at schema version 20; this version of the application expects 21.', '⚠ The last backup run failed.', '⚠ The connector (MCP) is read-only.']);
    await expect(page.getByTestId('settings-system-notices-none')).toHaveCount(0);
    await expect(row(page, 'schema')).toHaveText('⚠ Warning: 20; this version expects 21');
    await expect(row(page, 'pending')).toHaveText('⚠ Warning: 0021-baseline');
    await expect(row(page, 'log-level')).toHaveText('⚠ Warning: debug');
    await expect(row(page, 'backup-line')).toHaveText('⚠ Warning: Last good backup: 12/2/26, 2:30 AM, 49 hours ago, older than 36 hours; the last run failed; your Mac has not reported for more than 3 days.');
    await expect(row(page, 'mcp')).toHaveText('⚠ Warning: On, read-only');
    await expect(row(page, 'api-token')).toHaveText('⚠ Warning: Not set: the API and the connector accept no token');
    await expect(row(page, 'non-default')).toHaveText('PP_RATE_TOKEN_WRITE_PER_MIN = 30 (default 60)');
    for (const width of [390, 900, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await expectNoSeriousViolations(page, `with notices at ${width} px`);
      expect(await page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth'), `${width} px`).toBeLessThanOrEqual(0);
    }

    // an answer that fails: the error state with Retry, which reads again
    await page.unroute(PATH);
    await page.route(PATH, (route) => route.fulfill({ status: 500, contentType: 'application/problem+json', body: '{"status":500,"code":"internal"}' }));
    await page.goto(`${entrySite.api.baseUrl}${PAGE}`);
    const failed = page.locator('[data-testid^="state-error-"]').first();
    await expect(failed).toBeVisible();
    await page.unroute(PATH);
    await failed.getByRole('button', { name: 'Retry' }).click();
    await expect(row(page, 'environment')).toHaveText('test');
  });

  test('OWN-D166-AC-12 [e2e] a line marked with a warning is never contradicted by "Nothing needs your attention."; when the settings cannot be read the page says that its times are in UTC, and reads them in the time zone of the settings once they can be', async ({ page, entrySite }) => {
    await page.route(PATH, (route) => route.fulfill({ json: { data: { ...HEALTHY, events: { last24h: { ...HEALTHY.events.last24h, throttledLogins: 1, errors: 2 } } }, warnings: [], meta: {} } }));
    let fail = true;
    await page.route('**/api/v1/settings', async (route) => { if (fail) await route.fulfill({ status: 500, contentType: 'application/problem+json', body: '{"status":500,"code":"internal"}' }); else await route.continue(); });
    await visit(page, entrySite, PAGE, 'settings-ready');
    await expect(row(page, 'errors')).toHaveText('⚠ Warning: 2');
    await expect(page.getByTestId('settings-system-notices-none')).toHaveText('See the lines marked Warning below.');
    await expect(page.getByTestId('settings-system-utc')).toContainText('The settings could not be read, so the times on this page are in UTC, not in your time zone.');
    await expect(row(page, 'backup-line')).toHaveText('Last good backup: 12/4/26, 7:30 AM, 1 hour ago; the copy on your Mac is good.');
    await expectNoSeriousViolations(page, 'times in UTC');
    fail = false;
    await page.getByTestId('settings-system-settings-retry').click();
    await expect(page.getByTestId('settings-system-utc')).toHaveCount(0);
    await expect(row(page, 'backup-line')).toHaveText('Last good backup: 12/4/26, 2:30 AM, 1 hour ago; the copy on your Mac is good.');
  });

  test('OWN-D158-AC-07 [e2e] a planner, a contributor and a viewer have no System tab; the address says whose page it is and asks the server nothing', async ({ page, entrySite }) => {
    const asked: string[] = [];
    page.on('request', (request) => { if (request.url().includes('/system/status')) asked.push(request.url()); });
    for (const role of ['planner', 'contributor', 'viewer']) {
      await page.unroute('**/api/v1/auth/session');
      await asRole(page, role);
      await visit(page, entrySite, '/settings/general', 'settings-ready');
      await expect(page.getByTestId('settings-link-trash'), role).toBeVisible();
      await expect(page.getByTestId('settings-link-system'), role).toHaveCount(0);
      await visit(page, entrySite, PAGE, 'settings-ready');
      await expect(page.getByTestId('settings-note-owner-only'), role).toHaveText('Only the owner can see the state of the server.');
      await expect(page.locator('[data-testid^="settings-system-"]'), role).toHaveCount(0);
    }
    expect(asked).toEqual([]);
    await expectNoSeriousViolations(page, 'not the owner');
  });
});

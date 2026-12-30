// OWN-D158 [unit]: the words of Settings, System.
import { describe, expect, it } from 'vitest';
import { OWNER_SECTIONS, SECTIONS } from './settings.ts';
import { bytesText, collectionRows, noNotice, shownNotices, systemBackupLine, systemGroups, uptimeText } from './system.ts';
import type { SystemStatus } from './system.ts';

const STATUS: SystemStatus = {
  app: { version: '0.0.0', commit: 'abc1234', apiVersion: '1.66', environment: 'production', schemaVersion: 21, expectedSchemaVersion: 21, pendingMigrations: [], lastMigration: { id: '0021-baseline', appliedAt: '2026-12-01T13:00:00.000Z' }, startedAt: '2026-12-04T07:30:00.000Z', uptimeSeconds: 3600, logLevel: 'info' },
  runtime: { node: '24.18.1', mongodb: '8.0.4', freeDiskBytes: 1024 },
  database: { reachable: true, sizeBytes: 2048, collections: [{ name: 'b', count: 2 }, { name: 'a', count: 2 }, { name: 'c', count: 9 }] },
  events: { last24h: { since: '2026-12-04T07:30:00.000Z', failedLogins: 0, throttledLogins: 0, refusedTokens: 0, rateLimitHits: 0, forbidden: 0, errors: 0 } },
  auth: { sessions: 1 },
  rateLimits: { enabled: true, perAddress: 300, session: { read: 1200, write: 240, heavy: 40 }, token: { read: 240, write: 60, heavy: 20, inFlight: 8 }, tokenInFlightNow: 0 },
  backup: { configured: true, state: 'success', lastSuccessAt: '2026-12-04T07:30:00.000Z', ageHours: 0, fresh: true, maxAgeHours: 36, macCopy: 'ok' },
  switches: { mcpEnabled: true, mcpReadOnly: false, apiToken: true, nonDefaultLimits: [] },
  notices: [],
};
const ZONE = 'America/New_York';
const rowOf = (status: SystemStatus, id: string) => systemGroups(status, ZONE).flatMap((group) => group.rows).find((row) => row.id === id);

describe('Settings, System', () => {
  it('OWN-D158 [unit] sizes, running time and the one backup line in words', () => {
    expect([null, 0, 1, 1023, 1024, 5_452_595, 21_474_836_480].map(bytesText)).toEqual(['not known', '0 bytes', '1 byte', '1,023 bytes', '1.0 KB', '5.2 MB', '20.0 GB']);
    expect([0, 59, 60, 3599, 3600, 86_399, 86_400, 183_600].map(uptimeText)).toEqual(['under a minute', 'under a minute', '1 minute', '59 minutes', '1 hour', '23 hours', '1 day', '2 days 3 hours']);
    expect(systemBackupLine(STATUS.backup, ZONE)).toEqual({ text: 'Last good backup: 12/4/26, 2:30 AM, less than an hour ago.', warning: false });
    expect(systemBackupLine({ ...STATUS.backup, configured: false, state: 'not_configured', lastSuccessAt: null, ageHours: null, fresh: false, macCopy: 'never' }, ZONE)).toEqual({ text: 'Backups are not set up on this server.', warning: false });
    expect(systemBackupLine({ ...STATUS.backup, state: 'running' }, ZONE)).toEqual({ text: 'Last good backup: 12/4/26, 2:30 AM, less than an hour ago; a run is under way.', warning: false });
    expect(systemBackupLine({ ...STATUS.backup, state: 'interrupted', lastSuccessAt: null, ageHours: null, fresh: false, macCopy: 'never' }, ZONE)).toEqual({ text: 'There is no good backup; the last run did not finish.', warning: true });
    expect(systemBackupLine({ ...STATUS.backup, state: 'unknown', macCopy: 'unreadable' }, ZONE).text).toBe("Last good backup: 12/4/26, 2:30 AM, less than an hour ago; the result of the last run cannot be read.");
    expect(systemBackupLine({ ...STATUS.backup, ageHours: 40, fresh: false }, ZONE)).toEqual({ text: 'Last good backup: 12/4/26, 2:30 AM, 40 hours ago, older than 36 hours.', warning: true });
  });

  it('owner 2026-12-30 [unit] the copy on the Mac is not shown: no state of it changes the backup line or marks it, and what the server says of it is left out of the notices', () => {
    for (const macCopy of ['ok', 'quarantined', 'pull_failed', 'stale', 'never', 'unreadable'] as const) expect(systemBackupLine({ ...STATUS.backup, macCopy }, ZONE), macCopy).toEqual({ text: 'Last good backup: 12/4/26, 2:30 AM, less than an hour ago.', warning: false });
    // MAC_NOTICE of apps/api/src/services/system-status.ts, word for word
    const mac = ['A copy of the backups on the Mac failed its check there.', 'The last pull of the backups to the Mac did not complete.', 'The Mac has not reported on its copy of the backups for more than 3 days.', 'The Mac has not reported on its copy of the backups yet.', 'The report of the Mac on its copy of the backups cannot be read.'];
    expect(shownNotices({ ...STATUS, notices: ['The last backup run failed.', ...mac, 'The connector (MCP) is read-only.'] })).toEqual(['The last backup run failed.', 'The connector (MCP) is read-only.']);
  });

  it('OWN-D158 [unit] every line of the page: nothing is marked on a healthy server, and each fault marks its own line', () => {
    const groups = systemGroups(STATUS, ZONE);
    expect(groups.map((group) => group.id)).toEqual(['application', 'database', 'events', 'access', 'backup']);
    expect(groups.flatMap((group) => group.rows).filter((row) => row.warning)).toEqual([]);
    expect(noNotice(groups)).toBe('Nothing needs your attention.');
    expect(noNotice(systemGroups({ ...STATUS, events: { last24h: { ...STATUS.events.last24h, errors: 1 } } }, ZONE))).toBe('See the lines marked Warning below.'); // OWN-D166-AC-12
    expect(rowOf(STATUS, 'started')?.text).toBe('12/4/26, 2:30 AM (1 hour)');
    expect(rowOf({ ...STATUS, app: { ...STATUS.app, schemaVersion: null } }, 'schema')).toEqual({ id: 'schema', label: 'Schema version', text: 'not known (this version expects 21)', warning: true });
    expect(rowOf({ ...STATUS, database: { ...STATUS.database, reachable: false } }, 'reachable')).toMatchObject({ text: 'Does not answer', warning: true });
    expect(rowOf({ ...STATUS, events: { last24h: { ...STATUS.events.last24h, errors: 2, throttledLogins: 1 } } }, 'errors')).toMatchObject({ text: '2', warning: true });
    expect(rowOf({ ...STATUS, switches: { ...STATUS.switches, mcpEnabled: false } }, 'mcp')).toMatchObject({ text: 'Switched off', warning: true });
    expect(rowOf({ ...STATUS, rateLimits: { ...STATUS.rateLimits, enabled: false } }, 'limits-token')).toMatchObject({ text: 'Switched off', warning: true });
    expect(rowOf({ ...STATUS, auth: { sessions: null } }, 'sessions')?.text).toBe('not known');
    expect(rowOf({ ...STATUS, app: { ...STATUS.app, lastMigration: null }, runtime: { ...STATUS.runtime, mongodb: null } }, 'last-migration')?.text).toBe('not known');
    expect(collectionRows(STATUS).map((entry) => entry.name)).toEqual(['c', 'a', 'b']);
    // System is the last tab and the only one that is the owner's alone
    expect(SECTIONS.at(-1)?.id).toBe('system');
    expect(OWNER_SECTIONS).toEqual(['system']);
  });
});

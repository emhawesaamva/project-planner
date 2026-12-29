// OPS-410..412 (OWN-D158): `system.status`, the read behind Settings, System. Synthetic values only; the backup status
// file is written here in the shape the backup job writes.
import net from 'node:net';
import { hostname, homedir, tmpdir, userInfo } from 'node:os';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { PRODUCTION_OPERATIONS } from '../../src/registry/index.ts';
import { systemStatus } from '../../src/registry/system.ts';
import { expectedSchemaVersion } from '../../src/db/migrations.ts';
import { runMigrations } from '../../src/db/migrations.ts';
import { readBuild } from '../../src/config/build.ts';
import { createEventCounters } from '../../src/services/event-counters.ts';
import { noticesOf } from '../../src/services/system-status.ts';
import type { SystemStatus } from '../../src/services/system-status.ts';
import { ORIGIN, TestClock, randomSecrets, signIn } from '../support/access.ts';
import { buildTestApp, testEnv } from '../support/test-app.ts';
import { BASE_TEST_OPERATIONS } from '../support/test-registry.ts';
import { TEST_MONGO_URI, createTestDb, dropTestDbs } from '../support/testdb.ts';

const root = mkdtempSync(join(tmpdir(), 'pp-system-'));
const statusDir = join(root, 'status');
mkdirSync(statusDir);
afterAll(async () => {
  rmSync(root, { recursive: true, force: true });
  await dropTestDbs();
});

const PATH = '/api/v1/system/status';
const SET = 'pp-20261204T023000Z-d';
const AT = '2026-12-04T02:30:00Z';
const RUN = { formatVersion: 1, state: 'success', startedAt: AT, finishedAt: AT, error: null, lastSuccess: { backup: SET, at: AT, archive: `${SET}.archive.gz.age`, bytes: 1234, sha256: 'a'.repeat(64) }, ageSeconds: 0 };

describe('system.status', () => {
  it('P14-AC-08 [api] system.status returns the SystemStatus shape for the owner\'s browser session only (nobody, the token and a principal that is not the owner are refused), reads everything on this server and opens no connection to anywhere else, shows the backup as not set up, good or old with the notice that says so, counts the security events of the last 24 hours, and holds no secret, host name, address or path', async () => {
    const { password, token } = randomSecrets();
    const sessionSecret = 's'.repeat(24) + Math.random().toString(36).slice(2).padEnd(24, 'x');
    const clock = new TestClock();
    const db = await createTestDb('sysstatus');
    await runMigrations(db);
    const { app, close } = await buildTestApp({ db, realAccess: true, clock, operations: [...PRODUCTION_OPERATIONS, ...BASE_TEST_OPERATIONS], env: { PP_APP_PASSWORD: password, PP_API_TOKEN: token, PP_SESSION_SECRET: sessionSecret, PP_STATUS_DIR: statusDir, PP_RATE_TOKEN_WRITE_PER_MIN: '30', PP_LOG_LEVEL: 'silent' } });
    try {
      // who may read it
      expect((await app.inject({ method: 'GET', url: PATH })).statusCode).toBe(401);
      const byToken = await app.inject({ method: 'GET', url: PATH, headers: { authorization: `Bearer ${token}` } });
      expect([byToken.statusCode, (byToken.json() as { code: string }).code]).toEqual([403, 'session_required']);
      expect((await app.inject({ method: 'GET', url: PATH, headers: { authorization: 'Bearer pp_wrong' } })).statusCode).toBe(401);
      expect([systemStatus.rest.sessionOnly, systemStatus.mcp, systemStatus.authz.minRole, systemStatus.authz.group, systemStatus.mutating]).toEqual([true, null, 'owner', 'G12', false]);
      const { cookie } = await signIn(app, password);

      // every connection opened while it is read goes to this machine (the database), none anywhere else
      const destinations: string[] = [];
      const connect = net.Socket.prototype.connect;
      net.Socket.prototype.connect = function patched(this: net.Socket, ...args: unknown[]) {
        const first = args[0] as { host?: string; path?: string } | number | string;
        destinations.push(typeof first === 'object' && first !== null ? String(first.host ?? first.path ?? 'localhost') : typeof args[1] === 'string' ? args[1] : 'localhost');
        return (connect as (...a: unknown[]) => net.Socket).apply(this, args);
      } as typeof connect;
      let first: SystemStatus;
      try {
        const response = await app.inject({ method: 'GET', url: PATH, headers: { cookie } });
        expect(response.statusCode, response.body).toBe(200);
        expect(response.headers['cache-control']).toBe('no-store');
        first = (response.json() as { data: SystemStatus }).data;
      } finally {
        net.Socket.prototype.connect = connect;
      }
      for (const host of destinations) expect(['127.0.0.1', '::1', 'localhost']).toContain(host);

      // the shape: exactly these members (the output schema is strict, so a member too many fails the operation itself)
      expect(Object.keys(first).sort()).toEqual(['app', 'auth', 'backup', 'database', 'events', 'notices', 'rateLimits', 'runtime', 'switches']);
      expect(first.app).toEqual({
        version: '0.0.0', commit: 'dev', apiVersion: expect.stringMatching(/^1\.\d+$/), environment: 'test',
        schemaVersion: expectedSchemaVersion(), expectedSchemaVersion: expectedSchemaVersion(), pendingMigrations: [],
        lastMigration: { id: expect.stringMatching(/^\d{4}-/), appliedAt: expect.stringMatching(/Z$/) },
        startedAt: '2026-12-04T15:04:05.123Z', uptimeSeconds: 0, logLevel: 'silent',
      });
      expect(first.runtime.node).toBe(process.versions.node);
      expect(first.runtime.mongodb).toMatch(/^\d+\.\d+/);
      expect(first.runtime.freeDiskBytes).toBeGreaterThan(0);
      expect(first.database.reachable).toBe(true);
      expect(first.database.sizeBytes).toBeGreaterThan(0);
      expect(first.database.collections.find((entry) => entry.name === 'sessions')).toEqual({ name: 'sessions', count: 1 });
      expect(first.database.collections.map((entry) => entry.name)).toEqual(expect.arrayContaining(['projects', 'tasks', 'people', 'auditLog', 'settings', 'migrations']));
      expect(first.auth).toEqual({ sessions: 1 });
      expect(first.rateLimits).toEqual({ enabled: false, perAddress: 300, session: { read: 1200, write: 240, heavy: 40 }, token: { read: 240, write: 30, heavy: 20, inFlight: 8 }, tokenInFlightNow: 0 });
      expect(first.switches).toEqual({ mcpEnabled: true, mcpReadOnly: false, apiToken: true, nonDefaultLimits: [{ name: 'PP_RATE_TOKEN_WRITE_PER_MIN', value: 30, default: 60 }] });
      // the backup is one line; with no status file it is not set up, and the page says so
      expect(first.backup).toEqual({ configured: false, state: 'not_configured', lastSuccessAt: null, ageHours: null, fresh: false, maxAgeHours: 36, macCopy: 'never' });
      expect(first.notices).toEqual(['No backup is set up on this server.', 'The rate classes are switched off (a test process only).', 'PP_RATE_TOKEN_WRITE_PER_MIN is 30 (default 60).', 'The log level is silent (default info).']);
      // the counts so far: the wrong bearer value and the token's 403 above
      expect(first.events.last24h).toEqual({ since: '2026-12-04T15:04:05.123Z', failedLogins: 0, throttledLogins: 0, refusedTokens: 1, rateLimitHits: 0, forbidden: 1, errors: 0 });

      // a good backup, 12 hours old; the Mac has not reported
      writeFileSync(join(statusDir, 'last-run.json'), JSON.stringify(RUN));
      const read = async (): Promise<SystemStatus> => ((await app.inject({ method: 'GET', url: PATH, headers: { cookie } })).json() as { data: SystemStatus }).data;
      const good = await read();
      expect(good.backup).toEqual({ configured: true, state: 'success', lastSuccessAt: '2026-12-04T02:30:00.000Z', ageHours: 12, fresh: true, maxAgeHours: 36, macCopy: 'never' });
      expect(good.notices[0]).toBe('The Mac has not reported on its copy of the backups yet.');
      // events are counted as they are logged: a failed sign-in, an unexpected error
      expect((await app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: { origin: ORIGIN }, payload: { password: `${password}x` } })).statusCode).toBe(401);
      expect((await app.inject({ method: 'GET', url: '/api/v1/test/fail', headers: { cookie } })).statusCode).toBe(500);
      // two days on: the backup is old, the process has run for two days, and the counts of before have left the window
      clock.advance(25 * 3_600_000);
      const during = await read();
      expect(during.events.last24h).toMatchObject({ failedLogins: 0, errors: 0, refusedTokens: 0, forbidden: 0 });
      clock.advance(23 * 3_600_000);
      const old = await read();
      expect(old.backup).toMatchObject({ state: 'success', ageHours: 60, fresh: false });
      expect(old.notices).toContain('The last good backup is older than 36 hours.');
      expect(old.app.uptimeSeconds).toBe(48 * 3600);
      expect(old.events.last24h.since).toBe(new Date(Math.floor(clock.now().getTime() / 3_600_000) * 3_600_000 - 23 * 3_600_000).toISOString());

      // no secret, and nothing that says where the server is
      const everything = JSON.stringify([first, good, old]);
      for (const secret of [password, token, sessionSecret, TEST_MONGO_URI, statusDir, root, homedir(), hostname(), userInfo().username, db.databaseName, process.cwd(), 'mongodb://', SET, 'a'.repeat(64)]) {
        expect(everything.includes(secret), `the answer holds ${secret.slice(0, 12)}`).toBe(false);
      }
      expect(everything).not.toMatch(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b(?!\.)/); // no IPv4 address (a version has three parts)
    } finally {
      await close();
    }
  });

  it('OWN-D158-AC-06 [unit] the notices of the System page, rule by rule, and the hourly counts', () => {
    const base: Omit<SystemStatus, 'notices'> = {
      app: { version: '0.0.0', commit: 'abc1234', apiVersion: '1.66', environment: 'production', schemaVersion: 21, expectedSchemaVersion: 21, pendingMigrations: [], lastMigration: null, startedAt: '2026-12-04T02:00:00.000Z', uptimeSeconds: 1, logLevel: 'info' },
      runtime: { node: '24.18.1', mongodb: '8.0.4', freeDiskBytes: 1 },
      database: { reachable: true, sizeBytes: 1, collections: [] },
      events: { last24h: { since: '2026-12-04T02:00:00.000Z', failedLogins: 0, throttledLogins: 0, refusedTokens: 0, rateLimitHits: 0, forbidden: 0, errors: 0 } },
      auth: { sessions: 1 },
      rateLimits: { enabled: true, perAddress: 300, session: { read: 1200, write: 240, heavy: 40 }, token: { read: 240, write: 60, heavy: 20, inFlight: 8 }, tokenInFlightNow: 0 },
      backup: { configured: true, state: 'success', lastSuccessAt: '2026-12-04T02:30:00.000Z', ageHours: 1, fresh: true, maxAgeHours: 36, macCopy: 'ok' },
      switches: { mcpEnabled: true, mcpReadOnly: false, apiToken: true, nonDefaultLimits: [] },
    };
    expect(noticesOf(base)).toEqual([]);
    expect(noticesOf({ ...base, database: { ...base.database, reachable: false } })).toEqual(['The database does not answer.']);
    expect(noticesOf({ ...base, app: { ...base.app, schemaVersion: 20, pendingMigrations: ['0022-next'] } })).toEqual(['The database is at schema version 20; this version of the application expects 21.', '1 migration has not been applied.']);
    expect(noticesOf({ ...base, backup: { ...base.backup, state: 'failed', fresh: false } })).toEqual(['The last backup run failed.', 'The last good backup is older than 36 hours.']);
    expect(noticesOf({ ...base, backup: { ...base.backup, state: 'interrupted' } })).toEqual(['The last backup run began and never ended.']);
    expect(noticesOf({ ...base, backup: { ...base.backup, state: 'unknown', lastSuccessAt: null, fresh: false } })).toEqual(['The status of the backup cannot be read.', 'There is no good backup yet.']);
    for (const [state, text] of [['quarantined', 'A copy of the backups on the Mac failed its check there.'], ['pull_failed', 'The last pull of the backups to the Mac did not complete.'], ['stale', 'The Mac has not reported on its copy of the backups for more than 3 days.'], ['unreadable', 'The report of the Mac on its copy of the backups cannot be read.']] as const) {
      expect(noticesOf({ ...base, backup: { ...base.backup, macCopy: state } })).toEqual([text]);
    }
    expect(noticesOf({ ...base, switches: { ...base.switches, apiToken: false, mcpEnabled: false } })).toEqual(['No API token is set: the API and the connector accept no token.', 'The connector (MCP) is switched off.']);
    expect(noticesOf({ ...base, switches: { ...base.switches, mcpReadOnly: true, nonDefaultLimits: [{ name: 'PP_RATE_GLOBAL_PER_MIN', value: 600, default: 300 }] } })).toEqual(['The connector (MCP) is read-only.', 'PP_RATE_GLOBAL_PER_MIN is 600 (default 300).']);
    expect(noticesOf({ ...base, app: { ...base.app, logLevel: 'debug' } })).toEqual(['The log level is debug (default info).']);

    // OWN-D166-AC-12: the two counts the page marks with a warning are said here too, so it never says that nothing needs attention above such a line
    const events = (more: Partial<SystemStatus['events']['last24h']>) => noticesOf({ ...base, events: { last24h: { ...base.events.last24h, ...more } } });
    expect(events({ throttledLogins: 1, errors: 2 })).toEqual(['1 sign-in was blocked after too many tries in the last 24 hours.', '2 unexpected errors in the last 24 hours.']);
    expect(events({ throttledLogins: 3, errors: 1 })).toEqual(['3 sign-ins were blocked after too many tries in the last 24 hours.', '1 unexpected error in the last 24 hours.']);
    expect(events({ failedLogins: 5, refusedTokens: 5, rateLimitHits: 5, forbidden: 5 })).toEqual([]);

    const clock = new TestClock(new Date('2026-12-04T10:30:00Z'));
    const counters = createEventCounters(clock);
    counters.record('rate.limited');
    counters.record('rate.limited');
    counters.record('auth.signin_blocked');
    expect(counters.last24h()).toEqual({ since: '2026-12-04T10:30:00.000Z', failedLogins: 0, throttledLogins: 1, refusedTokens: 0, rateLimitHits: 2, forbidden: 0, errors: 0 });
    clock.advance(23 * 3_600_000);
    counters.record('error');
    expect(counters.last24h()).toMatchObject({ since: '2026-12-04T10:30:00.000Z', rateLimitHits: 2, errors: 1 });
    clock.advance(3_600_000); // the 10 o'clock hour of the day before is out of the window
    expect(counters.last24h()).toEqual({ since: '2026-12-04T11:00:00.000Z', failedLogins: 0, throttledLogins: 0, refusedTokens: 0, rateLimitHits: 0, forbidden: 0, errors: 1 });
    expect(testEnv().rateLimits.enabled).toBe(false);

    // the commit: only a commit id written by the deploy is believed; anything else, or no file, reads as `dev`
    const file = join(root, 'build');
    expect(readBuild(file)).toBe('dev');
    for (const [text, read] of [['abc1234def56\n', 'abc1234def56'], ['abc1234-dirty', 'abc1234-dirty'], ['  0123456789abcdef0123456789abcdef01234567 ', '0123456789abcdef0123456789abcdef01234567'], ['v1.2.3', 'dev'], ['abc12', 'dev'], ['abc1234; rm -rf', 'dev'], ['', 'dev']] as const) {
      writeFileSync(file, text);
      expect(readBuild(file), JSON.stringify(text)).toBe(read);
    }
    expect(readBuild()).toBe('dev'); // this checkout was not deployed
  });
});

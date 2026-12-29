// OWN-D133: `system.backupStatus` over the status file of the backup job. The files are written by the job's own library, with synthetic values.
// OWN-D149 (R3-BACKUPCHECK): `macCopy`, the report of the owner's Mac in the same folder, which the server reads as untrusted input.
import { execFileSync } from 'node:child_process';
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEnv } from '../../src/config/env.ts';
import { systemBackupStatus } from '../../src/registry/system.ts';
import { BACKUP_MAX_AGE_HOURS, MAC_CLOCK_TOLERANCE_MINUTES, MAC_COPY_STATES, MAC_REPORT_MAX_BYTES, MAC_SILENT_DAYS, createBackupStatusService } from '../../src/services/backup-status.ts';
import { fixedClock } from '../../src/services/clock.ts';
import { ownerPrincipal } from '../../src/services/context.ts';
import type { Role } from '../../src/registry/types.ts';
import { randomSecrets, signIn } from '../support/access.ts';
import { buildTestApp } from '../support/test-app.ts';
import type { TestApp } from '../support/test-app.ts';
import { dropTestDbs } from '../support/testdb.ts';

const NOW = new Date('2026-12-04T15:04:05.123Z'); // the clock of buildTestApp
const SET = 'pp-20261204T023000Z-d';
const AT = '2026-12-04T02:30:00Z';
const PATH = '/api/v1/system/backup-status';
const root = mkdtempSync(join(tmpdir(), 'pp-status-'));
const statusDir = join(root, 'status');
const secrets = randomSecrets();
let t: TestApp;
let cookie = '';

const lastSuccess = { backup: SET, at: AT, archive: `${SET}.archive.gz.age`, bytes: 1234, sha256: 'a'.repeat(64) };
const RUN = { formatVersion: 1, state: 'success', startedAt: AT, finishedAt: AT, error: null, lastSuccess, ageSeconds: 0 };
const put = (value: unknown): void => writeFileSync(join(statusDir, 'last-run.json'), typeof value === 'string' ? value : JSON.stringify(value));
const NOTHING = { lastSuccessAt: null, backupName: null, ageHours: null, fresh: false, maxAgeHours: 36 };

beforeAll(async () => {
  mkdirSync(statusDir);
  t = await buildTestApp({ realAccess: true, env: { PP_STATUS_DIR: statusDir, PP_APP_PASSWORD: secrets.password, PP_API_TOKEN: secrets.token } });
  cookie = (await signIn(t.app, secrets.password)).cookie;
});
afterAll(async () => {
  await t.close();
  rmSync(root, { recursive: true, force: true });
  await dropTestDbs();
});

describe('system.backupStatus', () => {
  /** The server's own part of the answer; `macCopy` has its own tests below. */
  const read = async (): Promise<Record<string, unknown>> => {
    const response = await t.app.inject({ method: 'GET', url: PATH, headers: { cookie } });
    expect(response.statusCode, response.body).toBe(200);
    const data = { ...(response.json() as { data: Record<string, unknown> }).data };
    expect(MAC_COPY_STATES).toContain((data.macCopy as { state: never }).state);
    delete data.macCopy;
    return data;
  };

  it('OWN-D133-AC-01 [api] the last run, its age against 36 hours, and the states not set up, failed, running, cut off and unreadable; no path, hash, size or error text leaves the server', async () => {
    expect(await read()).toEqual({ configured: false, state: 'not_configured', ...NOTHING });
    put(RUN);
    expect(await read()).toEqual({ configured: true, state: 'success', lastSuccessAt: '2026-12-04T02:30:00.000Z', backupName: SET, ageHours: 12, fresh: true, maxAgeHours: 36 });

    const hoursAgo = (hours: number): string => new Date(NOW.getTime() - hours * 3_600_000).toISOString();
    const aged = async (hours: number): Promise<unknown[]> => {
      put({ ...RUN, lastSuccess: { ...lastSuccess, at: hoursAgo(hours) } });
      const data = await read();
      return [data.ageHours, data.fresh];
    };
    expect([await aged(36), await aged(36.01), await aged(0.5), await aged(-0.5), await aged(-2)]).toEqual([[36, true], [36, false], [0, true], [0, true], [0, false]]);

    put({ ...RUN, state: 'failed', error: 'cannot reach secret-host /home/x' });
    const failed = await t.app.inject({ method: 'GET', url: PATH, headers: { cookie } });
    expect(failed.json().data).toMatchObject({ state: 'failed', backupName: SET, fresh: true });
    for (const kept of ['secret-host', '/home/x', 'archive.gz', 'aaaa', '1234', root]) expect(failed.body).not.toContain(kept);

    put({ ...RUN, state: 'running', startedAt: hoursAgo(1) });
    expect((await read()).state).toBe('running');
    put({ ...RUN, state: 'running', startedAt: hoursAgo(4) });
    expect((await read()).state).toBe('interrupted');
    put({ ...RUN, state: 'running', startedAt: hoursAgo(1), lastSuccess: null });
    expect(await read()).toEqual({ configured: true, state: 'running', ...NOTHING });
    for (const damaged of ['{"state":', '[]', 'null', { state: 'odd' }]) {
      put(damaged);
      expect(await read(), JSON.stringify(damaged)).toEqual({ configured: true, state: 'unknown', ...NOTHING });
    }
    for (const bad of [{ ...lastSuccess, backup: '../../etc/passwd' }, { ...lastSuccess, at: 'yesterday' }]) {
      put({ ...RUN, lastSuccess: bad });
      expect(await read()).toEqual({ configured: true, state: 'success', ...NOTHING });
    }
  });

  it('OWN-D133-AC-02 [api] only the owner in a browser session reads it: nobody signed in is 401, the token 403 session_required, another role 403; it is no MCP tool', async () => {
    put(RUN);
    expect((await t.app.inject({ method: 'GET', url: PATH })).statusCode).toBe(401);
    const token = await t.app.inject({ method: 'GET', url: PATH, headers: { authorization: `Bearer ${secrets.token}` } });
    expect([token.statusCode, token.json().code]).toEqual([403, 'session_required']);
    const service = createBackupStatusService({ statusDir, clock: fixedClock(NOW) });
    const owner = ownerPrincipal('ui', 'Owner');
    expect((await service.get(owner)).state).toBe('success');
    for (const role of ['planner', 'contributor', 'viewer'] as Role[]) await expect(service.get({ ...owner, access: { ...owner.access, role } }), role).rejects.toMatchObject({ code: 'forbidden' });
    expect(systemBackupStatus).toMatchObject({ mcp: null, mutating: false, authz: { minRole: 'owner', group: 'G12' } });
  });

  it('the limit is the one of the backup scripts, and the folder has a default on a production server only', async () => {
    const lib = (await import(new URL('../../../../deploy/backup/backup-lib.mjs', import.meta.url).href)) as { MAX_AGE_HOURS: number };
    expect(BACKUP_MAX_AGE_HOURS).toBe(lib.MAX_AGE_HOURS);
    const base = { NODE_ENV: 'test', PP_PUBLIC_BASE_URL: 'https://plan.internal.test', PP_MONGODB_URI: 'mongodb://127.0.0.1:27017/', PP_SESSION_SECRET: 's'.repeat(48) };
    expect(loadEnv(base).statusDir).toBeNull();
    const production = { ...base, NODE_ENV: 'production', PP_MONGODB_USERNAME: 'u', PP_MONGODB_PASSWORD: 'for-tests-only', PP_APP_PASSWORD: 'for-tests-only-too', PP_TRUSTED_PROXY: '10.0.0.2' };
    expect(loadEnv(production).statusDir).toBe(join(homedir(), 'apps/pm/backups/status'));
    expect(() => loadEnv({ ...base, PP_STATUS_DIR: 'backups' })).toThrow(/PP_STATUS_DIR: must be an absolute path/);
  });
});

describe('OWN-D149 system.backupStatus: the report of the owner\'s Mac', () => {
  interface Lib {
    macCopyState: (dir: string, now: Date) => Record<string, unknown>;
    checkMacCopy: (dir: string, now: Date) => { level: string; detail: string };
    macReport: (dir: string, result: string, now: Date) => Record<string, unknown>;
    MAC_SILENT_DAYS: number; MAC_REPORT_MAX_BYTES: number; MAC_CLOCK_TOLERANCE_MINUTES: number; MAC_REPORT_RESULTS: string[];
  }
  let lib: Lib;
  const FILE = join(statusDir, 'mac-copy.json');
  const OLDER = 'pp-20261203T023000Z-d';
  const NONE = { checkedAt: null, newestSet: null, sets: null, holdsNewest: null, silentDays: null };
  const ago = (ms: number): string => new Date(NOW.getTime() - ms).toISOString();
  const HOUR = 3_600_000;
  const DAY = 24 * HOUR;
  const REPORT = { formatVersion: 1, at: '2026-12-04T14:00:05Z', result: 'ok', newestSet: SET, sets: 21 };
  const clear = (): void => {
    for (const name of ['mac-copy.json', 'history.jsonl']) rmSync(join(statusDir, name), { recursive: true, force: true });
    for (const set of [SET, OLDER]) rmSync(join(root, `${set}.manifest.json`), { force: true });
  };
  const say = (value: unknown): void => {
    rmSync(FILE, { recursive: true, force: true });
    writeFileSync(FILE, typeof value === 'string' ? value : JSON.stringify(value));
  };
  /** The answer of the API, which must equal what the library of the scripts reads from the same folder (verify-prod.sh uses that one). */
  const copy = async (): Promise<Record<string, unknown>> => {
    const response = await t.app.inject({ method: 'GET', url: PATH, headers: { cookie } });
    expect(response.statusCode, response.body).toBe(200);
    const { macCopy } = (response.json() as { data: { macCopy: Record<string, unknown> } }).data;
    expect(lib.macCopyState(root, NOW), 'the library and the API read the report alike').toEqual(macCopy);
    return macCopy;
  };

  beforeAll(async () => {
    lib = (await import(new URL('../../../../deploy/backup/backup-lib.mjs', import.meta.url).href)) as Lib;
  });

  it('OWN-D149-AC-01 [api] every state: never, ok, quarantined, pull_failed and stale after 3 days of silence; whether the Mac holds the newest backup; only the six members leave the server', async () => {
    clear();
    rmSync(join(statusDir, 'last-run.json'), { force: true });
    say(REPORT);
    expect(await copy(), 'a server without backups has no copy to report on').toEqual({ state: 'never', ...NONE });
    put(RUN);
    clear();
    expect(await copy()).toEqual({ state: 'never', ...NONE });

    say(REPORT);
    expect(await copy()).toEqual({ state: 'ok', checkedAt: '2026-12-04T14:00:05.000Z', newestSet: SET, sets: 21, holdsNewest: true, silentDays: 0 });
    // a report from before the night's backup: the Mac's newest is yesterday's, which is still in the folder
    writeFileSync(join(root, `${OLDER}.manifest.json`), '{}');
    say({ ...REPORT, at: ago(2 * DAY + HOUR), newestSet: OLDER, sets: 20 });
    expect(await copy()).toMatchObject({ state: 'ok', newestSet: OLDER, sets: 20, holdsNewest: false, silentDays: 2 });
    say({ ...REPORT, newestSet: null, sets: 0 });
    expect(await copy()).toMatchObject({ state: 'ok', newestSet: null, sets: 0, holdsNewest: false });

    say({ ...REPORT, result: 'quarantined' });
    expect(await copy()).toMatchObject({ state: 'quarantined', newestSet: SET, sets: 21, holdsNewest: true });
    say({ ...REPORT, result: 'pull_failed', at: '2026-12-04T14:00:05.250Z' });
    expect(await copy()).toMatchObject({ state: 'pull_failed', checkedAt: '2026-12-04T14:00:05.250Z', newestSet: SET });

    // silence: exactly three days is not yet a warning; longer is, whatever the old report said, and nothing of its content is passed on
    say({ ...REPORT, at: ago(MAC_SILENT_DAYS * DAY) });
    expect(await copy()).toMatchObject({ state: 'ok', silentDays: 3 });
    for (const result of ['ok', 'quarantined', 'pull_failed']) {
      say({ ...REPORT, result, at: ago(MAC_SILENT_DAYS * DAY + 1000) });
      expect(await copy(), result).toEqual({ state: 'stale', ...NONE, checkedAt: ago(MAC_SILENT_DAYS * DAY + 1000), silentDays: 3 });
    }
    say({ ...REPORT, at: ago(40 * DAY), newestSet: 'pp-20261025T023000Z-w', sets: 3 }); // a set long gone from the server: still "silent", not "unreadable"
    expect(await copy()).toMatchObject({ state: 'stale', silentDays: 40, newestSet: null, sets: null });

    // the server's own status is unreadable or names no good backup: the report is still read, and "holds the newest" is unknown
    writeFileSync(join(root, `${SET}.manifest.json`), '{}');
    say(REPORT);
    for (const damaged of ['{"state":', { ...RUN, lastSuccess: null }]) {
      put(damaged);
      expect(await copy(), JSON.stringify(damaged)).toMatchObject({ state: 'ok', newestSet: SET, holdsNewest: null });
    }
    put(RUN);

    const response = await t.app.inject({ method: 'GET', url: PATH, headers: { cookie } });
    expect(Object.keys((response.json() as { data: { macCopy: object } }).data.macCopy).sort()).toEqual(['checkedAt', 'holdsNewest', 'newestSet', 'sets', 'silentDays', 'state']);
    for (const kept of [root, 'mac-copy', 'archive.gz', 'aaaa', '1234']) expect(response.body).not.toContain(kept);
    expect([lib.MAC_SILENT_DAYS, lib.MAC_REPORT_MAX_BYTES, lib.MAC_CLOCK_TOLERANCE_MINUTES]).toEqual([MAC_SILENT_DAYS, MAC_REPORT_MAX_BYTES, MAC_CLOCK_TOLERANCE_MINUTES]);
    expect(MAC_COPY_STATES.slice(0, 3)).toEqual(lib.MAC_REPORT_RESULTS);
  });

  it('OWN-D149-AC-02 [api] the report is untrusted input: too large, not JSON, the wrong shape, an unknown or a missing member, a bad set name, a time in the future, a set this server never made, a link, a pipe, a folder and a file that cannot be read all read as "unreadable", never as good', async () => {
    clear();
    put(RUN);
    const unreadable = async (why: string): Promise<void> => expect(await copy(), why).toEqual({ state: 'unreadable', ...NONE });
    say(REPORT);
    expect((await copy()).state).toBe('ok');

    // size: the limit itself is read, one byte more is not (padding is white space, so the JSON is good either way)
    const padded = (bytes: number): string => JSON.stringify(REPORT).padEnd(bytes, ' ');
    say(padded(MAC_REPORT_MAX_BYTES));
    expect((await copy()).state).toBe('ok');
    say(padded(MAC_REPORT_MAX_BYTES + 1));
    await unreadable('one byte too large');
    say(`{"formatVersion":1,"at":"2026-12-04T14:00:05Z","result":"ok","newestSet":"${SET}","sets":21,"pad":"${'x'.repeat(5_000_000)}"}`);
    await unreadable('five megabytes');

    for (const text of ['', '{"formatVersion":1,', 'ok', '\ufeff' + JSON.stringify(REPORT), '[]', 'null', '"ok"', '7', JSON.stringify([REPORT])]) {
      say(text);
      await unreadable(`not a report: ${text.slice(0, 20)}`);
    }
    const changed: [string, Record<string, unknown>][] = [
      ['an unknown member', { ...REPORT, error: 'rsync: connection refused by planner-host' }],
      ['an unknown member that looks harmless', { ...REPORT, note: '' }],
      ['a path', { ...REPORT, dest: '/Users/someone/Backups' }],
      ['another format', { ...REPORT, formatVersion: 2 }],
      ['a format as text', { ...REPORT, formatVersion: '1' }],
      ['a result of the server', { ...REPORT, result: 'success' }],
      ['a result that is no code', { ...REPORT, result: 'ok; rm -rf' }],
      ['a count as text', { ...REPORT, sets: '21' }],
      ['a negative count', { ...REPORT, sets: -1 }],
      ['a count that is no whole number', { ...REPORT, sets: 1.5 }],
      ['a huge count', { ...REPORT, sets: 10_001 }],
      ['sets without a newest one', { ...REPORT, newestSet: null }],
      ['a newest one without sets', { ...REPORT, sets: 0 }],
      ['a set name with a path', { ...REPORT, newestSet: '../../etc/passwd' }],
      ['a set name with a suffix', { ...REPORT, newestSet: `${SET}.manifest.json` }],
      ['a set name of another class', { ...REPORT, newestSet: 'pp-20261204T023000Z-x' }],
      ['a set name that is a number', { ...REPORT, newestSet: 20261204 }],
      ['a time that is no time', { ...REPORT, at: 'yesterday' }],
      ['a time that is no date', { ...REPORT, at: '2026-13-45T25:00:00Z' }],
      ['a time in another zone', { ...REPORT, at: '2026-12-04T09:00:05-05:00' }],
      ['a time as a number', { ...REPORT, at: 1_796_000_000 }],
      ['a time in the future', { ...REPORT, at: ago(-(MAC_CLOCK_TOLERANCE_MINUTES * 60_000 + 1000)) }],
      ['a time far in the future', { ...REPORT, at: '2031-01-01T00:00:00Z' }],
      ['a set this server never made', { ...REPORT, newestSet: 'pp-20261204T033000Z-d' }],
      ['a set of the future', { ...REPORT, newestSet: 'pp-20270101T023000Z-d' }],
    ];
    for (const [why, report] of changed) {
      say(report);
      await unreadable(why);
    }
    for (const member of Object.keys(REPORT)) {
      say(Object.fromEntries(Object.entries(REPORT).filter(([name]) => name !== member)));
      await unreadable(`without ${member}`);
    }
    // a clock that is a little ahead is accepted
    say({ ...REPORT, at: ago(-(MAC_CLOCK_TOLERANCE_MINUTES * 60_000 - 1000)) });
    expect(await copy()).toMatchObject({ state: 'ok', silentDays: 0 });

    // "made by this server": the last good backup, a set in the backup folder, or a good backup of the status history; a folder of that name does not count
    const earlier = { ...REPORT, newestSet: OLDER };
    say(earlier);
    await unreadable('not in the folder, not in the history');
    mkdirSync(join(root, `${OLDER}.manifest.json`));
    await unreadable('a folder with the name of a manifest');
    rmSync(join(root, `${OLDER}.manifest.json`), { recursive: true });
    appendFileSync(join(statusDir, 'history.jsonl'), `not json\n${JSON.stringify({ ...RUN, state: 'failed', lastSuccess: null })}\n${JSON.stringify({ ...RUN, lastSuccess: { ...lastSuccess, backup: OLDER } })}\n`);
    expect(await copy()).toMatchObject({ state: 'ok', newestSet: OLDER, holdsNewest: false });
    rmSync(join(statusDir, 'history.jsonl'));
    writeFileSync(join(root, `${OLDER}.manifest.json`), '{}');
    expect(await copy()).toMatchObject({ state: 'ok', newestSet: OLDER });

    // not a plain file: a link is never followed (not even to a good report), a pipe does not hold the request, a folder is no report
    const outside = join(root, 'outside.json');
    writeFileSync(outside, JSON.stringify(REPORT));
    rmSync(FILE);
    symlinkSync(outside, FILE);
    await unreadable('a link to a good report outside the status folder');
    rmSync(FILE);
    symlinkSync(join(statusDir, 'gone.json'), FILE);
    await unreadable('a link to nothing');
    rmSync(FILE);
    execFileSync('mkfifo', [FILE]);
    await unreadable('a named pipe');
    rmSync(FILE);
    mkdirSync(FILE);
    await unreadable('a folder');
    say(REPORT);
    chmodSync(FILE, 0o000);
    if (process.getuid?.() !== 0) await unreadable('a file this user may not read');
    chmodSync(FILE, 0o600);
    expect((await copy()).state).toBe('ok');
    rmSync(outside);
  });

  it('OWN-D149-AC-03 [api] the Mac\'s copy is the owner\'s to see, in a browser session only: nobody signed in, the token and every other role get nothing; it is in no health answer and no MCP tool', async () => {
    clear();
    put(RUN);
    say({ ...REPORT, result: 'quarantined' });
    const anonymous = await t.app.inject({ method: 'GET', url: PATH });
    const token = await t.app.inject({ method: 'GET', url: PATH, headers: { authorization: `Bearer ${secrets.token}` } });
    expect([anonymous.statusCode, token.statusCode, token.json().code]).toEqual([401, 403, 'session_required']);
    for (const refused of [anonymous, token]) for (const kept of ['macCopy', 'quarantined', SET]) expect(refused.body).not.toContain(kept);
    const service = createBackupStatusService({ statusDir, clock: fixedClock(NOW) });
    const owner = ownerPrincipal('ui', 'Owner');
    expect((await service.get(owner)).macCopy.state).toBe('quarantined');
    for (const role of ['planner', 'contributor', 'viewer'] as Role[]) await expect(service.get({ ...owner, access: { ...owner.access, role } }), role).rejects.toMatchObject({ code: 'forbidden' });
    for (const path of ['/healthz', '/readyz', '/api/v1/version']) {
      const health = await t.app.inject({ method: 'GET', url: path });
      for (const kept of ['macCopy', 'quarantined', 'mac-copy', SET]) expect(health.body, path).not.toContain(kept);
    }
    expect(systemBackupStatus).toMatchObject({ mcp: null, mutating: false, rest: { sessionOnly: true }, authz: { minRole: 'owner', group: 'G12' } });
    // reading changes nothing: the report is as it was
    await copy();
    expect(JSON.parse(readFileSync(FILE, 'utf8'))).toEqual({ ...REPORT, result: 'quarantined' });
  });

  it('OWN-D149-AC-04 [api] the report the Mac writes holds five members and nothing else, and verify-prod\'s reading fails on a quarantined copy only', () => {
    clear();
    put(RUN);
    const made = lib.macReport(root, 'ok', NOW);
    expect(made).toEqual({ formatVersion: 1, at: '2026-12-04T15:04:05Z', result: 'ok', newestSet: null, sets: 0 });
    writeFileSync(join(root, `${OLDER}.manifest.json`), '{}');
    writeFileSync(join(root, `${SET}.manifest.json`), '{}');
    expect(lib.macReport(root, 'quarantined', NOW)).toEqual({ formatVersion: 1, at: '2026-12-04T15:04:05Z', result: 'quarantined', newestSet: SET, sets: 2 });
    expect(() => lib.macReport(root, 'failed', NOW)).toThrow(/not one of/);

    const level = (report: unknown): string => {
      if (report === null) rmSync(FILE, { force: true });
      else say(report);
      return lib.checkMacCopy(root, NOW).level;
    };
    expect([level(null), level(REPORT), level({ ...REPORT, result: 'quarantined' }), level({ ...REPORT, result: 'pull_failed' }), level({ ...REPORT, at: ago(5 * DAY) }), level('{')]).toEqual(['warn', 'pass', 'fail', 'warn', 'warn', 'warn']);
    say({ ...REPORT, at: ago(5 * DAY) });
    expect(lib.checkMacCopy(root, NOW).detail).toBe('the Mac has not reported for 5 days (limit 3); it may be off');
    clear();
  });
});


// R4-BACKUP (OWN-D110): the backup scripts of deploy/backup, their file library, the `pp` commands they call and the backup items of `pp verify`.
// The shell tests run the real scripts against a throwaway home folder with stand-ins for docker, age, ssh, security, launchctl and crontab on the PATH:
// nothing here reaches a server, the Keychain, launchd or a crontab. The keys are made up and the data is the synthetic fixture.
import { execFile, spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { gzipSync } from 'node:zlib';
import type { Db } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FIXTURE_NOW, loadFixture } from '../../../../fixtures/synthetic/loader.ts';
import { NOT_EXPORTED, describeDatabase, exportDatabase, parseExport, runBackup, stringifyExport } from '../../cli/backup.ts';
import { runVerify } from '../../cli/verify.ts';
import { runMigrations } from '../../src/db/migrations.ts';
import { fixedClock } from '../../src/services/clock.ts';
import { createServices } from '../../src/services/create-services.ts';
import { TEST_MONGO_URI, createTestDb, dropTestDbs } from '../support/testdb.ts';

const exec = promisify(execFile);
const APP = fileURLToPath(new URL('../../../../', import.meta.url));
const BACKUP = join(APP, 'deploy/backup');
const SCRIPTS = ['common.sh', 'pp-backup.sh', 'install-server.sh', 'mac-setup.sh', 'mac-pull.sh', 'restore-drill.sh'];

interface Lib {
  setName: (date: Date) => string;
  mongoConfig: (env: Record<string, string>) => string;
  filesToDelete: (names: string[], keep?: { d: number; w: number; m: number }) => string[];
  keepFrom: (env: Record<string, string>) => { d: number; w: number; m: number };
  setProblems: (dir: string, set: string) => string[];
  nameProblem: (set: string, now: Date) => string | null;
  buildManifest: (input: { dir: string; set: string; describe: object; label: string; createdAt: string }) => { files: { name: string }[] };
  checkStatus: (dir: string, now: Date) => { ok: boolean; detail: string };
  localTargetProblem: (uri: string, published?: string) => string | null;
  writeStatus: (dir: string, input: { state: string; startedAt: string; now: Date; error?: string; backup?: string }) => { lastSuccess: { backup: string } | null };
  macReport: (dir: string, result: string, now: Date) => Record<string, unknown>;
  macCopyState: (dir: string, now: Date) => Record<string, unknown>;
}
let lib: Lib;
let db: Db;
const dirs: string[] = [];
const tmp = (): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'pp-backup-')));
  dirs.push(dir);
  return dir;
};
beforeAll(async () => {
  lib = (await import(join(BACKUP, 'backup-lib.mjs'))) as Lib;
  db = await createTestDb('backup');
  await runMigrations(db);
  await loadFixture(db, { target: 'plan', uri: TEST_MONGO_URI, dbName: db.databaseName, nodeEnv: 'test' });
}, 120_000);
afterAll(async () => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  await dropTestDbs();
});

const HEADER = 'age-encryption.org/v1\n';
const RECIPIENT = `age1${'q'.repeat(58)}`;
const DESCRIBE = { database: 'plan_db', source: 'test', schemaVersion: 1, migrations: ['0001-x'], counts: { projects: 1 }, latestAuditLogId: null };

/** A whole, valid set of three files in `dir`. */
function makeSet(dir: string, set: string, createdAt: string, describeDb: object = DESCRIBE): void {
  for (const part of ['archive.gz.age', 'json.age']) writeFileSync(join(dir, `${set}.${part}`), `${HEADER}${set}`, { mode: 0o600 });
  writeFileSync(join(dir, `${set}.manifest.json`), JSON.stringify(lib.buildManifest({ dir, set, describe: describeDb, label: '', createdAt })), { mode: 0o600 });
}

describe('backup-lib.mjs', () => {
  it('R4-BACKUP names: UTC stamp, and monthly beats weekly beats daily (OPS-320)', () => {
    expect(lib.setName(new Date('2026-12-26T02:30:05.678Z'))).toBe('pp-20261226T023005Z-d');
    expect(lib.setName(new Date('2026-12-27T02:30:00Z'))).toBe('pp-20261227T023000Z-w'); // a Sunday
    expect(lib.setName(new Date('2026-11-01T02:30:00Z'))).toBe('pp-20261101T023000Z-m'); // a Sunday and the 1st
    const now = new Date('2026-12-26T12:00:00Z');
    expect(lib.nameProblem('pp-20261226T023005Z-d', now)).toBeNull();
    expect(lib.nameProblem('pp-20261228T023005Z-d', now)).toMatch(/future/);
    for (const set of ['pp-20261226T023005Z-m', 'pp-20261227T023000Z-d', 'pp-20261399T023000Z-d']) expect(lib.nameProblem(set, now), set).toMatch(/not one/);
  });

  it('R4-BACKUP retention: 400 nights leave 14 daily, 8 weekly and 12 monthly; extra runs on a day push nothing out; unfinished sets and other files count for nothing', () => {
    const parts = ['archive.gz.age', 'json.age', 'manifest.json'];
    const nights = Array.from({ length: 400 }, (_, index) => lib.setName(new Date(Date.UTC(2025, 10, 20 + index, 2, 30))));
    const names = nights.flatMap((set) => parts.map((part) => `${set}.${part}`));
    const deleted = new Set(lib.filesToDelete(names));
    const kept = nights.filter((set) => !deleted.has(`${set}.manifest.json`));
    const tagged = (tag: string, from = kept): string[] => from.filter((set) => set.endsWith(`-${tag}`));
    expect([tagged('d').length, tagged('w').length, tagged('m').length]).toEqual([14, 8, 12]);
    for (const tag of ['d', 'w', 'm']) expect(tagged(tag)).toEqual(tagged(tag, nights).slice(-tagged(tag).length)); // the newest of each
    expect(deleted.size % 3).toBe(0); // whole sets go
    expect(kept).toContain(nights.at(-1));

    const day = (n: number, time = '023000'): string => `pp-202612${String(n).padStart(2, '0')}T${time}Z-d`;
    const manifests = [day(1), day(2), day(3), day(3, '100000'), day(3, '110000')].map((set) => `${set}.manifest.json`);
    expect(lib.filesToDelete(manifests, { d: 3, w: 1, m: 1 })).toEqual([]);
    expect(lib.filesToDelete(manifests, { d: 2, w: 1, m: 1 })).toEqual([`${day(1)}.manifest.json`]);
    // newer sets without a manifest do not push out the one good backup
    expect(lib.filesToDelete([`${day(1)}.manifest.json`, `${day(1)}.archive.gz.age`, `${day(5)}.archive.gz.age`], { d: 1, w: 1, m: 1 })).toEqual([]);
    expect(lib.filesToDelete(['notes.txt', '../pp-20200101T000000Z-d.json.age', 'pp-20200101T000000Z-d.json', ...manifests], { d: 1, w: 1, m: 1 })).toEqual([`${day(1)}.manifest.json`, `${day(2)}.manifest.json`]);

    expect(lib.keepFrom({})).toEqual({ d: 14, w: 8, m: 12 });
    expect(lib.keepFrom({ PP_BACKUP_KEEP_DAILY: '30' }).d).toBe(30);
    for (const bad of ['0', '-1', 'x', '1.5']) expect(() => lib.keepFrom({ PP_BACKUP_KEEP_DAILY: bad }), bad).toThrow(/PP_BACKUP_KEEP_DAILY/);
  });

  it('R4-BACKUP manifest: a changed, missing or unencrypted file, a foreign file name and a missing manifest are all named', () => {
    const dir = tmp();
    const set = 'pp-20261226T023000Z-d';
    makeSet(dir, set, '2026-12-26T02:30:00Z');
    expect(lib.setProblems(dir, set)).toEqual([]);
    writeFileSync(join(dir, `${set}.json.age`), 'changed');
    expect(lib.setProblems(dir, set)).toEqual([`${set}.json.age does not match the manifest`]);
    rmSync(join(dir, `${set}.json.age`));
    expect(lib.setProblems(dir, set)).toEqual([`${set}.json.age is missing`]);
    writeFileSync(join(dir, `${set}.archive.gz.age`), 'plaintext');
    writeFileSync(join(dir, `${set}.manifest.json`), JSON.stringify(lib.buildManifest({ dir, set, describe: DESCRIBE, label: '', createdAt: 'x' })));
    expect(lib.setProblems(dir, set)).toEqual([`${set}.archive.gz.age is not encrypted`]);
    const manifest = JSON.parse(readFileSync(join(dir, `${set}.manifest.json`), 'utf8')) as { files: { name: string; sha256: string }[] };
    manifest.files.push({ name: '../../etc/passwd', sha256: 'a'.repeat(64) });
    writeFileSync(join(dir, `${set}.manifest.json`), JSON.stringify(manifest));
    expect(lib.setProblems(dir, set)).toEqual(['the manifest names a bad file']);
    expect(lib.setProblems(dir, 'pp-20200101T000000Z-d')).toEqual(['no manifest']);
  });

  it('R4-BACKUP status: a failed run keeps the last good backup; the check fails on a failure, an age over 36 h, a dead run, a loose mode, a damaged file and no status', () => {
    const dir = tmp();
    mkdirSync(join(dir, 'status'));
    const at = (hours: number): Date => new Date(Date.parse('2026-12-26T02:30:00Z') + hours * 3_600_000);
    const startedAt = at(0).toISOString();
    const set = 'pp-20261226T023000Z-d';
    expect(lib.checkStatus(dir, at(1))).toEqual({ ok: false, detail: 'the status file is missing or unreadable' });
    makeSet(dir, set, startedAt);
    lib.writeStatus(dir, { state: 'success', startedAt, now: at(0), backup: set });
    expect(statSync(join(dir, 'status/last-run.json')).mode & 0o777).toBe(0o600);
    expect(lib.checkStatus(dir, at(35)).ok).toBe(true);
    expect(lib.checkStatus(dir, at(37)).detail).toMatch(/37 h old, limit 36 h/);
    chmodSync(join(dir, `${set}.archive.gz.age`), 0o644);
    expect(lib.checkStatus(dir, at(1)).detail).toMatch(/not mode 600/);
    chmodSync(join(dir, `${set}.archive.gz.age`), 0o600);
    lib.writeStatus(dir, { state: 'running', startedAt: at(24).toISOString(), now: at(24) });
    expect(lib.checkStatus(dir, at(25)).ok).toBe(true);
    expect(lib.checkStatus(dir, at(28)).detail).toMatch(/did not finish/);
    expect(lib.writeStatus(dir, { state: 'failed', startedAt, now: at(25), error: 'the dump failed' }).lastSuccess?.backup).toBe(set);
    expect(lib.checkStatus(dir, at(25)).detail).toBe('the last run failed (the dump failed)');
    lib.writeStatus(dir, { state: 'success', startedAt, now: at(1), backup: set });
    writeFileSync(join(dir, `${set}.archive.gz.age`), 'gone bad');
    expect(lib.checkStatus(dir, at(1)).detail).toMatch(/does not match the manifest/);
    expect(readFileSync(join(dir, 'status/history.jsonl'), 'utf8').trim().split('\n')).toHaveLength(3); // running is not history
  });

  it('R4-BACKUP connection: the tools\' config is one line for the container\'s own port, credentials encoded, the authentication database kept', () => {
    const line = lib.mongoConfig({ PP_MONGODB_URI: 'mongodb://127.0.0.1:27999/?replicaSet=rs0&authSource=appdb', PP_MONGODB_USERNAME: 'app', PP_MONGODB_PASSWORD: 'a/b:c@d"e' });
    expect(line).toBe(`uri: "mongodb://${'app'}:${encodeURIComponent('a/b:c@d"e')}@127.0.0.1:27017/?directConnection=true&authSource=appdb"\n`);
    expect(lib.mongoConfig({ PP_MONGODB_URI: 'mongodb://127.0.0.1:27017/' })).toBe('uri: "mongodb://127.0.0.1:27017/?directConnection=true"\n');
    expect(() => lib.mongoConfig({})).toThrow('PP_MONGODB_URI is not set');
  });
});

describe('pp export-json, backup:describe, backup:scratch and the backup items of pp verify', () => {
  const backup = async (command: string, argv: string[], handle: Db): Promise<{ code: number; out: string; err: string }> => {
    let out = '';
    let err = '';
    const code = await runBackup(command, argv, { NODE_ENV: 'test' }, { open: async () => ({ db: handle, close: async () => undefined }), write: async (text) => { out += text; }, err: (line) => { err += line; } });
    return { code, out, err };
  };

  it('R4-BACKUP export-json: every collection of OPS-340 and no other, no secret member, dates and ids survive the text form', async () => {
    const result = await backup('export-json', [], db);
    expect(result.code, result.err).toBe(0);
    const exported = parseExport(result.out);
    for (const name of NOT_EXPORTED) expect(Object.keys(exported.collections)).not.toContain(name);
    for (const name of ['projects', 'tasks', 'auditLog', 'changeSets', 'changeFeed', 'counters', 'settings', 'users']) expect(Object.keys(exported.collections)).toContain(name);
    for (const user of exported.collections.users ?? []) for (const secret of ['passwordHash', 'totp', 'recoveryCodes']) expect(user).not.toHaveProperty(secret);
    expect(exported.collections.projects).toEqual(await db.collection('projects').find().sort({ _id: 1 }).toArray());
    expect(() => parseExport('{}')).toThrow(/not a Project Planner JSON export/);
  });

  it('R4-BACKUP scratch: only an empty pp_drill_ database is accepted, and usage errors are 2', async () => {
    expect((await backup('backup:scratch', ['--drop'], db)).err).toMatch(/refused: a scratch database name must start pp_drill_/);
    expect(await db.collection('projects').countDocuments()).toBeGreaterThan(0);
    for (const argv of [[], ['--check', '--drop'], ['--force']]) expect((await backup('backup:scratch', argv, db)).code, argv.join()).toBe(2);
    expect((await backup('export-json', ['--drop'], db)).code).toBe(2);
  });

  it('R4-BACKUP pp verify: with a manifest items 1 to 3 and 7 to 9 run and pass on an equal copy, and each fails on its own damage; without their input they are not run', async () => {
    const dir = tmp();
    const file = (name: string, value: unknown): string => {
      writeFileSync(join(dir, name), typeof value === 'string' ? value : JSON.stringify(value));
      return join(dir, name);
    };
    const run = async (argv: string[]): Promise<{ code: number; lines: string[]; err: string }> => {
      const lines: string[] = [];
      let err = '';
      const code = await runVerify(argv, {}, {
        open: async () => ({ db, close: async () => undefined }),
        services: (handle) => createServices({ db: handle, clock: fixedClock(new Date(FIXTURE_NOW)), config: { nodeEnv: 'test' } }),
        out: (line) => lines.push(line), err: (line) => { err += line; },
      });
      return { code, lines, err };
    };
    const line = (result: { lines: string[] }, item: number): string => result.lines.find((text) => text.includes(` (${item}) `) && ![4, 5, 6].includes(item)) ?? '';
    const manifest = await describeDatabase(db, { NODE_ENV: 'test' });
    const exported = await exportDatabase(db);
    const started = String(Math.floor(Date.now() / 1000) - 60);
    const all = ['--manifest', file('m', manifest), '--export', file('e', stringifyExport(exported)), '--live-counts', file('l', manifest), '--restore-exit', '0', '--restore-failed', '0', '--started-at', started];
    const with_ = (name: string, value: string): string[] => all.map((arg, index) => (all[index - 1] === name ? value : arg));

    const good = await run(all);
    expect(good.code, good.lines.join('\n')).toBe(0);
    expect(good.lines.at(-1)).toBe('pp verify: PASS (18 passed, 0 failed, 1 not run)');

    const bare = await run(['--manifest', join(dir, 'm')]);
    expect(bare.code).toBe(0);
    for (const item of [1, 7, 8, 9]) expect(line(bare, item)).toMatch(/^NOT RUN .*needs --/);

    const expectFail = async (item: number, argv: string[], detail: RegExp): Promise<void> => {
      const result = await run(argv);
      expect(result.code, String(item)).toBe(1);
      expect(result.lines.filter((text) => text.startsWith('FAIL')), String(item)).toHaveLength(1);
      expect(line(result, item)).toMatch(detail);
    };
    await expectFail(1, with_('--restore-failed', '3'), /3 documents failed/);
    await expectFail(2, with_('--manifest', file('m2', { ...manifest, migrations: [...manifest.migrations, '9999-later'] })), /1 missing \(9999-later\)/);
    const projects = manifest.counts.projects as number;
    await expectFail(3, with_('--manifest', file('m3', { ...manifest, counts: { ...manifest.counts, projects: projects + 1 } })), new RegExp(`projects: ${projects}, manifest ${projects + 1}`));
    await expectFail(3, with_('--manifest', file('m4', { ...manifest, counts: { ...manifest.counts, auditLog: (manifest.counts.auditLog as number) - 51 } })), /auditLog/);
    // a TTL collection may have been emptied by MongoDB since
    expect((await run(with_('--manifest', file('m5', { ...manifest, counts: { ...manifest.counts, sessions: 9 } })))).code).toBe(0);
    const more = structuredClone(exported);
    more.collections.projects?.push({ _id: 'prj_NOTRESTORED', version: 1 });
    await expectFail(7, with_('--export', file('e2', stringifyExport(more))), /projects prj_NOTRESTORED missing/);
    const newer = parseExport(stringifyExport(exported));
    for (const doc of newer.collections.projects as { version: number }[]) doc.version += 1;
    await expectFail(7, with_('--export', file('e3', stringifyExport(newer))), /older than exported/);
    await expectFail(8, with_('--live-counts', file('l2', { counts: { ...manifest.counts, projects: projects + 1 } })), /later changes do not explain/);
    expect((await run(with_('--live-counts', file('l3', { counts: { ...manifest.counts, projects: projects + 1, auditLog: (manifest.counts.auditLog as number) + 1 } })))).code).toBe(0);
    await expectFail(9, with_('--started-at', String(Number(started) - 151 * 60)), /limit 240/);

    // a document deleted between the export and the dump is explained by its audit record
    await db.collection('auditLog').insertOne({ _id: 'aud_DELETEFORTEST', entityId: 'prj_NOTRESTORED', action: 'delete' } as never, { bypassDocumentValidation: true });
    expect(line(await run(with_('--export', join(dir, 'e2'))), 7)).toMatch(/^PASS .*1 deleted since/);
    await db.collection('auditLog').deleteOne({ _id: 'aud_DELETEFORTEST' as never });

    for (const argv of [['--export', join(dir, 'e')], ['--manifest', join(dir, 'none')], ['--manifest', file('bad', '{}')], ['--manifest', join(dir, 'm'), '--restore-exit', '0'], with_('--started-at', 'x')]) {
      const result = await run(argv);
      expect(result.code, argv.join(' ')).toBe(2);
    }
  }, 120_000);
});

// ---- the scripts ------------------------------------------------------------------------------------------------------------

interface Result { code: number; stdout: string; stderr: string }
/** A throwaway home folder with stand-in programs; `log` collects every stand-in's arguments. */
function sandbox(): { home: string; log: () => string; stub: (name: string, body: string) => void; run: (script: string, args?: string[], extra?: Record<string, string>, input?: string) => Promise<Result> } {
  const home = tmp();
  const bin = join(home, 'stub');
  mkdirSync(bin);
  const log = join(home, 'calls');
  writeFileSync(log, '');
  const stub = (name: string, body: string): void => writeFileSync(join(bin, name), `#!/bin/bash\nprintf '%s ' "${name}" "$@" >>"${log}"; echo >>"${log}"\n${body}\n`, { mode: 0o755 });
  const run = (script: string, args: string[] = [], extra: Record<string, string> = {}, input = ''): Promise<Result> =>
    new Promise((resolve) => {
      const env = { PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`, HOME: home, USER: 'tester', TMPDIR: home, PP_BACKUP_NODE: process.execPath, ...extra };
      const child = spawn('bash', [join(BACKUP, script), ...args], { env, cwd: home });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => { stdout += String(chunk); });
      child.stderr.on('data', (chunk) => { stderr += String(chunk); });
      child.stdin.on('error', () => undefined);
      child.stdin.end(input);
      child.on('close', (code) => resolve({ code: code ?? -1, stdout, stderr }));
    });
  return { home, log: () => readFileSync(log, 'utf8'), stub, run };
}
const AGE_STUB = `out=; while [ $# -gt 0 ]; do [ "$1" = -o ] && out="$2"; shift; done; { printf 'age-encryption.org/v1\\n'; cat; } >"$out"`;
const PASSWORD = ['synthetic', 'db', 'pw'].join('-');

/** A server home: ~/apps/pm/.env for the test database (no authentication there, so the credentials are only in the tool's config). */
function server(): ReturnType<typeof sandbox> & { env: string; backups: string } {
  const box = sandbox();
  mkdirSync(join(box.home, 'apps/pm'), { recursive: true });
  const env = join(box.home, 'apps/pm/.env');
  writeFileSync(env, `NODE_ENV=test\nPP_MONGODB_URI=${TEST_MONGO_URI}\nPP_MONGODB_DB=${db.databaseName}\nPP_BACKUP_AGE_RECIPIENT=${RECIPIENT}\n`, { mode: 0o600 });
  box.stub('age', AGE_STUB);
  const archive = join(box.home, 'archive.gz');
  writeFileSync(archive, gzipSync(Buffer.from(Array.from({ length: 4000 }, (_, i) => String(i * 7919)).join())));
  box.stub('docker', `cat >"${box.home}/docker.stdin"; cat "${archive}"`);
  return { ...box, env, backups: join(box.home, 'apps/pm/backups') };
}
const lastRun = (dir: string): { state: string; error: string | null; lastSuccess: { backup: string } | null } => JSON.parse(readFileSync(join(dir, 'status/last-run.json'), 'utf8')) as never;

describe('OWN-D110-AC-01 deploy/backup scripts', () => {
  it('R4-BACKUP scripts: bash accepts every script; none holds a secret, a host name of ours or an address; no secret is given as an argument', async () => {
    for (const name of SCRIPTS) {
      await exec('bash', ['-n', join(BACKUP, name)]);
      const body = readFileSync(join(BACKUP, name), 'utf8');
      const code = body.split('\n').filter((line) => !/^\s*#/.test(line)).join('\n');
      expect(body, name).not.toMatch(/AGE-SECRET-KEY-(?:PQ-)?1[A-Z0-9]{20,}|age1[a-z0-9]{50,}/);
      expect(body.replaceAll('127.0.0.1', ''), name).not.toMatch(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/);
      expect(code.replaceAll('https://github.com/FiloSottile/age/', '').replaceAll('http://www.apple.com/DTDs/', ''), name).not.toMatch(/\.(?:org|com|net|io|cloud)\b/);
      expect(code, name).not.toMatch(/set\s+-[a-z]*x|export\s+identity|--password|sudo/);
      // the private key is used by the printf builtin only
      for (const line of code.split('\n').filter((candidate) => candidate.includes('$identity"') && !candidate.includes('[['))) expect(line, name).toMatch(/printf /);
    }
  });

  it('R4-BACKUP pp-backup.sh: makes a whole set with a success status, leaves no plaintext or working folder, and sends the connection on standard input only', async () => {
    const box = server();
    const done = await box.run('pp-backup.sh', ['--label', 'pre-upgrade']);
    expect(done.code, done.stderr).toBe(0);
    expect(done.stdout).toMatch(/^PASS {4}pp-backup: pp-\d{8}T\d{6}Z-[dwm], /m);
    const files = readdirSync(box.backups).filter((name) => name !== '.lock' && name !== 'status').sort();
    expect(files.map((name) => name.replace(/^pp-[^.]+\./, ''))).toEqual(['archive.gz.age', 'json.age', 'manifest.json']);
    for (const name of files) expect(statSync(join(box.backups, name)).mode & 0o777).toBe(0o600);
    expect(statSync(box.backups).mode & 0o777).toBe(0o700);
    const manifest = JSON.parse(readFileSync(join(box.backups, files[2] as string), 'utf8')) as { label: string; counts: Record<string, number>; schemaVersion: number };
    const truth = await describeDatabase(db, { NODE_ENV: 'test' });
    expect([manifest.label, manifest.counts, manifest.schemaVersion]).toEqual(['pre-upgrade', truth.counts, truth.schemaVersion]);
    expect(lastRun(box.backups)).toMatchObject({ state: 'success', error: null });
    expect(box.log()).toMatch(new RegExp(`docker exec -i pm-mongo sh -c .* mongodump --db ${db.databaseName} --gzip --archive`, 's'));
    expect(readFileSync(join(box.home, 'docker.stdin'), 'utf8')).toBe('uri: "mongodb://127.0.0.1:27017/?directConnection=true"\n');
    expect(box.log()).not.toContain('uri:');
  });

  it('R4-BACKUP pp-backup.sh: credentials reach the tool on standard input and appear in no argument, output or stored file', async () => {
    const box = server();
    // `pp` is replaced here because the test database has no users: only the way of the credentials is checked
    const text = readFileSync(box.env, 'utf8').replace('mongodb://', `mongodb://${'app'}:${PASSWORD}@`);
    writeFileSync(box.env, text, { mode: 0o600 });
    const node = join(box.home, 'node');
    writeFileSync(node, `#!/bin/bash\ncase "$*" in *export-json*) echo '{}' ;; *backup:describe*) echo '${JSON.stringify(DESCRIBE)}' ;; *) exec "${process.execPath}" "$@" ;; esac\n`, { mode: 0o755 });
    const done = await box.run('pp-backup.sh', [], { PP_BACKUP_NODE: node });
    expect(done.code, done.stderr).toBe(0);
    expect(readFileSync(join(box.home, 'docker.stdin'), 'utf8')).toContain(PASSWORD);
    expect(done.stdout + done.stderr + box.log()).not.toContain(PASSWORD);
    for (const name of readdirSync(box.backups).filter((entry) => entry !== 'status')) expect(readFileSync(join(box.backups, name), 'utf8')).not.toContain(PASSWORD);
    expect(readFileSync(join(box.backups, 'status/last-run.json'), 'utf8')).not.toContain(PASSWORD);
  });

  it('R4-BACKUP pp-backup.sh: a failed dump, a cut archive, a failed encryption and a missing recipient end 1 with a failed status that keeps the last good backup', async () => {
    const box = server();
    expect((await box.run('pp-backup.sh')).code).toBe(0);
    const good = lastRun(box.backups).lastSuccess?.backup;
    const files = readdirSync(box.backups).length;
    const failing = async (error: RegExp): Promise<void> => {
      const done = await box.run('pp-backup.sh');
      expect(done.code).toBe(1);
      expect(done.stderr).toMatch(error);
      const status = lastRun(box.backups);
      expect(status.state).toBe('failed');
      expect(status.error).toMatch(error);
      expect(status.lastSuccess?.backup).toBe(good);
      expect(readdirSync(box.backups)).toHaveLength(files); // no new set, no working folder
    };
    box.stub('docker', `cat >/dev/null; cat "${box.home}/archive.gz"; echo 'cannot reach mongodb://${'u'}:${PASSWORD}@h/' >&2; exit 1`);
    const leaked = await box.run('pp-backup.sh');
    expect(leaked.stderr).toContain('mongodb://(hidden)');
    expect(leaked.stderr).not.toContain(PASSWORD);
    await failing(/mongodump or the encryption failed/);
    box.stub('docker', `cat >/dev/null; head -c 3000 "${box.home}/archive.gz"`);
    await failing(/not a whole gzip archive/);
    box.stub('docker', `cat >/dev/null; cat "${box.home}/archive.gz"`);
    box.stub('age', 'cat >/dev/null; exit 1');
    await failing(/the JSON export failed/);
    box.stub('age', AGE_STUB);
    writeFileSync(box.env, readFileSync(box.env, 'utf8').replace(RECIPIENT, 'age1examplepublicrecipientxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx'), { mode: 0o600 });
    await failing(/PP_BACKUP_AGE_RECIPIENT/);
    // the nightly form tries once more, then gives up
    const nightly = await box.run('pp-backup.sh', ['--scheduled'], { PP_BACKUP_RETRY_SECONDS: '0' });
    expect(nightly.code).toBe(1);
    expect(nightly.stderr.match(/^FAIL/gm)).toHaveLength(2);
  }, 60_000);

  it('R4-BACKUP pp-backup.sh: a mongodump or an export that writes well-formed output and then exits 1 is a failed run, and nothing is stored', async () => {
    const box = server();
    const nothingStored = async (error: string, extra: Record<string, string> = {}): Promise<void> => {
      const done = await box.run('pp-backup.sh', [], extra);
      expect(done.code, error).toBe(1);
      expect(lastRun(box.backups)).toMatchObject({ state: 'failed', error, lastSuccess: null });
      expect(readdirSync(box.backups).sort()).toEqual(['.lock', 'status']);
    };
    box.stub('docker', `cat >/dev/null; cat "${box.home}/archive.gz"; exit 1`);
    await nothingStored('mongodump or the encryption failed');
    box.stub('docker', `cat >/dev/null; cat "${box.home}/archive.gz"`);
    const node = join(box.home, 'node');
    writeFileSync(node, `#!/bin/bash\ncase "$*" in *export-json*) echo '{"formatVersion":1,"collections":{}}'; exit 1 ;; *) exec "${process.execPath}" "$@" ;; esac\n`, { mode: 0o755 });
    await nothingStored('the JSON export failed', { PP_BACKUP_NODE: node });
    expect((await box.run('pp-backup.sh')).code).toBe(0); // the same sandbox, both healthy
  }, 60_000);

  it('R4-BACKUP pp-backup.sh: two runs cannot overlap (75, the status untouched), and bad usage or a loose env file is 2', async () => {
    const box = server();
    box.stub('docker', `cat >/dev/null; touch "${box.home}/dumping"; while [ ! -e "${box.home}/go" ]; do sleep 0.1; done; cat "${box.home}/archive.gz"`);
    const first = box.run('pp-backup.sh');
    while (!existsSync(join(box.home, 'dumping'))) await new Promise((resolve) => setTimeout(resolve, 50));
    const second = await box.run('pp-backup.sh');
    expect(second.code).toBe(75);
    expect(lastRun(box.backups).state).toBe('running');
    writeFileSync(join(box.home, 'go'), '');
    expect((await first).code).toBe(0);
    expect((await box.run('pp-backup.sh', ['--bogus'])).code).toBe(2);
    expect((await box.run('pp-backup.sh', ['--label', 'a b'])).code).toBe(2);
    chmodSync(box.env, 0o644);
    expect((await box.run('pp-backup.sh')).stderr).toMatch(/must be mode 600/);
  }, 60_000);

  it('R4-BACKUP install-server.sh: refuses without a recipient or with an unreadable crontab; a dry run changes nothing; a repeat keeps one line and the other lines', async () => {
    const box = server();
    const crontab = join(box.home, 'crontab');
    writeFileSync(crontab, '15 4 * * * /bin/true\n');
    box.stub('uname', '[ "$1" = -s ] && echo Linux || echo x86_64');
    box.stub('crontab', `if [ "$1" = -l ]; then cat "${crontab}"; else cat >"${crontab}.new"; mv "${crontab}.new" "${crontab}"; fi`);
    box.stub('sha256sum', 'cat >/dev/null');
    box.stub('curl', 'exit 1');
    const version = /^AGE_VERSION=(\S+)/m.exec(readFileSync(join(BACKUP, 'install-server.sh'), 'utf8'))?.[1];

    const dry = await box.run('install-server.sh', ['--dry-run']);
    expect(dry.code, dry.stderr).toBe(0);
    expect(dry.stdout).toMatch(/WOULD {3}install age/);
    expect(readFileSync(crontab, 'utf8')).toBe('15 4 * * * /bin/true\n');
    expect(existsSync(box.backups)).toBe(false);
    // a download that fails installs nothing and writes no crontab line
    expect((await box.run('install-server.sh')).stderr).toMatch(/age could not be downloaded/);
    expect(existsSync(join(box.home, 'bin/age'))).toBe(false);

    mkdirSync(join(box.home, 'bin'));
    writeFileSync(join(box.home, 'bin/age'), `#!/bin/bash\necho ${version}\n`, { mode: 0o755 });
    for (let run = 0; run < 2; run += 1) expect((await box.run('install-server.sh')).code).toBe(0);
    const lines = readFileSync(crontab, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe('15 4 * * * /bin/true');
    expect(lines[1]).toBe(`30 2 * * * /bin/bash ${BACKUP}/pp-backup.sh --scheduled --env-file ${box.env} >>${box.backups}/backup.log 2>&1 # pp-backup`);
    expect(statSync(box.backups).mode & 0o777).toBe(0o700);
    await box.run('install-server.sh', ['--schedule', '0 3 * * *']);
    expect(readFileSync(crontab, 'utf8').trim().split('\n').map((line) => line.slice(0, 6))).toEqual(['15 4 *', '0 3 * ']);

    expect((await box.run('install-server.sh', ['--schedule', '* * * * * rm'])).code).toBe(2);
    box.stub('crontab', 'echo "permission denied" >&2; exit 1');
    expect((await box.run('install-server.sh')).stderr).toMatch(/crontab cannot be read/);
    writeFileSync(box.env, readFileSync(box.env, 'utf8').replace(/^PP_BACKUP.*$/m, ''), { mode: 0o600 });
    expect((await box.run('install-server.sh', ['--dry-run'])).stderr).toMatch(/PP_BACKUP_AGE_RECIPIENT is not set/);
  }, 60_000);

  it('R4-BACKUP verify-prod.sh check 11: not run until a backup is installed, then FAIL without a status and PASS on a fresh good one', async () => {
    const box = server();
    const check = async (): Promise<string> => {
      const env = { PATH: `${dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`, HOME: box.home, TMPDIR: box.home };
      const done = await exec('bash', [join(APP, 'deploy/scripts/verify-prod.sh'), '--base-url', 'https://localhost:1'], { env }).catch((error: { stdout: string }) => error);
      return done.stdout.split('\n').find((line) => / 11 backup/.test(line)) ?? '';
    };
    const env = readFileSync(box.env, 'utf8');
    writeFileSync(box.env, env.replace(/^PP_BACKUP.*$/m, ''), { mode: 0o600 });
    expect(await check()).toBe('NOT RUN 11 backup status: not run: no backup service');
    writeFileSync(box.env, env, { mode: 0o600 });
    expect(await check()).toMatch(/^FAIL {4}11 backup status: the status file is missing/);
    expect((await box.run('pp-backup.sh')).code).toBe(0);
    expect(await check()).toMatch(/^PASS {4}11 backup status: pp-.*encrypted, mode 600/);
  }, 60_000);

  it('OWN-D149-AC-06 [api] verify-prod.sh check 11, the copy on the Mac: no line until a backup is installed; a warning while the Mac is silent or its pull broke off; a failure only for a quarantined copy', async () => {
    const box = server();
    const check = async (): Promise<{ line: string; exit: number; summary: string }> => {
      const env = { PATH: `${dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`, HOME: box.home, TMPDIR: box.home };
      const done = await exec('bash', [join(APP, 'deploy/scripts/verify-prod.sh'), '--base-url', 'https://localhost:1'], { env }).then((ok) => ({ ...ok, code: 0 }), (error: { stdout: string; code: number }) => error);
      const lines = done.stdout.split('\n');
      return { line: lines.find((text) => / 11 copy on the Mac/.test(text)) ?? '', exit: done.code, summary: lines.find((text) => text.startsWith('verify-prod:')) ?? '' };
    };
    const env = readFileSync(box.env, 'utf8');
    writeFileSync(box.env, env.replace(/^PP_BACKUP.*$/m, ''), { mode: 0o600 });
    expect((await check()).line).toBe('');
    writeFileSync(box.env, env, { mode: 0o600 });
    expect((await box.run('pp-backup.sh')).code).toBe(0);
    const set = lastRun(box.backups).lastSuccess?.backup as string;
    const say = (report: object): void => writeFileSync(join(box.backups, 'status/mac-copy.json'), JSON.stringify(report), { mode: 0o600 });
    const report = lib.macReport(box.backups, 'ok', new Date());
    expect(report).toMatchObject({ newestSet: set, sets: 1 });

    const silent = await check();
    expect(silent.line).toBe('WARN    11 copy on the Mac: the Mac has not reported yet; run mac-setup.sh on the Mac again so that its pull reports');
    const failures = Number(/(\d+) failed/.exec(silent.summary)?.[1]); // other checks fail here: there is no server. The Mac's line must add none
    say(report);
    const good = await check();
    expect(good.line).toMatch(new RegExp(`^PASS {4}11 copy on the Mac: the Mac checked its copies at .*: 1 backups, each as in its manifest, newest ${set}; this is the Mac's statement, not a proof$`));
    for (const [change, words] of [
      [{ result: 'pull_failed' }, /^WARN {4}11 copy on the Mac: the last pull on the Mac did not complete/],
      [{ at: new Date(Date.now() - 4 * 86_400_000).toISOString() }, /^WARN {4}11 copy on the Mac: the Mac has not reported for 4 days \(limit 3\); it may be off$/],
      [{ error: 'x' }, /^WARN {4}11 copy on the Mac: the Mac's report cannot be read$/],
    ] as const) {
      say({ ...report, ...change });
      const result = await check();
      expect(result.line).toMatch(words);
      expect(Number(/(\d+) failed/.exec(result.summary)?.[1]), 'a warning never fails the run').toBe(failures);
    }
    say({ ...report, result: 'quarantined' });
    const bad = await check();
    expect(bad.line).toMatch(/^FAIL {4}11 copy on the Mac: a copy on the Mac failed its check and was moved to quarantine/);
    expect([bad.exit, Number(/(\d+) failed/.exec(bad.summary)?.[1])]).toEqual([1, failures + 1]);
  }, 120_000);
});

// mac-setup.sh and mac-pull.sh are for macOS (Keychain, launchd, plutil)
describe.skipIf(process.platform !== 'darwin')('deploy/backup scripts for the Mac', () => {
  const KEY = `AGE-SECRET-KEY-1${'Q'.repeat(58)}`; // made up
  function mac(): ReturnType<typeof sandbox> {
    const box = sandbox();
    box.stub('age', 'exit 0');
    box.stub('age-keygen', `if [ "$1" = -y ]; then read -r key; [ "$key" = ${KEY} ] && echo ${RECIPIENT}; else printf '# public key: x\\n%s\\n' ${KEY}; fi`);
    box.stub('security', `item="${box.home}/keychain"; if [ "$1" = -i ]; then sed -E 's/.* -w //' >"$item"; exit 0; fi; [ -f "$item" ] || exit 44; case "$*" in *-w) cat "$item" ;; esac`);
    box.stub('launchctl', 'exit 0');
    return box;
  }

  it('R4-BACKUP mac-setup.sh: makes one key, keeps it on a repeat, shows only the public recipient, and never puts the key in an argument', async () => {
    const box = mac();
    const args = ['--ssh-target', 'em@planner-host'];
    const dry = await box.run('mac-setup.sh', [...args, '--dry-run']);
    expect(dry.code, dry.stderr).toBe(0);
    expect(existsSync(join(box.home, 'keychain'))).toBe(false);
    expect(existsSync(join(box.home, 'Library'))).toBe(false);

    const first = await box.run('mac-setup.sh', args);
    expect(first.code, first.stderr).toBe(0);
    expect(first.stdout.trim().split('\n').at(-1)).toBe(`PP_BACKUP_AGE_RECIPIENT=${RECIPIENT}`);
    const again = await box.run('mac-setup.sh'); // the saved settings are enough
    expect(again.code, again.stderr).toBe(0);
    expect(again.stdout).toMatch(/OK {6}the key is in the Keychain.*kept/);
    expect(box.log().match(/^security -i/gm)).toHaveLength(1);
    expect(first.stdout + first.stderr + again.stdout + again.stderr + box.log()).not.toContain('AGE-SECRET-KEY');

    const plist = readFileSync(join(box.home, 'Library/LaunchAgents/local.project-planner.backup-pull.plist'), 'utf8');
    expect(plist).toContain(`${box.home}/.local/share/project-planner/backup/mac-pull.sh`); // the installed copy: launchd may not read ~/Documents
    expect(plist).toMatch(/RunAtLoad<\/key><true\/>/);
    expect(plist).not.toContain('planner-host');
    expect(statSync(join(box.home, '.config/project-planner/backup.env')).mode & 0o777).toBe(0o600);
  });

  it('R4-BACKUP mac-setup.sh: a locked Keychain never leads to a second key, and bad settings are refused', async () => {
    const box = mac();
    expect((await box.run('mac-setup.sh')).stderr).toMatch(/--ssh-target is needed/);
    expect((await box.run('mac-setup.sh', ['--ssh-target', '-oProxyCommand=x'])).code).toBe(2);
    expect((await box.run('mac-setup.sh', ['--ssh-target', 'h', '--dest', join(box.home, 'Documents/x')])).stderr).toMatch(/must not be in Documents/);
    box.stub('security', 'exit 36');
    const locked = await box.run('mac-setup.sh', ['--ssh-target', 'h']);
    expect(locked.code).toBe(1);
    expect(locked.stderr).toMatch(/did not answer/);
    expect(box.log()).not.toMatch(/^age-keygen/m);
  });

  it('R4-BACKUP mac-pull.sh: copies what is missing, never replaces or deletes a copy because the server did, quarantines a bad set, and reports a stale or unreachable server', async () => {
    const box = mac();
    const remote = join(box.home, 'server/apps/pm/backups');
    mkdirSync(join(remote, 'status'), { recursive: true });
    // the stand-in ssh runs the remote command here, in the pretend server's home, so the real rsync does the copying
    box.stub('ssh', `while [ "\${1#-}" != "$1" ]; do [ "$1" = -o ] && shift; shift; done; shift; cd "${box.home}/server" && eval "$*"`);
    expect((await box.run('mac-setup.sh', ['--ssh-target', 'em@planner-host'])).code).toBe(0);
    const dest = join(box.home, 'Backups/project-planner');
    const now = new Date();
    const old = lib.setName(new Date(now.getTime() - 48 * 3_600_000));
    const recent = lib.setName(now);
    makeSet(remote, old, now.toISOString());
    makeSet(remote, recent, now.toISOString());
    writeFileSync(join(remote, 'secret-notes.txt'), 'not a backup');
    lib.writeStatus(remote, { state: 'success', startedAt: now.toISOString(), now, backup: recent });

    const first = await box.run('mac-pull.sh');
    expect(first.code, first.stderr).toBe(0);
    expect(first.stdout).toMatch(/^PASS {4}mac-pull: 2 backups here/m);
    expect(readdirSync(dest).filter((name) => name.startsWith('pp-'))).toHaveLength(6);
    expect(existsSync(join(dest, 'secret-notes.txt'))).toBe(false);
    expect(statSync(join(dest, `${old}.json.age`)).mode & 0o777).toBe(0o600);

    // the server loses one set and overwrites another: the copies here stay as they were
    for (const part of ['archive.gz.age', 'json.age', 'manifest.json']) rmSync(join(remote, `${old}.${part}`));
    writeFileSync(join(remote, `${recent}.archive.gz.age`), 'overwritten by an intruder');
    expect((await box.run('mac-pull.sh')).code).toBe(0);
    expect(lib.setProblems(dest, old)).toEqual([]);
    expect(lib.setProblems(dest, recent)).toEqual([]);

    // a set that does not match its manifest is moved away and reported
    const bad = lib.setName(new Date(now.getTime() - 24 * 3_600_000));
    makeSet(remote, bad, now.toISOString());
    writeFileSync(join(remote, `${bad}.json.age`), 'damaged');
    const damaged = await box.run('mac-pull.sh');
    expect(damaged.code).toBe(1);
    expect(damaged.stderr).toMatch(/does not match the manifest \(moved to quarantine\)/);
    expect(readdirSync(join(dest, 'quarantine'))).toHaveLength(3);
    for (const part of ['archive.gz.age', 'json.age', 'manifest.json']) rmSync(join(remote, `${bad}.${part}`));

    // false names cannot push the good copies out of the retention: 40 sets from the future and one false monthly
    const good = readdirSync(dest).filter((name) => name.startsWith('pp-')).sort();
    const future = Array.from({ length: 40 }, (_, index) => lib.setName(new Date(now.getTime() + (index + 3) * 86_400_000)));
    const mistagged = `${recent.slice(0, -1)}${recent.endsWith('m') ? 'd' : 'm'}`;
    for (const set of [...future, mistagged]) makeSet(remote, set, now.toISOString());
    const flooded = await box.run('mac-pull.sh');
    expect(flooded.code).toBe(1);
    expect(flooded.stderr.match(/dated in the future/g)?.length).toBeGreaterThanOrEqual(40);
    expect(flooded.stderr).toMatch(/not one pp-backup\.sh gives/);
    expect(readdirSync(dest).filter((name) => name.startsWith('pp-')).sort()).toEqual(good);
    for (const name of readdirSync(remote).filter((entry) => [...future, mistagged].some((set) => entry.startsWith(set)))) rmSync(join(remote, name));

    lib.writeStatus(remote, { state: 'failed', startedAt: now.toISOString(), now, error: 'the dump failed' });
    expect((await box.run('mac-pull.sh')).stderr).toMatch(/last backup on the server failed \(the dump failed\)/);
    box.stub('ssh', 'exit 255');
    const offline = await box.run('mac-pull.sh');
    expect(offline.code).toBe(1);
    expect(offline.stderr).toMatch(/could not be reached/);
    expect(JSON.parse(readFileSync(join(dest, 'status/pull.json'), 'utf8'))).toMatchObject({ result: 'failed', newestBackup: recent, sets: 2 });
    expect((await box.run('mac-pull.sh', ['--delete'])).code).toBe(2);
  }, 60_000);

  it('OWN-D149-AC-05 [api] mac-pull.sh tells the server how its copies are after every pull, over the ssh access of the pull: five members and nothing else; the server\'s own trouble is not in it; a report that cannot be sent never fails the pull', async () => {
    const box = mac();
    const remote = join(box.home, 'server/apps/pm/backups');
    mkdirSync(join(remote, 'status'), { recursive: true });
    const SSH = `while [ "\${1#-}" != "$1" ]; do [ "$1" = -o ] && shift; shift; done; shift; cd "${box.home}/server" && eval "$*"`;
    box.stub('ssh', SSH);
    expect((await box.run('mac-setup.sh', ['--ssh-target', 'em@planner-host'])).code).toBe(0);
    const dest = join(box.home, 'Backups/project-planner');
    const now = new Date();
    const old = lib.setName(new Date(now.getTime() - 48 * 3_600_000));
    const recent = lib.setName(now);
    makeSet(remote, old, now.toISOString());
    makeSet(remote, recent, now.toISOString());
    lib.writeStatus(remote, { state: 'success', startedAt: now.toISOString(), now, backup: recent });
    const arrived = join(remote, 'status/mac-copy.json');
    const text = (path: string): string => readFileSync(path, 'utf8');
    const there = (): Record<string, unknown> => JSON.parse(text(arrived)) as Record<string, unknown>;
    const here = (): Record<string, unknown> => JSON.parse(text(join(dest, 'status/mac-copy.json'))) as Record<string, unknown>;
    /** Nothing but the five members, and nothing that names the Mac, its user, its folders, the server, a file or an error. */
    const plain = (path: string): void => {
      const report = JSON.parse(text(path)) as Record<string, unknown>;
      expect(Object.keys(report).sort()).toEqual(['at', 'formatVersion', 'newestSet', 'result', 'sets']);
      expect(report.at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
      expect([typeof report.formatVersion, typeof report.sets, typeof report.result]).toEqual(['number', 'number', 'string']);
      for (const kept of [box.home, 'planner-host', 'em@', 'tester', 'Backups', 'manifest', 'sha256', 'error', 'AGE-', 'age1', 'dump failed', '.age', '/']) expect(text(path), kept).not.toContain(kept);
      expect(text(path).length).toBeLessThan(300);
    };

    // a good pull
    const first = await box.run('mac-pull.sh');
    expect(first.code, first.stderr).toBe(0);
    expect(first.stderr).not.toMatch(/report/);
    expect(there()).toEqual({ formatVersion: 1, at: expect.any(String), result: 'ok', newestSet: recent, sets: 2 });
    plain(arrived);
    expect(there()).toEqual(here());
    expect(statSync(arrived).mode & 0o077, 'not readable by others').toBe(0);
    expect(readdirSync(join(remote, 'status')).sort()).toEqual(['history.jsonl', 'last-run.json', 'mac-copy.json']); // no working file is left behind
    expect(lib.macCopyState(remote, new Date())).toMatchObject({ state: 'ok', newestSet: recent, sets: 2, holdsNewest: true });
    // the report goes over the same ssh as the pull: the same target, the same options, no other program
    const sshCalls = box.log().split('\n').filter((line) => line.startsWith('ssh '));
    expect(sshCalls.length).toBeGreaterThanOrEqual(3);
    for (const call of sshCalls) expect(call).toMatch(/^ssh -o BatchMode=yes -o ConnectTimeout=20 -o ServerAliveInterval=15 -o ServerAliveCountMax=4 em@planner-host rsync --server /);
    expect(sshCalls.filter((call) => !call.includes('--sender'))).toHaveLength(1); // one write to the server, and it is the report
    expect(sshCalls.find((call) => !call.includes('--sender'))).toMatch(/ apps\/pm\/backups\/status\/mac-copy\.json $/);
    expect(box.log()).not.toMatch(/^(?:scp|curl|sftp|nc) /m);
    // the pull does not fetch its own report back as a backup, and the server's copy of it is not a set
    expect(readdirSync(dest).filter((name) => name.includes('mac-copy'))).toEqual([]);

    // the server's own last backup failed: the pull says so and ends 1 as before, but the report is about the copies here, which are whole
    lib.writeStatus(remote, { state: 'failed', startedAt: now.toISOString(), now, error: 'the dump failed' });
    const serverTrouble = await box.run('mac-pull.sh');
    expect(serverTrouble.code).toBe(1);
    expect(serverTrouble.stderr).toMatch(/last backup on the server failed \(the dump failed\)/);
    expect(JSON.parse(text(join(dest, 'status/pull.json')))).toMatchObject({ result: 'failed' });
    expect(there()).toMatchObject({ result: 'ok', newestSet: recent, sets: 2 });
    plain(arrived);
    lib.writeStatus(remote, { state: 'success', startedAt: now.toISOString(), now, backup: recent });

    // a copy that fails its check: quarantined, and the newest set named is one that passed
    const bad = lib.setName(new Date(now.getTime() + 60_000));
    makeSet(remote, bad, now.toISOString());
    writeFileSync(join(remote, `${bad}.json.age`), 'damaged');
    const damaged = await box.run('mac-pull.sh');
    expect(damaged.code).toBe(1);
    expect(there()).toMatchObject({ result: 'quarantined', newestSet: recent, sets: 2 });
    plain(arrived);
    for (const part of ['archive.gz.age', 'json.age', 'manifest.json']) rmSync(join(remote, `${bad}.${part}`));

    // the report cannot be sent (the server refuses the write): the pull passes as it would without it, and says so in its own log
    box.stub('ssh', `case "$*" in *--sender*) ;; *) echo "refused" >&2; exit 255 ;; esac\n${SSH}`);
    const unsent = await box.run('mac-pull.sh');
    expect(unsent.code, unsent.stderr).toBe(0);
    expect(unsent.stdout).toMatch(/^PASS {4}mac-pull: 2 backups here/m);
    expect(unsent.stderr).toMatch(/^NOTE {4}mac-pull: the report could not be sent to the server; the pull itself is not affected$/m);
    expect(JSON.parse(text(join(dest, 'status/pull.json')))).toMatchObject({ result: 'success', error: null });
    expect(here()).toMatchObject({ result: 'ok' });
    expect(there()).toMatchObject({ result: 'quarantined' }); // the server still shows the last report it got; after 3 days it reads as silence

    // the report cannot even be written here: the same
    rmSync(join(dest, 'status/mac-copy.json'));
    mkdirSync(join(dest, 'status/mac-copy.json.tmp'));
    box.stub('ssh', SSH);
    const unwritten = await box.run('mac-pull.sh');
    expect(unwritten.code, unwritten.stderr).toBe(0);
    expect(unwritten.stderr).toMatch(/^NOTE {4}mac-pull: the report for the server could not be written; the pull itself is not affected$/m);
    expect(there()).toMatchObject({ result: 'quarantined' });
    rmSync(join(dest, 'status/mac-copy.json.tmp'), { recursive: true });

    // the server cannot be reached: the pull fails as before; the report says pull_failed, here only, since it cannot be sent either
    box.stub('ssh', 'exit 255');
    const offline = await box.run('mac-pull.sh');
    expect(offline.code).toBe(1);
    expect(offline.stderr).toMatch(/could not be reached/);
    expect(offline.stderr).toMatch(/the report could not be sent to the server/);
    expect(here()).toMatchObject({ result: 'pull_failed', newestSet: recent, sets: 2 });
    plain(join(dest, 'status/mac-copy.json'));

    // back on line: the next pull reports again
    box.stub('ssh', SSH);
    expect((await box.run('mac-pull.sh')).code).toBe(0);
    expect(there()).toMatchObject({ result: 'ok', newestSet: recent, sets: 2 });
    // mac-setup.sh installs the script that reports, for launchd
    expect(text(join(box.home, '.local/share/project-planner/backup/mac-pull.sh'))).toBe(text(join(BACKUP, 'mac-pull.sh')));
    expect(text(join(box.home, '.local/share/project-planner/backup/backup-lib.mjs'))).toContain("case 'mac-report'");
  }, 120_000);
});

describe('OWN-D118 deploy/backup/restore-drill.sh', () => {
  const SET = 'pp-20261226T023000Z-d';
  const KEY = `AGE-SECRET-KEY-1${'Q'.repeat(58)}`; // made up
  const TARGET = new URL(TEST_MONGO_URI.replace(/^mongodb:/, 'http:'));
  const PORT = TARGET.port || '27017';
  const PUBLISHED = `127.0.0.1:${PORT}`;
  const URI = `mongodb://127.0.0.1:${PORT}/?directConnection=true`;

  /**
   * A home with a backup of the synthetic fixture. The stand-in docker keeps its containers in the file `containers` and publishes the test MongoDB as the
   * port of each. Its mongorestore copies the fixture database into the scratch database it is told to use, so the real `pp backup:scratch` and `pp verify`
   * work on a real database; `after` is what it does then. Its `rm` drops that database, as removing a real container would. The test MongoDB has no users,
   * so `env` puts a stand-in in front of node that checks the login of the drill's MongoDB and takes it away. What only the container sees is in `inside`.
   */
  interface DrillBox extends ReturnType<typeof sandbox> { dir: string; inside: string; env: Record<string, string>; containers: () => string; stubDocker: (then: string) => void; describeDb: Awaited<ReturnType<typeof describeDatabase>> }
  async function drillBox(source: string, after = 'exit 0', system = 'Darwin'): Promise<DrillBox> {
    const inside = tmp();
    const box = sandbox();
    const dir = join(box.home, 'copies');
    mkdirSync(dir);
    const describeDb = { ...(await describeDatabase(db, { NODE_ENV: 'test' })), source };
    writeFileSync(join(box.home, 'export'), stringifyExport(await exportDatabase(db)));
    makeSet(dir, SET, '2026-12-26T02:30:00Z', describeDb);
    box.stub('uname', `echo ${system}`);
    box.stub('security', `echo ${KEY}`);
    box.stub('age', `case "$*" in *json.age) cat "${box.home}/export" ;; *) echo archive ;; esac`);
    const restore = join(box.home, 'restore.mjs');
    writeFileSync(restore, `import { createRequire } from 'node:module';
const { MongoClient } = createRequire(${JSON.stringify(join(APP, 'apps/api/package.json'))})('mongodb');
const client = await new MongoClient(${JSON.stringify(URI)}).connect();
const from = client.db(${JSON.stringify(db.databaseName)});
const to = client.db(process.argv[2]);
if (process.argv[3] === 'drop') await to.dropDatabase();
else for (const { name, options } of await from.listCollections().toArray()) {
  await to.createCollection(name, options);
  const indexes = (await from.collection(name).indexes()).filter((index) => index.name !== '_id_').map(({ v, ...index }) => index);
  if (indexes.length > 0) await to.collection(name).createIndexes(indexes);
  const documents = await from.collection(name).find().toArray();
  if (documents.length > 0) await to.collection(name).insertMany(documents, { bypassDocumentValidation: true });
}
await client.close();
`);
    writeFileSync(join(box.home, 'containers'), '');
    const stubDocker = (then: string): void => box.stub('docker', `node="${process.execPath}"; restore="${restore}"; inside="${inside}"
case "$1" in
  context) echo unix:///docker.sock; exit ;;
  image) exit ;;
  ps) cat "$HOME/containers"; exit ;;
  port) echo ${PUBLISHED}; exit ;;
  run) case "$*" in *meminfo*) echo 'MemAvailable:   4000000 kB'; exit ;; esac
    while [ "$1" != --name ]; do shift; done; echo "$2" >"$HOME/containers"; exit ;;
  rm) [ ! -e "$HOME/rm-fails" ] || exit 1
    [ ! -e "$inside/database" ] || "$node" "$restore" "$(cat "$inside/database")" drop; : >"$HOME/containers"; exit ;;
esac
case "$*" in *'pp-drill drill') cat >"$inside/password"; exit ;; *mongorestore*) ;; *) cat >/dev/null; exit ;; esac
IFS= read -r line; printf '%s' "$line" >"$inside/config"; cat >/dev/null; ps axww -o command >"$inside/ps"
for last; do :; done; printf '%s' "\${last%.*}" >"$inside/database"; "$node" "$restore" "\${last%.*}" || exit 9
echo '250 document(s) restored successfully. 0 document(s) failed to restore.'; ${then}`);
    stubDocker(after);
    const node = join(inside, 'node');
    writeFileSync(node, `#!/bin/bash
case "$*" in *cli/pp.ts*) if [ -n "\${PP_MONGODB_PASSWORD:-}" ]; then
  [ "$PP_MONGODB_USERNAME" = drill ] && [ "$PP_MONGODB_PASSWORD" = "$(cat "${inside}/password")" ] || exit 1
  unset PP_MONGODB_USERNAME PP_MONGODB_PASSWORD; echo login >>"${inside}/logins"; fi ;; esac
exec "${process.execPath}" "$@"
`, { mode: 0o755 });
    return { ...box, dir, inside, env: { PP_BACKUP_NODE: node }, containers: () => readFileSync(join(box.home, 'containers'), 'utf8').trim(), stubDocker, describeDb };
  }
  const databases = async (): Promise<string[]> => (await db.client.db('admin').admin().listDatabases({ nameOnly: true })).databases.map((entry) => entry.name);
  const scratchName = (stdout: string): string => /into (pp_drill_\d{14}_\d+)(?: in pp-drill-\d{14}-\d+)?$/m.exec(stdout)?.[1] ?? 'no scratch name';
  const record = (dir: string): Record<string, unknown> => JSON.parse(readFileSync(join(dir, 'status/drills.jsonl'), 'utf8').trim().split('\n').at(-1) as string) as Record<string, unknown>;
  const env = { PP_DRILL_MONGODB_URI: URI };
  const everyFile = (dir: string): string[] => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
  const identityFile = (): string => {
    const path = join(tmp(), 'key');
    writeFileSync(path, `${KEY}\n`, { mode: 0o600 });
    return path;
  };

  it('OWN-D118 success: a production backup drills on the Mac with the Keychain key in a MongoDB of its own, which is destroyed; only the record is new on disk', async () => {
    const box = await drillBox('production');
    const before = readdirSync(box.home).sort();
    const done = await box.run('restore-drill.sh', ['--backup-dir', box.dir], box.env);
    expect(done.code, done.stdout + done.stderr).toBe(0);
    expect(done.stdout).toMatch(/^PASS {4}restore-drill: .* the drill's MongoDB is destroyed with its data$/m);
    expect(done.stdout).not.toMatch(/^NOTE/m);
    expect(box.log()).toContain(`--nsTo ${scratchName(done.stdout)}.*`);
    expect(box.log()).not.toContain('pp-mongo-1');
    const name = / in (pp-drill-\d{14}-\d+)$/m.exec(done.stdout)?.[1] as string;
    expect(box.log()).toContain(`docker rm -f -v ${name} \n`);
    expect(box.containers()).toBe('');
    expect(await databases()).not.toContain(scratchName(done.stdout));
    expect(record(box.dir)).toMatchObject({ backup: SET, result: 'pass', where: 'mac', scratch: 'destroyed' });
    expect(readdirSync(box.home).filter((entry) => !entry.startsWith('tsx-')).sort()).toEqual(before); // tsx keeps compiled code there, no data
    expect(readdirSync(box.dir).sort()).toEqual([`${SET}.archive.gz.age`, `${SET}.json.age`, `${SET}.manifest.json`, 'status']);
    expect(done.stdout + done.stderr + box.log() + JSON.stringify(record(box.dir))).not.toContain(KEY);
  }, 60_000);

  it('OWN-D118 container: the image of the dev database, limited in memory, on loopback, with nothing on a disk; its password is in no argument, output or file', async () => {
    const box = await drillBox('production');
    const done = await box.run('restore-drill.sh', ['--backup-dir', box.dir], box.env);
    expect(done.code, done.stdout + done.stderr).toBe(0);
    const start = box.log().split('\n').find((line) => line.startsWith('docker run -d')) as string;
    const images = [...readFileSync(join(APP, 'compose.dev.yaml'), 'utf8').matchAll(/image: (\S+)/g)].map((match) => match[1] as string);
    for (const image of images) expect(start).toContain(` ${image} `);
    for (const option of ['--rm', '--memory 1g', '--memory-swap 1g', '--oom-score-adj 1000', '--log-driver none', '--read-only', '--tmpfs /data/db:', '--tmpfs /data/configdb:', '--publish 127.0.0.1::27017', '--wiredTigerCacheSizeGB 0.25', '--keyFile']) expect(start).toContain(option);
    expect(start).not.toMatch(/ (?:-v|--volume|--mount|-p) |PASSWORD/);

    const password = readFileSync(join(box.inside, 'password'), 'utf8').trim();
    expect(password).toMatch(/^[0-9a-f]{48}$/);
    expect(readFileSync(join(box.inside, 'config'), 'utf8')).toContain(`//drill:${password}@127.0.0.1:27017/?directConnection=true`);
    expect(readFileSync(join(box.inside, 'logins'), 'utf8')).toBe('login\nlogin\n'); // backup:scratch and verify
    expect(readFileSync(join(box.inside, 'ps'), 'utf8')).toContain('restore-drill.sh');
    expect(readFileSync(join(box.inside, 'ps'), 'utf8')).not.toContain(password);
    expect(done.stdout + done.stderr + box.log()).not.toContain(password);
    for (const file of everyFile(box.home)) expect(readFileSync(file, 'utf8').includes(password), file).toBe(false);

    await box.run('restore-drill.sh', ['--backup-dir', box.dir], box.env);
    expect(readFileSync(join(box.inside, 'password'), 'utf8').trim()).not.toBe(password);
  }, 60_000);

  it('OWN-D118 failure: a failed check, a failed restore, a wrong key and a MongoDB that does not start end 1 with the container destroyed', async () => {
    const box = await drillBox('production');
    const failed = async (summary: RegExp): Promise<Result> => {
      const done = await box.run('restore-drill.sh', ['--backup-dir', box.dir], box.env);
      expect(done.code).toBe(1);
      expect(done.stderr).toMatch(/^FAIL {4}restore-drill: .*\(the drill's MongoDB: destroyed\)$/m);
      expect(box.containers()).toBe('');
      expect(await databases()).not.toContain(scratchName(done.stdout));
      expect(record(box.dir)).toMatchObject({ result: 'fail', scratch: 'destroyed', summary: expect.stringMatching(summary) as string });
      return done;
    };
    makeSet(box.dir, SET, '2026-12-26T02:30:00Z', { ...box.describeDb, counts: { ...box.describeDb.counts, projects: (box.describeDb.counts.projects as number) + 1 } });
    expect((await failed(/^pp verify: FAIL/)).stdout).toMatch(/^FAIL .*\(3\) collection counts/m);
    box.stubDocker('exit 3');
    await failed(/^mongorestore failed \(exit 3\)$/);
    box.stub('age', 'exit 1');
    await failed(/^the backup could not be decrypted$/);
    writeFileSync(join(box.home, 'stub/docker'), readFileSync(join(box.home, 'stub/docker'), 'utf8').replace('echo "$2" >"$HOME/containers"; exit ;;', 'echo "$2" >"$HOME/containers"; exit 125 ;;'));
    await failed(/could not be started$/);
  }, 60_000);

  it.each([['Ctrl-C, pressed twice', 'SIGINT'], ['a closed window', 'SIGHUP'], ['kill', 'SIGTERM']] as const)('OWN-D118 interrupt: %s in the middle of the restore still destroys the container and records it', async (_name, signal) => {
    const box = await drillBox('production', 'touch "$HOME/restored"; sleep 30');
    const child = spawn('bash', [join(BACKUP, 'restore-drill.sh'), '--backup-dir', box.dir], {
      env: { PATH: `${join(box.home, 'stub')}:${dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`, HOME: box.home, USER: 'tester', TMPDIR: box.home, ...box.env },
      cwd: box.home, detached: true, // its own process group, as in a terminal
    });
    let stdout = '';
    child.stdout.on('data', (chunk) => { stdout += String(chunk); });
    const closed = new Promise<number | null>((resolve) => child.on('close', resolve));
    while (!existsSync(join(box.home, 'restored')) && child.exitCode === null) await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await databases()).toContain(scratchName(stdout));
    expect(box.containers()).toMatch(/^pp-drill-/);
    process.kill(-(child.pid as number), signal);
    await new Promise((resolve) => setTimeout(resolve, 100));
    try { process.kill(-(child.pid as number), signal); } catch { /* it has ended already */ }
    expect(await closed).toBe(1);
    expect(box.containers()).toBe('');
    expect(await databases()).not.toContain(scratchName(stdout));
    expect(record(box.dir)).toMatchObject({ result: 'fail', summary: 'interrupted', scratch: 'destroyed' });
  }, 60_000);

  it('OWN-D118 a removal that fails: the drill fails, says so loudly with the command, and records it; the next drill refuses to start until it is done', async () => {
    const box = await drillBox('production');
    writeFileSync(join(box.home, 'rm-fails'), '');
    const done = await box.run('restore-drill.sh', ['--backup-dir', box.dir], box.env);
    expect(done.code).toBe(1);
    expect(done.stdout).not.toMatch(/^PASS {4}restore-drill/m);
    const command = `docker rm -f -v ${box.containers()}`;
    expect(command).toMatch(/ pp-drill-\d{14}-\d+$/);
    expect(done.stderr).toContain('DECRYPTED DATA MAY STILL BE IN');
    expect(done.stderr).toContain(`Remove it now:  ${command}`);
    expect(record(box.dir)).toMatchObject({ result: 'fail', summary: "the drill's MongoDB was not destroyed", scratch: `NOT DESTROYED: ${command}` });

    const before = box.log().length;
    const next = await box.run('restore-drill.sh', ['--backup-dir', box.dir], box.env);
    expect(next.code).toBe(2);
    expect(next.stderr).toContain(`remove it:  ${command}`);
    expect(box.log().slice(before)).not.toMatch(/^(?:docker (?:run|exec|rm)|age|security) /m);
    rmSync(join(box.home, 'rm-fails'));
    await exec(join(box.home, 'stub/docker'), ['rm'], { env: { HOME: box.home } }); // drops the scratch database of the stand-in
    expect((await box.run('restore-drill.sh', ['--backup-dir', box.dir], box.env)).code).toBe(0);
  }, 90_000);

  it('OWN-D118 start: refused without a docker that answers, without the image, and when Docker is short of memory', async () => {
    const box = await drillBox('production');
    const refused = async (body: string, message: RegExp): Promise<void> => {
      box.stub('docker', `case "$1" in context) echo unix:///docker.sock ;; ${body} esac`);
      const done = await box.run('restore-drill.sh', ['--backup-dir', box.dir], box.env);
      expect(done.code, String(message)).toBe(2);
      expect(done.stderr).toMatch(message);
    };
    await refused('ps) exit 1 ;;', /docker does not answer/);
    await refused('image) exit 1 ;;', /docker pull mongo:/);
    await refused("run) echo 'MemAvailable:    900000 kB' ;;", /Docker has 878 MB of memory free and the drill needs 1200/);
    await refused('run) exit 1 ;;', /could not read how much memory/);
    expect(box.log()).not.toMatch(/^(?:docker (?:run -d|exec)|age|security) /m);
    expect(existsSync(join(box.dir, 'status'))).toBe(false);
  }, 60_000);

  it('OWN-D118 an existing MongoDB: refused for a production backup, whichever one it is', async () => {
    for (const source of ['production', 'unknown']) {
      const box = await drillBox(source);
      for (const [args, extra] of [[[], env], [['--container', 'pp-mongo-1'], {}], [['--container', 'pp-mongo-1'], env]] as [string[], Record<string, string>][]) {
        const done = await box.run('restore-drill.sh', ['--backup-dir', box.dir, ...args], { ...box.env, ...extra });
        expect(done.code).toBe(2);
        expect(done.stderr).toMatch(/runs in a MongoDB of its own that is destroyed afterwards, never in an existing one/);
      }
      expect(box.log()).not.toMatch(/^(?:docker|age|security) /m);
    }
  }, 60_000);

  it('R4-BACKUP test-only path, a drop that fails: the drill fails, says so loudly with the command, and records it', async () => {
    const box = await drillBox('test');
    const node = join(box.home, 'node');
    writeFileSync(node, `#!/bin/bash\ncase "$*" in *--drop*) exit 1 ;; *) exec "${process.execPath}" "$@" ;; esac\n`, { mode: 0o755 });
    const done = await box.run('restore-drill.sh', ['--backup-dir', box.dir, '--identity-file', identityFile()], { ...env, PP_BACKUP_NODE: node });
    const name = scratchName(done.stdout);
    try {
      expect(done.code).toBe(1);
      expect(done.stdout).not.toMatch(/^PASS {4}restore-drill/m);
      const command = `docker exec pp-mongo-1 mongosh --quiet --eval 'db.getSiblingDB("${name}").dropDatabase()'`;
      expect(done.stderr).toContain(`Remove it now:  ${command}`);
      expect(record(box.dir)).toMatchObject({ result: 'fail', summary: 'the scratch database was not dropped', scratch: `NOT DROPPED: ${command}` });
    } finally {
      expect(name).toMatch(/^pp_drill_/);
      await db.client.db(name).dropDatabase();
    }
  }, 60_000);

  it('OWN-D118 target: one host on loopback, connected to directly, and the port that the container publishes on loopback alone', async () => {
    const good = 'mongodb://127.0.0.1:27017/?directConnection=true';
    expect(lib.localTargetProblem(good)).toBeNull();
    for (const [uri, published] of [[good, '127.0.0.1:27017\n'], ['mongodb://localhost/?directConnection=true', '127.0.0.1:27017'], ['mongodb://[::1]:27018/?directConnection=true', '127.0.0.1:27018\n[::1]:27018']] as const) expect(lib.localTargetProblem(uri, published), uri).toBeNull();
    for (const host of ['db.example.test', '10.0.0.5:27017', '127.0.0.1:27017,db.example.test', '127.0.0.1@db.example.test', '127.0.0.1.example.test', '0.0.0.0']) expect(lib.localTargetProblem(`mongodb://${host}/?directConnection=true`), host).toMatch(/not on loopback|one host/);
    for (const query of ['', '?replicaSet=rs0', '?directConnection=false', '?directConnection=true&proxyHost=db.example.test']) expect(lib.localTargetProblem(`mongodb://127.0.0.1/${query}`), query).toMatch(/directConnection=true/);
    for (const published of ['', '127.0.0.1:27018', '0.0.0.0:27017', '127.0.0.1:27017\n0.0.0.0:27017']) expect(lib.localTargetProblem(good, published), published).toMatch(/does not publish/);

    const box = await drillBox('test');
    const identity = identityFile();
    const refused = async (message: RegExp, uri = URI): Promise<void> => {
      const done = await box.run('restore-drill.sh', ['--backup-dir', box.dir, '--identity-file', identity], { PP_DRILL_MONGODB_URI: uri });
      expect(done.code, String(message)).toBe(2);
      expect(done.stderr).toMatch(message);
    };
    await refused(/not on loopback/, 'mongodb://db.example.test/?directConnection=true');
    box.stub('docker', 'case "$1" in context) echo ssh://db.example.test ;; esac');
    await refused(/docker does not point at this machine/);
    box.stub('docker', `case "$1" in context) echo unix:///docker.sock ;; port) echo 127.0.0.1:1 ;; esac`);
    await refused(/not the server of PP_DRILL_MONGODB_URI/); // for example a tunnel to another server
    box.stub('docker', 'case "$1" in context) echo unix:///docker.sock ;; *) exit 1 ;; esac');
    await refused(/does not run or publishes no MongoDB port/);
    expect(box.log()).not.toMatch(/^(?:docker exec|age|security) /m);
    expect(existsSync(join(box.dir, 'status'))).toBe(false);
  }, 60_000);

  it('OWN-D118 server: the drill of a production backup is refused there with OPS-311; on the Mac a production backup is never kept and its key comes from the Keychain only', async () => {
    const identity = identityFile();
    for (const source of ['production', 'unknown']) {
      const box = await drillBox(source, 'exit 0', 'Linux');
      const refused = async (args: string[], message: RegExp): Promise<void> => {
        const done = await box.run('restore-drill.sh', ['--backup-dir', box.dir, ...args], args.includes('--target-db') ? env : {}, `${KEY}\n`);
        expect(done.code, args.join(' ')).toBe(2);
        expect(done.stderr, args.join(' ')).toMatch(message);
      };
      for (const args of [[], ['--identity-stdin'], ['--identity-file', identity]]) await refused(args, /never on the server \(OPS-311\)/);
      await refused(['--identity-file', identity, '--target-db', 'plan_db', '--i-mean-it'], /never in a file \(OPS-311\)/);
      box.stub('uname', 'echo Darwin');
      await refused(['--target-db', 'plan_db', '--i-mean-it'], /never kept/);
      for (const args of [['--identity-stdin'], ['--identity-file', identity]]) await refused(args, /stays in the Keychain/);
      await refused(['--production-data-on-this-mac'], /unknown argument/);
      expect(box.log()).not.toMatch(/^(?:docker exec|age|security) /m);
    }
  }, 60_000);

  it('R4-BACKUP restore-drill.sh, test-only path: a backup of synthetic data drills anywhere with an identity file', async () => {
    const identity = identityFile();
    const box = await drillBox('test', 'exit 0', 'Linux');
    const done = await box.run('restore-drill.sh', ['--backup-dir', box.dir, '--identity-file', identity], env);
    expect(done.code, done.stdout + done.stderr).toBe(0);
    expect(record(box.dir)).toMatchObject({ result: 'pass', where: 'server', scratch: 'dropped' });
    expect(await databases()).not.toContain(scratchName(done.stdout));
  }, 60_000);

  it('R4-BACKUP restore-drill.sh: refuses a real database without both flags, a key or connection as an argument, a bad key and a damaged backup', async () => {
    const box = sandbox();
    box.stub('uname', 'echo Darwin');
    box.stub('age', 'exit 1');
    box.stub('docker', `case "$1" in context) echo unix:///docker.sock ;; port) echo ${PUBLISHED} ;; ps | image) ;; run) echo 'MemAvailable: 4000000 kB' ;; *) exit 1 ;; esac`);
    box.stub('security', 'exit 44');
    const dir = join(box.home, 'copies');
    mkdirSync(dir);
    const refused = async (args: string[], message: RegExp, extra: Record<string, string> = env, input = ''): Promise<void> => {
      const done = await box.run('restore-drill.sh', ['--backup-dir', dir, ...args], extra, input);
      expect(done.code, args.join(' ')).toBe(2);
      expect(done.stderr, args.join(' ')).toMatch(message);
    };
    await refused([], /PP_DRILL_MONGODB_URI must be a mongodb:/, { PP_DRILL_MONGODB_URI: 'https://db.example.test' });
    await refused([], /no such backup/);
    makeSet(dir, SET, '2026-12-26T02:30:00Z', { ...DESCRIBE, source: 'production' });
    await refused([], /Keychain has no readable item/, {}); // past every gate, stopped at the key
    box.stub('uname', 'echo Linux');
    makeSet(dir, SET, '2026-12-26T02:30:00Z');
    await refused([], /give the age key with/);
    await refused(['--identity-stdin'], /not one age private key/, env, 'hello\n');
    await refused(['--identity-stdin', '--target-db', 'plan_db'], /needs both --target-db <name> and --i-mean-it/);
    await refused(['--identity-stdin', '--i-mean-it'], /needs both/);
    await refused(['--identity-stdin', '--i-mean-it', '--target-db', 'plan_db'], /a recovery needs PP_DRILL_MONGODB_URI/, {});
    await refused(['--container', 'pp-mongo-1', '--identity-stdin'], /--container goes with PP_DRILL_MONGODB_URI/, {});
    await refused(['--identity-stdin', '--i-mean-it', '--target-db', 'admin'], /own databases/);
    await refused(['--uri', 'mongodb://x'], /never taken as an argument/);
    await refused(['--key', 'x'], /never taken as an argument/);
    writeFileSync(join(dir, `${SET}.json.age`), 'damaged');
    await refused(['--identity-stdin'], /does not match the manifest/);
    expect(box.log()).not.toMatch(/^(?:docker exec|age) /m); // nothing was decrypted or restored
  }, 60_000);
});

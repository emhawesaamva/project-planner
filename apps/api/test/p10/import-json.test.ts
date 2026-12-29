// OWN-D133 (OPS-340, OPS-341): `pp import-json`. Synthetic data only: the plan fixture and made-up accounts. The `age` key of the last test is made for it, in memory.
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { Db } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SECRET_PATHS, VALIDATORS } from '@pp/schema';
import { FIXTURE_NOW, loadFixture } from '../../../../fixtures/synthetic/loader.ts';
import { NOT_EXPORTED, exportDatabase, parseExport, stringifyExport } from '../../cli/backup.ts';
import type { JsonExport } from '../../cli/backup.ts';
import { BLANK_SECRETS, runImport } from '../../cli/import.ts';
import { runVerify } from '../../cli/verify.ts';
import { runMigrations } from '../../src/db/migrations.ts';
import { fixedClock } from '../../src/services/clock.ts';
import { createServices } from '../../src/services/create-services.ts';
import { TEST_MONGO_URI, createTestDb, dropTestDbs } from '../support/testdb.ts';

const APP = fileURLToPath(new URL('../../../../', import.meta.url));
const HASH = ['$argon2id$', 'synthetic'].join('');
const CANARY = 'CANARY-synthetic-plan-text';
const dir = mkdtempSync(join(tmpdir(), 'pp-import-'));
let source: Db;
let text: string;

beforeAll(async () => {
  source = await createTestDb('imsrc');
  await runMigrations(source);
  await loadFixture(source, { target: 'plan', uri: TEST_MONGO_URI, dbName: source.databaseName, nodeEnv: 'test' });
  // an account with credentials, a session and an idempotency record: what an export does not hold
  const owner = await source.collection<{ _id: string }>('users').findOne({ _id: 'usr_owner' });
  await source.collection('users').insertOne({ ...owner, _id: 'usr_01JD5K8Q2M7R4T9W3XAB6C0DEF', email: 'synthetic@example.test', passwordHash: HASH, totp: { secretEnc: 'x', lastStep: 1, enabledAt: new Date() }, recoveryCodes: [{ hash: HASH, usedAt: null }] } as never);
  await source.collection('sessions').insertOne({ _id: 'synthetic' } as never, { bypassDocumentValidation: true });
  await source.collection('goals').updateOne({}, { $set: { outcome: CANARY } });
  text = stringifyExport(await exportDatabase(source, { NODE_ENV: 'test' }));
}, 120_000);
afterAll(async () => {
  rmSync(dir, { recursive: true, force: true });
  await dropTestDbs();
});

interface Run { code: number; out: string; err: string }
async function run(db: Db, input: string, options: { argv?: string[]; env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform } = {}): Promise<Run & { opened: boolean }> {
  const lines = { out: '', err: '' };
  let opened = false;
  const code = await runImport(options.argv ?? ['-'], options.env ?? { PP_MONGODB_URI: 'x', PP_MONGODB_DB: 'x' }, {
    open: async () => { opened = true; return { db, close: async () => undefined }; },
    readStdin: async () => input,
    platform: options.platform ?? 'linux',
    out: (line) => { lines.out += `${line}\n`; },
    err: (line) => { lines.err += `${line}\n`; },
  });
  return { code, ...lines, opened };
}
const names = async (db: Db): Promise<string[]> => (await db.listCollections({}, { nameOnly: true }).toArray()).map((info) => info.name);
const changed = (change: (value: JsonExport) => void): string => {
  const value = parseExport(text);
  change(value);
  return stringifyExport(value);
};

describe('pp import-json', () => {
  it('OWN-D133-AC-06 [api] round trip: an export loaded into an empty database gives every document back, byte for byte, and pp verify passes; accounts come back without a way to sign in', async () => {
    const target = await createTestDb('imdst');
    const done = await run(target, text);
    expect(done.code, done.err).toBe(0);
    expect(done.err).toBe('');
    expect(done.out).toMatch(/^pp import-json: PASS: \d+ documents in \d+ collections /);
    for (const word of [...NOT_EXPORTED, 'users.passwordHash', 'users.totp', 'users.recoveryCodes']) expect(done.out).toContain(word);

    expect((await names(target)).sort()).toEqual((await names(source)).sort());
    let compared = 0;
    for (const name of (await names(source)).filter((one) => !NOT_EXPORTED.includes(one))) {
      if (name === 'users') continue;
      const raw = async (db: Db): Promise<string[]> => (await db.collection(name).find({}, { raw: true }).sort({ _id: 1 }).toArray()).map((doc) => Buffer.from(doc as unknown as Uint8Array).toString('hex'));
      const [before, after] = [await raw(source), await raw(target)];
      expect(after, name).toEqual(before); // the stored bytes: member order and number and date types too
      compared += before.length;
    }
    expect(compared).toBeGreaterThan(100);
    const users = async (db: Db) => await db.collection('users').find().sort({ _id: 1 }).toArray();
    expect(await users(target)).toEqual((await users(source)).map((user) => ({ ...user, ...BLANK_SECRETS.users })));
    expect(await target.collection('sessions').countDocuments()).toBe(0);
    const ids = async (db: Db) => (await db.collection('migrations').find().sort({ _id: 1 }).toArray()).map((doc) => doc._id);
    expect(await ids(target)).toEqual(await ids(source));

    const lines: string[] = [];
    const services = (db: Db) => createServices({ db, clock: fixedClock(new Date(FIXTURE_NOW)), config: { nodeEnv: 'test' } });
    expect(await runVerify([], {}, { open: async () => ({ db: target, close: async () => undefined }), services, out: (line) => lines.push(line), err: () => undefined }), lines.join('\n')).toBe(0);
    expect(await services(target).ready()).toBe(true);

    // a second run finds the documents and touches nothing
    const again = await run(target, text);
    expect(again.code).toBe(1);
    expect(again.err).toMatch(/is not empty \(documents in .*projects.*nothing was changed/s);
    expect(await target.collection('projects').countDocuments()).toBe(await source.collection('projects').countDocuments());
  });

  it('OWN-D133-AC-07 [api] refusals: a database with one document, another schema version or format, a cut, empty or incomplete input, and production data on a Mac; nothing is written and no data is quoted', async () => {
    const used = await createTestDb('imused');
    await used.collection('sessions').insertOne({ _id: 1 } as never);
    expect((await run(used, text)).err).toMatch(/not empty \(documents in sessions\)/);
    expect(await names(used)).toEqual(['sessions']);

    const empty = await createTestDb('imempty');
    const refused = async (input: string, message: RegExp, platform: NodeJS.Platform = 'linux'): Promise<void> => {
      const done = await run(empty, input, { platform });
      expect(done.code, String(message)).toBe(1);
      expect(done.err).toMatch(message);
      expect(done.err + done.out).not.toContain(CANARY);
      expect(done.opened).toBe(false); // refused before the database is opened
    };
    await refused(changed((value) => { value.schemaVersion -= 1; }), /has schema version \d+ and this build has \d+\. Check out the release that made the backup/);
    await refused(changed((value) => { value.formatVersion = 2; }), /not a whole export/);
    await refused(text.slice(0, text.indexOf(CANARY) + CANARY.length), /not a whole export/);
    await refused('', /the input is empty/);
    await refused(changed((value) => { delete value.collections.tasks; }), /not whole: tasks missing/);
    await refused(changed((value) => { value.collections.migrations = []; }), /never holds/);
    await refused(changed((value) => { value.collections['system.views'] = []; }), /never holds/);
    await refused(changed((value) => { value.collections.goals?.push({ name: CANARY }); }), /goals is not a list of documents with ids/);
    await refused(changed((value) => { value.collections.goals?.push(value.collections.goals[0] as never); }), /goals holds an id twice/);
    await refused(changed((value) => { value.source = 'production'; }), /production data \(source: production\), and on a Mac such a copy is never kept/, 'darwin');
    await refused(changed((value) => { delete value.source; }), /source: unknown/, 'darwin'); // an export from before OWN-D133
    expect(await names(empty)).toEqual([]);
  });

  it('OWN-D133-AC-08 [api] a load that breaks off leaves an empty database and names no value; a document that the validator would refuse is loaded and named; a secret in the input is not loaded', async () => {
    const target = await createTestDb('imbreak');
    const clash = changed((value) => { const [first] = value.collections.projects as { _id: string; key: string }[]; value.collections.projects?.push({ ...first, _id: 'prj_01JD5K8Q2M7R4T9W3XAB6C0DEF' }); });
    const broken = await run(target, clash);
    expect(broken.code).toBe(1);
    expect(broken.err).toMatch(/projects could not be loaded: the database answered \S+.*the database is empty again/);
    expect(broken.err).not.toContain(String((parseExport(text).collections.projects?.[0] as { key: string }).key));
    expect(await names(target)).toEqual([]);

    const odd = await run(target, changed((value) => {
      (value.collections.goals?.[0] as Record<string, unknown>).oldMember = 1;
      (value.collections.users?.[0] as Record<string, unknown>).passwordHash = HASH;
    }));
    expect(odd.code, odd.err).toBe(0);
    expect(odd.err).toMatch(/^pp: NOTE: goals holds documents that today's validator would refuse \(\S+\); they are loaded as they were\n$/);
    expect(await target.collection('goals').countDocuments({ oldMember: 1 })).toBe(1);
    expect(await target.collection('users').countDocuments({ passwordHash: { $ne: null } })).toBe(0);
  });

  it('usage is 2: one argument, no key or connection as an argument (and it is not repeated), no default database; an unreadable file is 1', async () => {
    const db = await createTestDb('imusage');
    const secret = ['mongodb://u:', 'synthetic', '@h/'].join('');
    for (const argv of [[], ['a', 'b'], ['--uri', secret], [`--uri=${secret}`], [secret]]) {
      const done = await run(db, text, { argv });
      expect([done.code, done.opened], argv.join(' ')).toEqual([2, false]);
      expect(done.err).not.toContain('synthetic');
    }
    for (const env of [{}, { PP_MONGODB_URI: 'x' }, { PP_MONGODB_DB: 'x' }]) expect((await run(db, text, { env })).code).toBe(2);
    expect(await run(db, text, { argv: [join(dir, 'none')] })).toMatchObject({ code: 1, opened: false });
    // every stored secret member has its blank, so a new one cannot come back as a missing member
    for (const [name, paths] of Object.entries(SECRET_PATHS)) if (name in VALIDATORS) expect(Object.keys(BLANK_SECRETS[name] ?? {}).sort(), name).toEqual([...new Set(paths.map((path) => path.split('/')[1]))].sort());
  });

  // the real `age`, on machines that have it (the Mac and the server); the other backup tests use a stand-in
  it.skipIf(spawnSync('age', ['--version']).error !== undefined)('OWN-D133-AC-09 [api] the documented pipe with the real age: the encrypted export holds no plan text, and age -d into import-json gives the plan back; a wrong key loads nothing', async () => {
    const key = (): string => /AGE-SECRET-KEY-\S+/.exec(execFileSync('age-keygen', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }))?.[0] ?? '';
    const [right, wrong] = [key(), key()];
    const recipient = execFileSync('age-keygen', ['-y'], { input: `${right}\n`, encoding: 'utf8' }).trim();
    const sealed = execFileSync('age', ['-r', recipient], { input: text, maxBuffer: 1 << 28 });
    expect(text).toContain(CANARY);
    expect(sealed.includes(CANARY)).toBe(false);
    expect(sealed.subarray(0, 21).toString()).toBe('age-encryption.org/v1');
    const file = join(dir, 'x.json.age');
    writeFileSync(file, sealed);

    const target = await createTestDb('image');
    const pipe = async (identity: string): Promise<Run> => {
      const env = { ...process.env, KEY: identity, NODE_ENV: 'test', PP_MONGODB_URI: TEST_MONGO_URI, PP_MONGODB_DB: target.databaseName };
      const command = `set -o pipefail; age -d -i <(printf '%s\\n' "$KEY") "${file}" | "${process.execPath}" --import tsx apps/api/cli/pp.ts import-json -`;
      return await promisify(execFile)('bash', ['-c', command], { cwd: APP, env }).then(({ stdout, stderr }) => ({ code: 0, out: stdout, err: stderr }), (error: { code: number; stdout: string; stderr: string }) => ({ code: error.code, out: error.stdout, err: error.stderr }));
    };
    const failed = await pipe(wrong);
    expect(failed.code).toBe(1);
    expect(failed.err).toMatch(/the input is empty \(was it decrypted\?\)/);
    expect(await names(target)).toEqual([]);
    const done = await pipe(right);
    expect(done.code, done.err).toBe(0);
    expect(await target.collection('projects').countDocuments()).toBe(await source.collection('projects').countDocuments());
  });
});

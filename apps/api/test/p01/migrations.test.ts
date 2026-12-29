import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { ALL_INDEXES, COLLECTION_NAMES, SETTINGS_DEFAULTS, VALIDATORS, buildValidator } from '@pp/schema';
import { BASELINE_MIGRATION_ID, DEFAULT_MIGRATIONS_DIR, MigrationError, SQUASHED_MIGRATION_IDS, listMigrationFiles, runMigrations } from '../../src/db/migrations.ts';
import { applyValidators, ensureIndexes } from '../../src/db/setup.ts';
import { createServices } from '../../src/services/create-services.ts';
import { PRODUCTION_OPERATIONS } from '../../src/registry/index.ts';
import { createTestDb, dropTestDbs } from '../support/testdb.ts';
import { buildTestApp } from '../support/test-app.ts';

afterAll(dropTestDbs);

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pp-mig-'));
  dirs.push(dir);
  return dir;
}

const PERSON_COMPANY = '0022-person-company';
const LOAD_BANDS = '0023-load-bands-five';
const PROJECT_MANAGER = '0024-person-kind-project-manager';
const MILESTONE_NUMBERS = '0025-milestone-numbers-in-order';
const TASK_BASIS = '0026-drop-task-basis';
const BRIEFINGS_BASELINES = '0027-drop-briefings-and-baselines';
const PERSON_KINDS = '0028-person-kinds';
const ASSIGNMENT_DATES = '0029-drop-assignment-dates';
const PROJECT_ALIASES = '0030-drop-project-aliases';
const PROJECT_ARCHIVED = '0031-project-archived'; // OWN-D148

describe('migrations', () => {
  it('P01-AC-13 [api] the baseline (0021-baseline since OWN-D58) applies once under a lock, a second run is a no-op, /readyz is 503 while one is pending and 200 after; the setup functions work against a throw-away database handle', async () => {
    const db = await createTestDb('mig');
    const { app, close } = await buildTestApp({ db, operations: PRODUCTION_OPERATIONS });
    try {
      // pending: nothing applied yet, so not ready
      const notReady = await app.inject({ method: 'GET', url: '/readyz' });
      expect(notReady.statusCode).toBe(503);
      expect(notReady.json()).toEqual({ status: 'fail' });

      // the baseline applies once; a second run is a no-op (OWN-D58: one script builds a fresh database at schema version 21)
      const first = await runMigrations(db, { appVersion: '9.9.9' });
      expect(first.applied).toEqual([BASELINE_MIGRATION_ID, PERSON_COMPANY, LOAD_BANDS, PROJECT_MANAGER, MILESTONE_NUMBERS, TASK_BASIS, BRIEFINGS_BASELINES, PERSON_KINDS, ASSIGNMENT_DATES, PROJECT_ALIASES, PROJECT_ARCHIVED]); // OWN-D59 adds 0022 after the baseline, OWN-D72 adds 0023, OWN-D73 adds 0024, OWN-D85 adds 0025
      const second = await runMigrations(db);
      expect(second.applied).toEqual([]);
      expect(second.alreadyApplied).toEqual([BASELINE_MIGRATION_ID, PERSON_COMPANY, LOAD_BANDS, PROJECT_MANAGER, MILESTONE_NUMBERS, TASK_BASIS, BRIEFINGS_BASELINES, PERSON_KINDS, ASSIGNMENT_DATES, PROJECT_ALIASES, PROJECT_ARCHIVED]);

      // the record: checksum is the sha256 of the file, status applied, no lock left behind (OPS-250, OPS-251 (1))
      const file = listMigrationFiles()[0];
      expect(file?.checksum).toBe(createHash('sha256').update(readFileSync(join(DEFAULT_MIGRATIONS_DIR, '0021-baseline.ts'))).digest('hex'));
      const records = await db.collection('migrations').find().toArray();
      expect(records).toHaveLength(11);
      expect(records[0]).toMatchObject({ _id: BASELINE_MIGRATION_ID, appVersion: '9.9.9', status: 'applied', checksum: file?.checksum });

      // schemaVersion and the seeded documents (DM-570, DM-112, REL-115)
      const settings = await db.collection('settings').findOne({ _id: 'settings' as never });
      expect(settings).toMatchObject({ schemaVersion: 31, loadBands: [0.75, 0.9, 1.1, 1.3, 1.5], installationName: SETTINGS_DEFAULTS.installationName, timezone: SETTINGS_DEFAULTS.timezone, version: 1 });
      const users = await db.collection<{ _id: string }>('users').find().sort({ _id: 1 }).toArray();
      expect(users.map((user) => user._id)).toEqual(['usr_owner', 'usr_system']);
      expect(users.find((user) => user._id === 'usr_owner')).toMatchObject({ role: 'owner', name: 'Owner', email: null, passwordHash: null, status: 'active' });
      expect(users.find((user) => user._id === 'usr_system')).toMatchObject({ email: 'system@pp.invalid', name: 'System', role: 'owner', passwordHash: null, totp: null });

      // every collection carries exactly the generated validator (what `pp verify` (4) compares) and every declared index exists
      const infos = (await db.listCollections({}, { nameOnly: false }).toArray()) as { name: string; options?: { validator?: unknown; validationAction?: string; validationLevel?: string } }[];
      for (const name of COLLECTION_NAMES.filter((n) => VALIDATORS[n])) {
        const info = infos.find((candidate) => candidate.name === name);
        expect(info, name).toBeDefined();
        expect(info?.options ?? {}).toMatchObject({ validationAction: 'error', validationLevel: 'strict' });
        expect(JSON.stringify(info?.options?.validator), name).toBe(JSON.stringify(buildValidator(VALIDATORS[name] as never)));
      }
      for (const declaration of ALL_INDEXES) {
        const present = await db.collection(declaration.collection).indexes();
        expect(present.some((index) => index.name === declaration.name), `${declaration.collection}.${declaration.name}`).toBe(true);
      }
      // the validator really refuses an invalid document
      await expect(db.collection('users').insertOne({ _id: 'usr_owner2' as never, nonsense: true })).rejects.toThrow();

      // ready now
      const ready = await app.inject({ method: 'GET', url: '/readyz' });
      expect(ready.statusCode).toBe(200);
      expect(ready.json()).toEqual({ status: 'ok' });

      // the setup functions are idempotent and take a handle (OPS-270)
      await applyValidators(db);
      await ensureIndexes(db);
      const services = createServices({ db, config: { nodeEnv: 'test' } });
      expect(await services.ready()).toBe(true);
      expect(await services.installationName()).toBeNull();
      expect(await services.today()).toMatch(/^\d{4}-\d{2}-\d{2}$/);

      // pending again: a directory with a second script the database has not seen (503 while it is pending)
      const dir = tempDir();
      cpSync(DEFAULT_MIGRATIONS_DIR, dir, { recursive: true }); // readiness only lists the files, it never imports them
      writeFileSync(join(dir, '0032-noop.ts'), "export const id = '0032-noop';\nexport const description = 'test';\nexport async function up() {}\n");
      const ahead = createServices({ db, config: { nodeEnv: 'test', migrationsDir: dir } });
      expect(await ahead.ready()).toBe(false);
      // schemaVersion ahead of the code also fails (OPS-251 (6))
      await db.collection('settings').updateOne({ _id: 'settings' as never }, { $set: { schemaVersion: 32 } });
      expect(await services.ready()).toBe(false);
      await db.collection('settings').updateOne({ _id: 'settings' as never }, { $set: { schemaVersion: 31 } });
      expect(await services.ready()).toBe(true);
    } finally {
      await close();
    }
  });

  it('refuses a changed script, honours the lock and rolls a failed script back (OPS-251)', async () => {
    const db = await createTestDb('mig');
    await runMigrations(db);

    // an applied script whose checksum differs is a failure
    await db.collection('migrations').updateOne({ _id: BASELINE_MIGRATION_ID as never }, { $set: { checksum: 'f'.repeat(64) } });
    await expect(runMigrations(db)).rejects.toMatchObject({ reason: 'checksum' });
    await db.collection('migrations').updateOne({ _id: BASELINE_MIGRATION_ID as never }, { $set: { checksum: listMigrationFiles()[0]?.checksum } });

    // a held lock is respected, an expired one is taken over; the lock is released after a run
    const now = new Date();
    await db.collection('migrations').insertOne({ _id: '__lock' as never, at: now, holder: 'other:1', expiresAt: new Date(now.getTime() + 60_000) });
    await expect(runMigrations(db)).rejects.toMatchObject({ reason: 'locked' });
    await db.collection('migrations').updateOne({ _id: '__lock' as never }, { $set: { expiresAt: new Date(now.getTime() - 1) } });
    await expect(runMigrations(db)).resolves.toMatchObject({ applied: [] });
    expect(await db.collection('migrations').countDocuments({ _id: '__lock' as never })).toBe(0);

    // two concurrent runs apply once between them
    const fresh = await createTestDb('mig');
    const outcomes = await Promise.allSettled([runMigrations(fresh), runMigrations(fresh)]);
    const applied = outcomes.flatMap((outcome) => (outcome.status === 'fulfilled' ? outcome.value.applied : []));
    expect(applied).toEqual([BASELINE_MIGRATION_ID, PERSON_COMPANY, LOAD_BANDS, PROJECT_MANAGER, MILESTONE_NUMBERS, TASK_BASIS, BRIEFINGS_BASELINES, PERSON_KINDS, ASSIGNMENT_DATES, PROJECT_ALIASES, PROJECT_ARCHIVED]);
    for (const outcome of outcomes) if (outcome.status === 'rejected') expect(outcome.reason).toBeInstanceOf(MigrationError);
    expect(await fresh.collection('migrations').countDocuments({ _id: { $ne: '__lock' as never } })).toBe(11);

    // a script that fails after writing leaves no record, no schemaVersion change and none of its writes
    const dir = tempDir();
    // a directory of test scripts numbered from 0001: the real baseline under the id 0001-baseline, then a script that fails
    const real = readFileSync(join(DEFAULT_MIGRATIONS_DIR, '0021-baseline.ts'), 'utf8').replaceAll("'../src/", `'${join(DEFAULT_MIGRATIONS_DIR, '../src')}/`).replace("id: '0021-baseline'", "id: '0001-baseline'");
    writeFileSync(join(dir, '0001-baseline.ts'), real);
    writeFileSync(
      join(dir, '0002-boom.ts'),
      "export const id = '0002-boom';\nexport const description = 'fails';\nexport async function up(ctx: { db: { collection(n: string): { insertOne(d: object, o: object): Promise<unknown> } }; session: object }) {\n  await ctx.db.collection('counters').insertOne({ _id: 'boom', value: 1 }, { session: ctx.session });\n  throw new Error('boom');\n}\n",
    );
    const target = await createTestDb('mig');
    await expect(runMigrations(target, { dir })).rejects.toMatchObject({ reason: 'failed' });
    expect(await target.collection('migrations').find({ _id: { $ne: '__lock' as never } }).toArray()).toEqual([expect.objectContaining({ _id: '0001-baseline' })]);
    expect(await target.collection('counters').countDocuments({ _id: 'boom' as never })).toBe(0);
    expect(await target.collection('settings').findOne({ _id: 'settings' as never })).toMatchObject({ schemaVersion: 1 });
  });

  it('OWN-D58 [api] a database that ran the 21 squashed migrations (live) records the baseline as applied and runs nothing; a database part-way through them is refused and told to upgrade with 8223e5c first', async () => {
    // live-shaped: a fresh database built by the baseline, then given the 21 old records instead of the baseline record (as live holds them)
    const db = await createTestDb('mig');
    await runMigrations(db);
    await db.collection('migrations').deleteMany({ _id: { $in: [BASELINE_MIGRATION_ID, PERSON_COMPANY, LOAD_BANDS, PROJECT_MANAGER, MILESTONE_NUMBERS, TASK_BASIS, BRIEFINGS_BASELINES, PERSON_KINDS, ASSIGNMENT_DATES, PROJECT_ALIASES, PROJECT_ARCHIVED] as never[] } }); // live holds none of them yet
    await db.collection('settings').updateOne({ _id: 'settings' as never }, { $set: { schemaVersion: 21 } });
    const at = new Date('2026-12-21T12:58:00Z');
    const old = SQUASHED_MIGRATION_IDS.map((id) => ({ _id: id, appliedAt: at, appVersion: '0.0.0', checksum: 'a'.repeat(64), durationMs: 1, status: 'applied' }));
    await db.collection('migrations').insertMany(old as never[]);
    const settingsBefore = await db.collection('settings').findOne({ _id: 'settings' as never });
    const logged: string[] = [];
    const run = await runMigrations(db, { log: (line) => logged.push(line) });
    expect(run.applied).toEqual([PERSON_COMPANY, LOAD_BANDS, PROJECT_MANAGER, MILESTONE_NUMBERS, TASK_BASIS, BRIEFINGS_BASELINES, PERSON_KINDS, ASSIGNMENT_DATES, PROJECT_ALIASES, PROJECT_ARCHIVED]); // the baseline is recorded, not run; 0022 (OWN-D59), 0023 (OWN-D72), 0024 (OWN-D73), 0025 (OWN-D85), 0026 (OWN-D109) and 0027 (OWN-D120) run after it
    expect(logged.join('\n')).toContain(`recorded ${BASELINE_MIGRATION_ID} as applied`);
    const baseline = await db.collection('migrations').findOne({ _id: BASELINE_MIGRATION_ID as never });
    expect(baseline).toMatchObject({ status: 'applied', checksum: listMigrationFiles()[0]?.checksum });
    // the 21 records are kept exactly as they were; settings change only in schemaVersion (21 -> 27, by 0022 to 0027; the thresholds are already five here); ready
    expect(await db.collection('migrations').find({ _id: { $in: SQUASHED_MIGRATION_IDS as never[] } }).sort({ _id: 1 }).toArray()).toEqual(old);
    expect(await db.collection('settings').findOne({ _id: 'settings' as never })).toEqual({ ...settingsBefore, schemaVersion: 31 });
    const services = createServices({ db, config: { nodeEnv: 'test' } });
    expect(await services.ready()).toBe(true);
    // a second run is a plain no-op
    const again: string[] = [];
    expect((await runMigrations(db, { log: (line) => again.push(line) })).applied).toEqual([]);
    expect(again).toEqual([]);

    // part-way: 20 of the 21 old records (an old dev volume, say) is refused, names the build to upgrade with, and writes nothing
    const partial = await createTestDb('mig');
    await partial.collection('settings').insertOne({ _id: 'settings' as never, schemaVersion: 20 });
    await partial.collection('migrations').insertMany(old.filter((record) => record._id !== '0021-size-from-tasks') as never[]);
    const refused = runMigrations(partial);
    await expect(refused).rejects.toMatchObject({ reason: 'squashed' });
    await expect(runMigrations(partial)).rejects.toThrow(/8223e5c/);
    expect(await partial.collection('migrations').countDocuments({ _id: BASELINE_MIGRATION_ID as never })).toBe(0);
    expect(await partial.collection('migrations').countDocuments({ _id: '__lock' as never })).toBe(0);
  });
});

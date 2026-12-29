import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { MongoClient } from 'mongodb';
import type { Db } from 'mongodb';
import { afterAll, describe, expect, it } from 'vitest';
import { FIXTURE_NOW, loadFixture } from '../../../../fixtures/synthetic/loader.ts';
import { runVerify, nonFinitePaths } from '../../cli/verify.ts';
import type { VerifyDeps } from '../../cli/verify.ts';
import { runMigrations } from '../../src/db/migrations.ts';
import { fixedClock } from '../../src/services/clock.ts';
import { createServices } from '../../src/services/create-services.ts';
import { systemPrincipal } from '../../src/services/system-context.ts';
import { TEST_MONGO_URI, createTestDb, dropTestDbs } from '../support/testdb.ts';

afterAll(dropTestDbs);

const run = promisify(execFile);
const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const WRITES = /^(insert|update|delete|findAndModify|drop|dropDatabase|dropIndexes|create|createIndexes|collMod|renameCollection|convertToCapped|reIndex)$/i;

/** Runs `pp verify` in-process over `db` and returns the exit code and the printed lines. */
async function verify(db: Db, argv: string[] = []): Promise<{ code: number; out: string[]; err: string[] }> {
  const out: string[] = [];
  const err: string[] = [];
  const deps: VerifyDeps = {
    open: async () => ({ db, close: async () => undefined }),
    // the fixture's "today" is 2026-12-04; the real clock would shift the read models
    services: (handle) => createServices({ db: handle, clock: fixedClock(new Date(FIXTURE_NOW)), config: { nodeEnv: 'test' } }),
    out: (line) => out.push(line),
    err: (line) => err.push(line),
  };
  return { code: await runVerify(argv, {}, deps), out, err };
}

describe('pp verify', () => {
  it('R1-DEPLOY pp verify: exits 0 on the seeded database without writing, prints the backup items as not run, and exits non-zero (naming the check) after a validator or an index is dropped, an orphan, a bad version or a duplicate key is planted', async () => {
    const db = await createTestDb('verify');
    await runMigrations(db);
    await loadFixture(db, { target: 'plan', uri: TEST_MONGO_URI, dbName: db.databaseName, nodeEnv: 'test' });

    // a client whose command stream we can read: verify must issue reads only
    const watched = await new MongoClient(TEST_MONGO_URI, { serverSelectionTimeoutMS: 5_000, monitorCommands: true }).connect();
    const commands: string[] = [];
    watched.on('commandStarted', (event) => commands.push(event.commandName));
    const watchedDb = watched.db(db.databaseName);
    const counts = async (): Promise<Record<string, number>> =>
      Object.fromEntries(await Promise.all((await db.listCollections().toArray()).map(async ({ name }) => [name, await db.collection(name).countDocuments()] as const)));
    try {
      const before = await counts();
      const settingsBefore = await db.collection('settings').findOne({});
      commands.length = 0;
      const clean = await verify(watchedDb);
      expect(clean.code, clean.out.join('\n')).toBe(0);
      expect(clean.err).toEqual([]);
      expect(commands.filter((name) => WRITES.test(name))).toEqual([]);
      expect(commands).toContain('aggregate');
      expect(await counts()).toEqual(before);
      expect(await db.collection('settings').findOne({})).toEqual(settingsBefore);

      // the report: items 4, 5 and 6 pass; the others are named as waiting for R4-BACKUP; ids and counts only
      const text = clean.out.join('\n');
      for (const name of ['(4) validators', '(4) indexes', '(5) project references', '(5) task milestones', '(5) versions', '(5) project keys', '(5) milestone numbers', '(6) plan.summary', '(6) plan.load', '(6) plan.dependencyTracker', '(6) plan.scheduleNotes', '(6) plan.health']) {
        expect(text, name).toMatch(new RegExp(`^PASS    ${name.replace(/[().]/g, '\\$&')}:`, 'm'));
      }
      expect(clean.out.filter((line) => line.startsWith('NOT RUN') && line.endsWith('(R4-BACKUP)'))).toHaveLength(6);
      expect(text).toMatch(/\(1\) mongorestore.*\(R4-BACKUP\)/);
      expect(text).toMatch(/\(9\) elapsed time.*\(R4-BACKUP\)/);
      expect(clean.out.at(-1)).toBe('pp verify: PASS (12 passed, 0 failed, 7 not run)');
      expect(text).not.toContain(TEST_MONGO_URI);

      // golden parity on the seeded fixture (QA-208 worksheet docs/golden/p5b-tracker.md): the tracker, the load team and the plan counts
      const services = createServices({ db, clock: fixedClock(new Date(FIXTURE_NOW)), config: { nodeEnv: 'test' } });
      const ctx = { access: systemPrincipal('cli').access, actor: systemPrincipal('cli').actor, today: '2026-12-04', asOf: null, audience: 'internal' as const };
      const tracker = (await services.plan.dependencyTracker(ctx, {})).data as { counts: unknown };
      expect(tracker.counts).toEqual({ rows: 12, open: 9, overdue: 1, soon: 3, later: 2, nodate: 3, done: 0, noOwner: 2 });
      expect(((await services.plan.load(ctx, {})).data as { team: unknown[] }).team).toHaveLength(12);
      expect(((await services.plan.summary(ctx, {})).data as { counts: { projectsInPlan: number } }).counts.projectsInPlan).toBe(9);

      // item 5: planted damage, each undone before the next
      const project = (await db.collection<{ _id: string }>('projects').findOne({}, { projection: { _id: 1 } })) as { _id: string };
      const milestone = (await db.collection<{ _id: string; projectId: string }>('milestones').findOne({ projectId: project._id }, { projection: { _id: 1 } })) as { _id: string };
      const otherProject = (await db.collection<{ _id: string }>('projects').findOne({ _id: { $ne: project._id } }, { projection: { _id: 1 } })) as { _id: string };
      const task = (await db.collection<{ _id: string; projectId: string; milestoneId: string }>('tasks').findOne({ milestoneId: { $type: 'string' } })) as { _id: string; projectId: string; milestoneId: string };
      const failing = async (label: string, expected: RegExp): Promise<void> => {
        const result = await verify(watchedDb);
        expect(result.code, label).toBe(1);
        expect(result.out.filter((line) => line.startsWith('FAIL')).join('\n'), label).toMatch(expected);
        expect(result.out.at(-1), label).toMatch(/^pp verify: FAIL \(/);
      };

      const orphan = { ...(await db.collection('milestones').findOne({ _id: milestone._id as never })), _id: 'mil_ORPHANFORTEST' as never, projectId: 'prj_DOESNOTEXIST' };
      await db.collection('milestones').insertOne(orphan as never, { bypassDocumentValidation: true });
      await failing('orphan milestone', /\(5\) project references: milestones: 1 without an existing projectId \(mil_ORPHANFORTEST\)/);
      await db.collection('milestones').deleteOne({ _id: 'mil_ORPHANFORTEST' as never });

      await db.collection('tasks').updateOne({ _id: task._id as never }, { $set: { milestoneId: (await db.collection('milestones').findOne({ projectId: otherProject._id }))?._id } }, { bypassDocumentValidation: true });
      await failing('cross-project milestone', /\(5\) task milestones: 1 tasks \(0 naming a missing milestone, 1 naming another project's milestone\)/);
      await db.collection('tasks').updateOne({ _id: task._id as never }, { $set: { milestoneId: task.milestoneId } }, { bypassDocumentValidation: true });

      await db.collection('milestones').updateOne({ _id: milestone._id as never }, { $set: { version: 0 } }, { bypassDocumentValidation: true });
      await failing('version 0', /\(5\) versions: milestones: 1 with a version/);
      await db.collection('milestones').updateOne({ _id: milestone._id as never }, { $set: { version: 1.5 } }, { bypassDocumentValidation: true });
      await failing('version 1.5', /\(5\) versions: milestones: 1 with a version/);
      await db.collection('milestones').updateOne({ _id: milestone._id as never }, { $set: { version: 1 } }, { bypassDocumentValidation: true });

      // the unique index would refuse a duplicate key, so drop it first (that is a failure of item 4 too)
      await db.collection('projects').dropIndex('projects_key_unique');
      const source = (await db.collection('projects').findOne({ _id: project._id as never })) as Record<string, unknown>;
      await db.collection('projects').insertOne({ ...source, _id: 'prj_DUPKEYFORTEST', rank: null } as never, { bypassDocumentValidation: true });
      const duplicate = await verify(watchedDb);
      expect(duplicate.code).toBe(1);
      expect(duplicate.out.filter((line) => line.startsWith('FAIL')).join('\n')).toMatch(/\(5\) project keys: 1 keys are held by more than one project \(2 documents\)/);
      await db.collection('projects').deleteOne({ _id: 'prj_DUPKEYFORTEST' as never });

      // nothing planted is left, but the dropped unique index is still a failure of item 4
      const missingIndex = await verify(watchedDb);
      expect(missingIndex.code).toBe(1);
      expect(missingIndex.out.filter((line) => line.startsWith('FAIL')).join('\n')).toMatch(/\(4\) indexes: projects\.projects_key_unique: missing/);

      // acceptance clause (OPS-700): after a validator is dropped, verify exits non-zero and names the collection
      await db.command({ collMod: 'projects', validator: {} });
      const dropped = await verify(watchedDb);
      expect(dropped.code).toBe(1);
      expect(dropped.out.filter((line) => line.startsWith('FAIL')).join('\n')).toMatch(/\(4\) validators: projects: no validator/);
      expect(dropped.out.at(-1)).toMatch(/^pp verify: FAIL \(/);
      expect(commands.filter((name) => WRITES.test(name))).toEqual([]);
    } finally {
      await watched.close();
    }
  }, 120_000);

  it('R1-DEPLOY pp verify: usage errors are 2, an unreadable database is 1 without naming the host, and the entry point reads the connection from the environment or --uri and never prints it', async () => {
    const db = await createTestDb('verifyentry');
    await runMigrations(db);
    const deps = { open: async () => ({ db, close: async () => undefined }), out: () => undefined, err: () => undefined };
    for (const argv of [['--bogus'], ['extra'], ['--uri'], ['--uri', 'http://x'], ['--uri', 'not-a-uri']]) {
      expect(await runVerify(argv, {}, deps), JSON.stringify(argv)).toBe(2);
    }
    const err: string[] = [];
    const down = { open: async () => { throw new Error('connect ECONNREFUSED db.internal.example:27017'); }, out: () => undefined, err: (line: string) => err.push(line) };
    expect(await runVerify([], {}, down)).toBe(1);
    expect(err.join('\n')).toMatch(/could not connect to the database \(Error\)/);
    expect(err.join('\n')).not.toContain('db.internal.example');

    // an empty migrated database has no plan: verify still passes (nothing violates a check), and a database with no collections fails
    const env = { ...process.env, PP_MONGODB_URI: TEST_MONGO_URI, PP_MONGODB_DB: db.databaseName, NODE_ENV: 'test' };
    const viaEnv = await run(process.execPath, ['--import', 'tsx', 'apps/api/cli/pp.ts', 'verify'], { cwd: ROOT, env });
    expect(viaEnv.stdout).toMatch(/^pp verify \(read-only\), database /);
    expect(viaEnv.stdout).toMatch(/pp verify: PASS \(/);
    expect(viaEnv.stdout + viaEnv.stderr).not.toContain(TEST_MONGO_URI);
    const viaFlag = await run(process.execPath, ['--import', 'tsx', 'apps/api/cli/pp.ts', 'verify', '--uri', TEST_MONGO_URI], { cwd: ROOT, env: { ...env, PP_MONGODB_URI: 'mongodb://127.0.0.1:1/' } });
    expect(viaFlag.stdout).toMatch(/pp verify: PASS \(/);
    expect(viaFlag.stdout + viaFlag.stderr).not.toContain(TEST_MONGO_URI);
    const empty = await createTestDb('verifyempty');
    await expect(run(process.execPath, ['--import', 'tsx', 'apps/api/cli/pp.ts', 'verify'], { cwd: ROOT, env: { ...env, PP_MONGODB_DB: empty.databaseName } })).rejects.toMatchObject({ code: 1 });
    await expect(run(process.execPath, ['--import', 'tsx', 'apps/api/cli/pp.ts', 'verify', '--bogus'], { cwd: ROOT, env })).rejects.toMatchObject({ code: 2 });
  }, 120_000);

  it('R1-DEPLOY pp verify: the NaN check walks the object, so NaN, Infinity and nested ones are found, and finite data is clean', () => {
    expect(nonFinitePaths({ a: 1, b: [2, { c: Number.NaN }], d: { e: Number.POSITIVE_INFINITY }, f: null, g: 'x' })).toEqual(['$.b.1.c', '$.d.e']);
    expect(nonFinitePaths({ rows: [{ cells: [0, 1.5, -2] }], team: [] })).toEqual([]);
    const loop: Record<string, unknown> = { n: Number.NaN };
    loop.self = loop;
    expect(nonFinitePaths(loop)).toEqual(['$.n']);
  });
});

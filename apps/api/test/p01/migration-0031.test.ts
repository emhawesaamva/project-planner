// OWN-D148 (2026-12-28): a project gets `archived`. Migration 0031 re-applies the `projects` validator and sets `archived: false` on every project that lacks it. This
// test builds the state before 0031 by hand (schema version 30, projects without the member under a validator that does not know it), runs the deploy's migrate step
// and compares EVERY collection, document by document: the one thing that may differ is the new member. Synthetic data only: the plan fixture.
import type { Db } from 'mongodb';
import { afterAll, describe, expect, it } from 'vitest';
import { ProjectSchema, VALIDATORS, buildValidator } from '@pp/schema';
import type { CollectionName } from '@pp/schema';
import { FIXTURE_NOW, loadFixture } from '../../../../fixtures/synthetic/loader.ts';
import { runVerify } from '../../cli/verify.ts';
import type { VerifyDeps } from '../../cli/verify.ts';
import * as migration0031 from '../../migrations/0031-project-archived.ts';
import { runMigrations } from '../../src/db/migrations.ts';
import { fixedClock } from '../../src/services/clock.ts';
import { createServices } from '../../src/services/create-services.ts';
import { latestSchemaVersion, migrationsAfter } from '../support/later-migrations.ts';
import { makeProject } from '../support/projects.ts';
import { refApp } from '../support/ref.ts';
import { TEST_MONGO_URI, createTestDb, dropTestDbs } from '../support/testdb.ts';

afterAll(dropTestDbs);

const MIGRATION = '0031-project-archived';
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const storedValidator = async (db: Db, name: string): Promise<string> => {
  const [info] = (await db.listCollections({ name }, { nameOnly: false }).toArray()) as { options?: { validator?: unknown } }[];
  return JSON.stringify(info?.options?.validator ?? null);
};
const generated = (name: string): string => JSON.stringify(buildValidator(VALIDATORS[name as CollectionName] as never));
async function dump(db: Db): Promise<Record<string, Json[]>> {
  const out: Record<string, Json[]> = {};
  for (const { name } of await db.listCollections({}, { nameOnly: true }).toArray()) out[name] = (await db.collection(name).find({}).sort({ _id: 1 }).toArray()) as Json[];
  return out;
}
async function verify(db: Db): Promise<{ code: number; out: string[] }> {
  const out: string[] = [];
  const deps: VerifyDeps = {
    open: async () => ({ db, close: async () => undefined }), services: (handle) => createServices({ db: handle, clock: fixedClock(new Date(FIXTURE_NOW)), config: { nodeEnv: 'test' } }),
    out: (line) => out.push(line), err: (line) => out.push(line),
  };
  return { code: await runVerify([], {}, deps), out };
}

describe('migration 0031 (OWN-D148 the member archived of a project)', () => {
  it('OWN-D148-AC-09 [api] on a live-shaped database (schema version 30, projects without archived) the migration adds archived false to every project, deleted ones too, deletes and changes nothing else in any collection, writes no history, leaves EVERY collection with the generated validator; a second run changes nothing and keeps a project that was archived meanwhile; the API then archives', async () => {
    const db = await createTestDb('mig0031');
    const r = await refApp({ db });
    await loadFixture(db, { target: 'plan', uri: TEST_MONGO_URI, dbName: db.databaseName, nodeEnv: 'test' });
    try {
      const gone = await makeProject(r, { type: 'work', lifecycle: 'active', startDate: '2027-01-04' });
      expect((await r.call('DELETE', `/projects/${gone.key}`, { ifMatch: gone.version })).status).toBe(200);
      const closed = await makeProject(r, { type: 'work', lifecycle: 'complete', startDate: '2026-11-02', closure: { date: '2026-11-20' } });

      // ---- the state before 0031: no project has the member, and the validator of the build before refuses it ----
      const clean = await dump(db);
      const old = buildValidator(ProjectSchema.omit({ archived: true }) as never);
      await db.command({ collMod: 'projects', validator: old, validationLevel: 'strict', validationAction: 'error' });
      await db.collection('projects').updateMany({}, { $unset: { archived: '' } });
      await db.collection('settings').updateOne({ _id: 'settings' as never }, { $set: { schemaVersion: 30 } });
      await db.collection('migrations').deleteMany({ _id: { $in: [MIGRATION, ...migrationsAfter(MIGRATION)] as never[] } });
      const names = Object.keys(VALIDATORS) as CollectionName[];
      const differing: string[] = [];
      for (const name of names) if ((await storedValidator(db, name)) !== generated(name)) differing.push(name);
      expect(differing).toEqual(['projects']);
      expect(await r.services.ready()).toBe(false); // schema version 30 is behind the code
      const before = await dump(db);
      expect(before.projects?.length).toBeGreaterThan(5);
      expect(before.projects?.some((project) => 'archived' in project)).toBe(false);
      expect(before.projects?.filter((project) => project.deletedAt !== null).map((project) => project._id)).toEqual([gone.id]);

      // ---- the deploy's migrate step ----
      const logged: string[] = [];
      expect((await runMigrations(db, { log: (line) => logged.push(line) })).applied).toEqual([MIGRATION, ...migrationsAfter(MIGRATION)]);
      expect(logged).toEqual(['validators re-applied (OWN-D148): projects', `projects: archived set to false on ${before.projects?.length} document(s)`, `applied ${MIGRATION}`]);
      for (const name of names) expect(await storedValidator(db, name), name).toBe(generated(name));

      // nothing is deleted and nothing else changes: every collection holds what it held, but for the new member, the schema version and the record of the run
      const after = await dump(db);
      expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort());
      for (const name of Object.keys(before)) {
        if (name === 'migrations') continue;
        const expected = name === 'projects' ? before.projects?.map((project) => ({ ...project, archived: false })) : name === 'settings' ? before.settings?.map((settings) => ({ ...settings, schemaVersion: latestSchemaVersion() })) : before[name];
        expect(after[name], name).toEqual(expected);
        expect(after[name]?.length, name).toBe(before[name]?.length);
      }
      expect(after.migrations?.map((record) => record._id)).toEqual([...(before.migrations ?? []).map((record) => record._id), MIGRATION]);
      for (const name of Object.keys(clean)) if (name !== 'migrations') expect(after[name], `${name} is as the current build wrote it`).toEqual(clean[name]);
      expect(await r.services.ready()).toBe(true);
      const checked = await verify(db);
      expect(checked.code, checked.out.join('\n')).toBe(0);

      // ---- the API works on the migrated projects: an open one, a closed one, and the deleted one after its restore ----
      const archive = async (id: string) => r.call('POST', `/projects/${id}/archive`, { ifMatch: ((await db.collection('projects').findOne({ _id: id as never })) as unknown as Json).version, body: {} });
      for (const id of [closed.id, (before.projects?.find((project) => project.key === 'alpha-upgrade') as Json)._id as string]) {
        const done = await archive(id);
        expect(done.status, JSON.stringify(done.body)).toBe(200);
        expect(done.body.data.archived).toBe(true);
      }
      expect((await r.call('POST', `/projects/${gone.id}/restore`, { body: {} })).body.data).toMatchObject({ archived: false, deletedAt: null });

      // ---- a second run is a no-op, and the script itself repeats harmlessly: an archived project stays archived ----
      const settled = await dump(db);
      expect((await runMigrations(db)).applied).toEqual([]);
      const again: string[] = [];
      await migration0031.schema?.({ db, log: (line) => again.push(line) });
      const session = db.client.startSession();
      try {
        await session.withTransaction(async () => { again.length = 1; await migration0031.up({ db, session, log: (line) => again.push(line), now: new Date(FIXTURE_NOW) }); });
      } finally {
        await session.endSession();
      }
      expect(again).toEqual(['validators re-applied (OWN-D148): projects', 'projects: archived set to false on 0 document(s)']);
      expect(await dump(db)).toEqual(settled);
      expect(settled.projects?.filter((project) => project.archived).length).toBe(2);
      expect((await verify(db)).code).toBe(0);
    } finally {
      await r.close();
    }
  }, 120_000);
});

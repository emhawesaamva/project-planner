// OWN-D59 (2026-12-21): people get `company`. Migration 0022 re-applies the `people` validator and sets `company: null` on every person that lacks it. This test builds
// the live state before 0022 by hand: the 21 squashed migrations and the baseline recorded, schemaVersion 21, people without the member and a `people` validator that
// does not know it (the generated validator of the person schema without `company`). Lesson of 0016: it compares the stored validator of EVERY collection after.
import type { Db } from 'mongodb';
import { afterAll, describe, expect, it } from 'vitest';
import { PersonSchema, VALIDATORS, buildValidator } from '@pp/schema';
import type { CollectionName } from '@pp/schema';
import { FIXTURE_NOW, loadFixture } from '../../../../fixtures/synthetic/loader.ts';
import { runVerify } from '../../cli/verify.ts';
import type { VerifyDeps } from '../../cli/verify.ts';
import * as migration0022 from '../../migrations/0022-person-company.ts';
import { BASELINE_MIGRATION_ID, SQUASHED_MIGRATION_IDS, runMigrations } from '../../src/db/migrations.ts';
import { fixedClock } from '../../src/services/clock.ts';
import { createServices } from '../../src/services/create-services.ts';
import { refApp } from '../support/ref.ts';
import { latestSchemaVersion, migrationsAfter } from '../support/later-migrations.ts';
import { TEST_MONGO_URI, createTestDb, dropTestDbs } from '../support/testdb.ts';

afterAll(dropTestDbs);

const MIGRATION = '0022-person-company';
type Doc = Record<string, unknown> & { _id: string };

const storedValidator = async (db: Db, name: string): Promise<string> => {
  const [info] = (await db.listCollections({ name }, { nameOnly: false }).toArray()) as { options?: { validator?: unknown } }[];
  return JSON.stringify(info?.options?.validator ?? null);
};
const generated = (name: string): string => JSON.stringify(buildValidator(VALIDATORS[name as CollectionName] as never));

async function verify(db: Db): Promise<{ code: number; out: string[] }> {
  const out: string[] = [];
  const deps: VerifyDeps = {
    open: async () => ({ db, close: async () => undefined }),
    services: (handle) => createServices({ db: handle, clock: fixedClock(new Date(FIXTURE_NOW)), config: { nodeEnv: 'test' } }),
    out: (line) => out.push(line),
    err: (line) => out.push(line),
  };
  return { code: await runVerify([], {}, deps), out };
}

describe('migration 0022 (OWN-D59 the person company)', () => {
  it('OWN-D59 [api] on a live-shaped database (squashed records, baseline, schemaVersion 21, people without company), 0022 re-applies the people validator so EVERY collection holds the generated validator, sets company null on every person (soft-deleted too), writes no history, and repeats as a no-op', async () => {
    const db = await createTestDb('mig0022');
    const r = await refApp({ db });
    await loadFixture(db, { target: 'plan', uri: TEST_MONGO_URI, dbName: db.databaseName, nodeEnv: 'test' });
    try {
      // ---- the state before 0022, as live holds it after the OWN-D58 deploy ----
      const oldPeople = PersonSchema.omit({ company: true });
      await db.command({ collMod: 'people', validator: buildValidator(oldPeople), validationLevel: 'strict', validationAction: 'error' });
      await db.collection('people').updateMany({}, { $unset: { company: '' } }, { bypassDocumentValidation: true });
      const people0 = (await db.collection('people').find({}).sort({ _id: 1 }).toArray()) as unknown as Doc[];
      expect(people0.length).toBeGreaterThan(3);
      await db.collection('people').updateOne({ _id: people0[0]?._id as never }, { $set: { deletedAt: new Date(FIXTURE_NOW) } }, { bypassDocumentValidation: true });
      await db.collection('migrations').deleteMany({ _id: { $ne: '__lock' as never } });
      const at = new Date('2026-12-21T12:58:00Z');
      await db.collection('migrations').insertMany([...SQUASHED_MIGRATION_IDS, BASELINE_MIGRATION_ID].map((id) => ({ _id: id, appliedAt: at, appVersion: '0.0.0', checksum: 'a'.repeat(64), durationMs: 1, status: 'applied' })) as never[]);
      await db.collection('settings').updateOne({ _id: 'settings' as never }, { $set: { schemaVersion: 21 } });
      const names = Object.keys(VALIDATORS) as CollectionName[];
      const differing: string[] = [];
      for (const name of names) if ((await storedValidator(db, name)) !== generated(name)) differing.push(name);
      expect(differing).toEqual(['people']);
      expect(await r.services.ready()).toBe(false); // schemaVersion 21 is behind the code
      const before = (await db.collection('people').find({}).sort({ _id: 1 }).toArray()) as unknown as Doc[];
      const audit = await db.collection('auditLog').countDocuments({});
      const history = await db.collection('changeSets').countDocuments({});

      // ---- the deploy's migrate step ----
      const logged: string[] = [];
      // the baseline record exists with a fake checksum: the runner checks it, so give it the real one
      const files = (await import('../../src/db/migrations.ts')).listMigrationFiles();
      await db.collection('migrations').updateOne({ _id: BASELINE_MIGRATION_ID as never }, { $set: { checksum: files[0]?.checksum } });
      expect((await runMigrations(db, { log: (line) => logged.push(line) })).applied).toEqual([MIGRATION, ...migrationsAfter(MIGRATION)]);
      expect(logged.join('\n')).toContain('validators re-applied (OWN-D59): people');
      expect(logged.join('\n')).toContain(`people: company set to null on ${before.length} document(s)`);
      expect(await db.collection('settings').findOne({ _id: 'settings' as never })).toMatchObject({ schemaVersion: latestSchemaVersion() });
      for (const name of names) expect(await storedValidator(db, name), name).toBe(generated(name));
      const after = (await db.collection('people').find({}).sort({ _id: 1 }).toArray()) as unknown as Doc[];
      expect(after).toEqual(before.map((doc) => ({ ...doc, company: null }))); // version and updatedAt untouched, soft-deleted included
      expect(await db.collection('auditLog').countDocuments({})).toBe(audit);
      expect(await db.collection('changeSets').countDocuments({})).toBe(history);
      expect(await r.services.ready()).toBe(true);
      const checked = await verify(db);
      expect(checked.code, checked.out.join('\n')).toBe(0);

      // a person update works through the API and an empty company is stored as null
      const live = after.find((doc) => doc.deletedAt === null) as Doc;
      const set = await r.call('PATCH', `/people/${live._id}`, { ifMatch: live.version as number, body: { company: 'Example Corp' } });
      expect(set.status, JSON.stringify(set.body)).toBe(200);
      expect(set.body.data.company).toBe('Example Corp');
      const cleared = await r.call('PATCH', `/people/${live._id}`, { ifMatch: set.body.data.version, body: { company: '  ' } });
      expect(cleared.status, JSON.stringify(cleared.body)).toBe(200);
      expect(cleared.body.data.company).toBeNull();

      // a second run is a no-op, and the script itself repeats harmlessly
      expect((await runMigrations(db)).applied).toEqual([]);
      const session = db.client.startSession();
      const again: string[] = [];
      try {
        await session.withTransaction(async () => {
          await migration0022.up({ db, session, log: (line) => again.push(line), now: new Date(FIXTURE_NOW) });
        });
      } finally {
        await session.endSession();
      }
      expect(again).toEqual(['people: company set to null on 0 document(s)']);
    } finally {
      await r.close();
    }
  });
});

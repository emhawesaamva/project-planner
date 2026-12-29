// OWN-D73 (2026-12-22): a person's `kind` gains `project-manager`. Migration 0024 re-applies the validators of `people` and `baselines` (a snapshot kept each person's
// kind; the baselines are gone since OWN-D121, and 0027 drops an old collection of them) and changes no document. Each case builds the live state before it by hand: the records, the schema version and the validators that did not know the kind.
import type { Db } from 'mongodb';
import { afterAll, describe, expect, it } from 'vitest';
import { VALIDATORS, buildValidator } from '@pp/schema';
import type { CollectionName } from '@pp/schema';
import { FIXTURE_NOW, loadFixture } from '../../../../fixtures/synthetic/loader.ts';
import { runVerify } from '../../cli/verify.ts';
import type { VerifyDeps } from '../../cli/verify.ts';
import * as migration0024 from '../../migrations/0024-person-kind-project-manager.ts';
import { BASELINE_MIGRATION_ID, SQUASHED_MIGRATION_IDS, listMigrationFiles, runMigrations } from '../../src/db/migrations.ts';
import { fixedClock } from '../../src/services/clock.ts';
import { createServices } from '../../src/services/create-services.ts';
import { refApp } from '../support/ref.ts';
import { hasCollection, putOldBaselines } from '../support/old-baselines.ts';
import { latestSchemaVersion, migrationsAfter } from '../support/later-migrations.ts';
import { TEST_MONGO_URI, createTestDb, dropTestDbs } from '../support/testdb.ts';

afterAll(dropTestDbs);

const MIGRATION = '0024-person-kind-project-manager';
const NEXT = migrationsAfter(MIGRATION); // the later scripts run after it
type Json = Record<string, unknown>;
const NAMES = Object.keys(VALIDATORS) as CollectionName[];

const storedValidator = async (db: Db, name: string): Promise<string> => {
  const [info] = (await db.listCollections({ name }, { nameOnly: false }).toArray()) as { options?: { validator?: unknown } }[];
  return JSON.stringify(info?.options?.validator ?? null);
};
const generated = (name: string): string => JSON.stringify(buildValidator(VALIDATORS[name as CollectionName] as never));
const differing = async (db: Db): Promise<string[]> => {
  const out: string[] = [];
  for (const name of NAMES) if ((await storedValidator(db, name)) !== generated(name)) out.push(name);
  return out.sort();
};
const properties = (node: Json): Record<string, Json> => node.properties as Record<string, Json>;

/** The generated validator of `people` without the kind, as every build before 0024 made it. */
function withoutKind(): Json {
  const text = generated('people');
  expect(text).toContain('"placeholder","project-manager"');
  return JSON.parse(text.replaceAll('"placeholder","project-manager"', '"placeholder"')) as Json;
}
const setValidator = (db: Db, name: string, validator: Json) => db.command({ collMod: name, validator, validationLevel: 'strict', validationAction: 'error' });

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
const all = (db: Db, name: string) => db.collection(name).find({}).sort({ _id: 1 }).toArray();

describe('migration 0024 (OWN-D73 the kind project-manager)', () => {
  it('OWN-D73 [api] on a live-shaped database (schemaVersion 23), 0024 re-applies the people validator so EVERY collection holds the generated validator, changes no document, lets a person become a project manager, and repeats as a no-op', async () => {
    const db = await createTestDb('mig0024');
    const r = await refApp({ db });
    await loadFixture(db, { target: 'plan', uri: TEST_MONGO_URI, dbName: db.databaseName, nodeEnv: 'test' });
    try {
      // ---- the state before 0024 ----
      await setValidator(db, 'people', withoutKind());
      await putOldBaselines(db);
      await db.collection('settings').updateOne({ _id: 'settings' as never }, { $set: { schemaVersion: 23 } });
      await db.collection('migrations').deleteMany({ _id: { $in: [MIGRATION, ...NEXT] as never[] } });
      expect(await differing(db)).toEqual(['people']); // no other collection stores a person's kind
      expect(await r.services.ready()).toBe(false); // schemaVersion 23 is behind the code
      const people = await all(db, 'people');
      expect(people.length).toBeGreaterThan(3);
      const id = people[0]?._id as never;
      await expect(db.collection('people').updateOne({ _id: id }, { $set: { kind: 'project-manager' } })).rejects.toThrow(/validation/i);
      const kept = { people, settings: await db.collection('settings').findOne({ _id: 'settings' as never }), auditLog: await all(db, 'auditLog'), changeSets: await all(db, 'changeSets') };

      // ---- the deploy's migrate step ----
      const logged: string[] = [];
      expect((await runMigrations(db, { log: (line) => logged.push(line) })).applied).toEqual([MIGRATION, ...NEXT]);
      expect(logged.join('\n')).toContain('validators re-applied (OWN-D73): people, baselines');
      expect(logged.join('\n')).not.toContain('WARNING');
      expect(await differing(db)).toEqual([]);
      for (const name of ['people', 'auditLog', 'changeSets'] as const) expect(await all(db, name), name).toEqual(kept[name]);
      expect(await db.collection('settings').findOne({ _id: 'settings' as never })).toEqual({ ...kept.settings, schemaVersion: latestSchemaVersion() });
      expect(await r.services.ready()).toBe(true);
      const checked = await verify(db);
      expect(checked.code, checked.out.join('\n')).toBe(0);

      expect(await hasCollection(db, 'baselines')).toBe(false); // OWN-D121: 0027 drops it at the end of the chain

      // the kind can be set; the database still refuses an unknown kind
      const set = await r.call('PATCH', `/people/${String(id)}`, { ifMatch: people[0]?.version as number, body: { kind: 'project-manager' } });
      expect(set.status, JSON.stringify(set.body)).toBe(200);
      await expect(db.collection('people').updateOne({ _id: id }, { $set: { kind: 'manager' } })).rejects.toThrow(/validation/i);

      // a second run is a no-op, and the script itself repeats harmlessly
      expect((await runMigrations(db)).applied).toEqual([]);
      const now = await all(db, 'people');
      await migration0024.schema?.({ db, log: () => undefined });
      const session = db.client.startSession();
      try {
        await session.withTransaction(async () => { await migration0024.up({ db, session, log: () => undefined, now: new Date(FIXTURE_NOW) }); });
      } finally {
        await session.endSession();
      }
      expect(await all(db, 'people')).toEqual(now);
      expect(await differing(db)).toEqual([]);
    } finally {
      await r.close();
    }
  });

  it('OWN-D73 [api] the chain 0022, 0023, 0024 applies in order from schemaVersion 21 (people without company, four thresholds, the old kinds) and ends with every generated validator in place', async () => {
    const db = await createTestDb('mig0024');
    const r = await refApp({ db });
    await loadFixture(db, { target: 'plan', uri: TEST_MONGO_URI, dbName: db.databaseName, nodeEnv: 'test' });
    try {
      const people = withoutKind() as { $jsonSchema: Json };
      delete properties(people.$jsonSchema).company;
      people.$jsonSchema.required = (people.$jsonSchema.required as string[]).filter((name) => name !== 'company');
      const settings = JSON.parse(generated('settings')) as { $jsonSchema: Json };
      Object.assign(properties(settings.$jsonSchema).loadBands as Json, { minItems: 4, maxItems: 4 });
      const old = [0.75, 1, 1.25, 1.5];
      await db.collection('people').updateMany({}, { $unset: { company: '' } }, { bypassDocumentValidation: true });
      await db.collection('settings').updateOne({ _id: 'settings' as never }, { $set: { schemaVersion: 21, loadBands: old } }, { bypassDocumentValidation: true });
      await putOldBaselines(db);
      for (const [name, validator] of [['people', people], ['settings', settings]] as const) await setValidator(db, name, validator);
      await db.collection('migrations').deleteMany({ _id: { $ne: '__lock' as never } });
      const record = (id: string, checksum: string) => ({ _id: id, appliedAt: new Date('2026-12-21T12:58:00Z'), appVersion: '0.0.0', checksum, durationMs: 1, status: 'applied' });
      await db.collection('migrations').insertMany([...SQUASHED_MIGRATION_IDS.map((id) => record(id, 'a'.repeat(64))), record(BASELINE_MIGRATION_ID, String(listMigrationFiles()[0]?.checksum))] as never[]);
      expect(await differing(db)).toEqual(['people', 'settings']);
      const before = await all(db, 'people');

      expect((await runMigrations(db)).applied).toEqual(['0022-person-company', '0023-load-bands-five', MIGRATION, ...NEXT]);
      expect(await differing(db)).toEqual([]);
      expect(await all(db, 'people')).toEqual(before.map((doc) => ({ ...doc, company: null })));
      expect(await db.collection('settings').findOne({ _id: 'settings' as never })).toMatchObject({ schemaVersion: latestSchemaVersion(), loadBands: [0.75, 0.9, 1.1, 1.3, 1.5] });
      expect(await r.services.ready()).toBe(true);
      const checked = await verify(db);
      expect(checked.code, checked.out.join('\n')).toBe(0);
      expect((await runMigrations(db)).applied).toEqual([]);
    } finally {
      await r.close();
    }
  });
});

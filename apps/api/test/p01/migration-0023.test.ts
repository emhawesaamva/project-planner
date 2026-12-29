// OWN-D72 (2026-12-22): the load table has six bands, so `settings.loadBands` holds five thresholds. Migration 0023 re-applies the validators of `settings` and `baselines` and
// converts the stored list. Each case builds the live state before 0023 by hand: the records up to 0022, schemaVersion 22, four thresholds in the settings and the validator that
// required four. The baselines are gone since OWN-D121: the case holds an old collection of them, which the chain passes over and 0027 drops.
import type { Db } from 'mongodb';
import { afterAll, describe, expect, it } from 'vitest';
import { SETTINGS_DEFAULTS, VALIDATORS, buildValidator, loadBandsFromLegacy } from '@pp/schema';
import type { CollectionName } from '@pp/schema';
import { FIXTURE_NOW, loadFixture } from '../../../../fixtures/synthetic/loader.ts';
import { runVerify } from '../../cli/verify.ts';
import type { VerifyDeps } from '../../cli/verify.ts';
import * as migration0023 from '../../migrations/0023-load-bands-five.ts';
import { runMigrations } from '../../src/db/migrations.ts';
import { fixedClock } from '../../src/services/clock.ts';
import { createServices } from '../../src/services/create-services.ts';
import { refApp } from '../support/ref.ts';
import { hasCollection, putOldBaselines } from '../support/old-baselines.ts';
import { latestSchemaVersion, migrationsAfter } from '../support/later-migrations.ts';
import { TEST_MONGO_URI, createTestDb, dropTestDbs } from '../support/testdb.ts';

afterAll(dropTestDbs);

const MIGRATION = '0023-load-bands-five';
const NEXT = migrationsAfter(MIGRATION); // the later scripts run after it
const OLD_DEFAULT = [0.75, 1, 1.25, 1.5];
const NEW_DEFAULT = [0.75, 0.9, 1.1, 1.3, 1.5];
type Doc = Record<string, unknown> & { _id: string };
type Json = Record<string, unknown>;

const storedValidator = async (db: Db, name: string): Promise<string> => {
  const [info] = (await db.listCollections({ name }, { nameOnly: false }).toArray()) as { options?: { validator?: unknown } }[];
  return JSON.stringify(info?.options?.validator ?? null);
};
const generated = (name: string): string => JSON.stringify(buildValidator(VALIDATORS[name as CollectionName] as never));

/** The validator as it was before 0023: exactly four thresholds. */
function fourThresholds(): Json {
  const validator = JSON.parse(generated('settings')) as { $jsonSchema: Json };
  const properties = (node: Json): Record<string, Json> => node.properties as Record<string, Json>;
  const list = properties(validator.$jsonSchema).loadBands as Json;
  expect(list).toMatchObject({ minItems: 5, maxItems: 5 });
  Object.assign(list, { minItems: 4, maxItems: 4 });
  return validator;
}
const collMod = (db: Db) => db.command({ collMod: 'settings', validator: fourThresholds(), validationLevel: 'strict', validationAction: 'error' });

/** Puts a migrated database back to the state before 0023, with the given thresholds stored. */
async function before0023(db: Db, loadBands: number[]): Promise<Doc> {
  await db.collection('settings').updateOne({ _id: 'settings' as never }, { $set: { loadBands, schemaVersion: 22 } }, { bypassDocumentValidation: true });
  await collMod(db);
  await db.collection('migrations').deleteMany({ _id: { $in: [MIGRATION, ...NEXT] as never[] } });
  return (await settingsOf(db)) as Doc;
}
const settingsOf = async (db: Db): Promise<Doc | null> => (await db.collection('settings').findOne({ _id: 'settings' as never })) as unknown as Doc | null;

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

describe('migration 0023 (OWN-D72 five load thresholds)', () => {
  it('OWN-D72 [api] on a live-shaped database (schemaVersion 22, the old default, old baselines), 0023 re-applies the settings validator so EVERY collection holds the generated validator, writes the new default, leaves the history alone, and repeats as a no-op', async () => {
    const db = await createTestDb('mig0023');
    const r = await refApp({ db });
    await loadFixture(db, { target: 'plan', uri: TEST_MONGO_URI, dbName: db.databaseName, nodeEnv: 'test' });
    try {
      // ---- the state before 0023 ----
      const before = await before0023(db, OLD_DEFAULT);
      expect(before.loadBands).toEqual(OLD_DEFAULT);
      await putOldBaselines(db);
      const names = Object.keys(VALIDATORS) as CollectionName[];
      const differing: string[] = [];
      for (const name of names) if ((await storedValidator(db, name)) !== generated(name)) differing.push(name);
      expect(differing).toEqual(['settings']);
      expect(await r.services.ready()).toBe(false); // schemaVersion 22 is behind the code
      const audit = await db.collection('auditLog').countDocuments({});
      const history = await db.collection('changeSets').countDocuments({});

      // ---- the deploy's migrate step ----
      const logged: string[] = [];
      expect((await runMigrations(db, { log: (line) => logged.push(line) })).applied).toEqual([MIGRATION, ...NEXT]);
      expect(logged.join('\n')).toContain('validators re-applied (OWN-D72): settings, baselines');
      expect(logged.join('\n')).toContain('settings: loadBands [0.75,1,1.25,1.5] -> [0.75,0.9,1.1,1.3,1.5] (the default)');
      expect(logged.join('\n')).not.toContain('WARNING');
      expect(await settingsOf(db)).toEqual({ ...before, loadBands: NEW_DEFAULT, schemaVersion: latestSchemaVersion() }); // version and updatedAt untouched
      for (const name of names) expect(await storedValidator(db, name), name).toBe(generated(name));
      expect(await db.collection('auditLog').countDocuments({})).toBe(audit);
      expect(await db.collection('changeSets').countDocuments({})).toBe(history);
      expect(await r.services.ready()).toBe(true);
      const checked = await verify(db);
      expect(checked.code, checked.out.join('\n')).toBe(0);

      expect(await hasCollection(db, 'baselines')).toBe(false); // OWN-D121: 0027 drops it at the end of the chain
      // settings can be written
      const patched = await r.call('PATCH', '/settings', { ifMatch: before.version as number, body: { windowMonths: 18 } });
      expect(patched.status, JSON.stringify(patched.body)).toBe(200);
      // the database itself refuses four thresholds in the settings now
      await expect(db.collection('settings').updateOne({ _id: 'settings' as never }, { $set: { loadBands: OLD_DEFAULT } })).rejects.toThrow(/validation/i);

      // a second run is a no-op, and the script itself repeats harmlessly
      expect((await runMigrations(db)).applied).toEqual([]);
      const session = db.client.startSession();
      const again: string[] = [];
      try {
        await session.withTransaction(async () => {
          await migration0023.up({ db, session, log: (line) => again.push(line), now: new Date(FIXTURE_NOW) });
        });
      } finally {
        await session.endSession();
      }
      expect(again).toEqual(['settings: loadBands already has five thresholds, nothing changed']);
    } finally {
      await r.close();
    }
  });

  it('OWN-D72 [api] a customised list keeps its four values and gains one, with a warning; one with no room between the first two gets the new default, with a warning; a list of five is left alone; the rule is the one of @pp/schema', async () => {
    const db = await createTestDb('mig0023');
    await runMigrations(db);
    for (const [stored, expected, warns] of [
      [[0.8, 1, 1.2, 1.4], [0.8, 0.9, 1, 1.2, 1.4], true],
      [[0.75, 0.78, 1.2, 1.4], [0.75, 0.76, 0.78, 1.2, 1.4], true],
      [[0.99, 1, 1.2, 1.4], NEW_DEFAULT, true],
      [OLD_DEFAULT, NEW_DEFAULT, false],
    ] as [number[], number[], boolean][]) {
      await before0023(db, stored);
      const logged: string[] = [];
      expect((await runMigrations(db, { log: (line) => logged.push(line) })).applied, stored.join('/')).toEqual([MIGRATION, ...NEXT]);
      expect(await settingsOf(db), stored.join('/')).toMatchObject({ loadBands: expected, schemaVersion: latestSchemaVersion() });
      expect(logged.some((line) => line.startsWith('WARNING settings: ')), stored.join('/')).toBe(warns);
      expect(loadBandsFromLegacy(stored)).toEqual(expected);
    }
    // five already there (a fresh database): nothing is written
    const custom = [0.6, 0.8, 1, 1.2, 2];
    await db.collection('settings').updateOne({ _id: 'settings' as never }, { $set: { loadBands: custom, schemaVersion: 22 } });
    await db.collection('migrations').deleteMany({ _id: { $in: [MIGRATION, ...NEXT] as never[] } });
    await runMigrations(db);
    expect(await settingsOf(db)).toMatchObject({ loadBands: custom });
    expect([...SETTINGS_DEFAULTS.loadBands]).toEqual(NEW_DEFAULT);
  });
});

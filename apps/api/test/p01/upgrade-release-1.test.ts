// REL-072 (R2-CHECK, OWN-D134): the upgrade of the Release 1 generation of the database to today's schema, as one run over a full synthetic plan.
// What this stands in for: the specification asks for a dump of Release 1's own synthetic database. None was taken, and the scripts that built that schema were
// squashed into `0021-baseline` (OWN-D58), so schema version 21, the oldest state this code upgrades, is put back by hand here: the plan fixture with every field,
// value, collection and record that 0022 to 0030 change or remove. What it cannot show: the answers of the OLD code. The answers compared below are those of
// today's code for the same plan, before it was put back and after the upgrade. Each script's own cases are in `migration-00NN.test.ts`.
import type { Db } from 'mongodb';
import { afterAll, describe, expect, it } from 'vitest';
import { ALL_INDEXES, VALIDATORS, buildValidator } from '@pp/schema';
import type { CollectionName } from '@pp/schema';
import { FIXTURE_NOW, loadFixture } from '../../../../fixtures/synthetic/loader.ts';
import { runVerify } from '../../cli/verify.ts';
import { SQUASHED_MIGRATION_IDS, listMigrationFiles, runMigrations } from '../../src/db/migrations.ts';
import { fixedClock } from '../../src/services/clock.ts';
import { createServices } from '../../src/services/create-services.ts';
import { latestSchemaVersion } from '../support/later-migrations.ts';
import { hasCollection, putOldBaselines } from '../support/old-baselines.ts';
import { refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';
import { TEST_MONGO_URI, createTestDb, dropTestDbs } from '../support/testdb.ts';

afterAll(dropTestDbs);

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const TEXT = 'SENTINEL-release-1';
const OLD_BANDS = [0.75, 1, 1.25, 1.5];

async function dump(db: Db): Promise<Record<string, Json[]>> {
  const out: Record<string, Json[]> = {};
  for (const { name } of await db.listCollections({}, { nameOnly: true }).toArray()) out[name] = (await db.collection(name).find({}).sort({ _id: 1 }).toArray()) as Json[];
  return out;
}
/** What the four read models of REL-072 answer. */
async function answers(r: Ref): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const model of ['summary', 'roadmap', 'load', 'health']) {
    const answer = await r.call('GET', `/plan/${model}`);
    expect(answer.status, `${model}: ${JSON.stringify(answer.body).slice(0, 300)}`).toBe(200);
    out[model] = answer.body.data;
  }
  return out;
}

/** Puts the database back to schema version 21: the inverse of what 0022 to 0030 do to documents. The validators are taken off; the scripts put them on again. */
async function putBackToRelease1(db: Db): Promise<void> {
  for (const name of ['people', 'settings', 'tasks', 'assignments', 'projects']) await db.command({ collMod: name, validator: {}, validationLevel: 'off' });
  await db.collection('people').updateMany({}, { $unset: { company: '' } }); // 0022
  await db.collection('settings').updateOne({ _id: 'settings' as never }, { $set: { loadBands: OLD_BANDS, schemaVersion: 21 } }); // 0023
  for (const row of await db.collection('milestones').find({ kind: 'milestone' }).sort({ number: -1 }).toArray()) await db.collection('milestones').updateOne({ _id: row._id }, { $set: { number: Number(row.number) * 10 } }); // 0025: gaps
  await db.collection('tasks').updateMany({}, { $set: { basis: TEXT } }); // 0026
  await putOldBaselines(db); // 0027
  await db.createCollection('briefings');
  await db.collection('briefings').insertOne({ _id: 'brf_01JD5K8Q2M7R4T9W3XAB6C0DE0' as never, title: TEXT });
  expect((await db.collection('people').updateMany({ kind: 'stakeholder' }, { $set: { capacity: [{ from: null, percent: 50, note: null }] } })).matchedCount).toBeGreaterThan(0); // 0028
  await db.collection('people').updateMany({ kind: 'consultant' }, { $set: { kind: 'external' } }); // 0028; see the second case
  await db.collection('assignments').updateMany({}, { $set: { from: null, to: null } }); // 0029
  await db.collection('projects').updateMany({}, { $set: { aliases: [TEXT] } }); // 0030
  await db.collection('migrations').deleteMany({});
  await db.collection('migrations').insertMany(SQUASHED_MIGRATION_IDS.map((id) => ({ _id: id, appliedAt: new Date('2026-12-21T12:58:00Z'), appVersion: '0.0.0', checksum: 'a'.repeat(64), durationMs: 1, status: 'applied' })) as never[]);
}

describe('the upgrade from the Release 1 generation (REL-072)', () => {
  it('REL-072 [api] schema version 21 with a full plan and a history goes to today\'s schema in one run: no document is lost, only the declared fields change, the read models answer as before, validators, indexes, readiness and pp verify are right, and a second run changes nothing', async () => {
    const db = await createTestDb('upr1');
    const r = await refApp({ db });
    await loadFixture(db, { target: 'plan', uri: TEST_MONGO_URI, dbName: db.databaseName, nodeEnv: 'test' });
    try {
      // a stakeholder (0028), no consultant (the second case), and a few real changes, so there is a history to carry
      expect((await r.call('POST', '/people', { body: { name: 'Sam Stakeholder', kind: 'stakeholder' }, key: 'rel-072-stakeholder' })).status).toBe(201);
      for (const person of (await db.collection('people').find({ kind: 'consultant' }).toArray()) as unknown as Json[]) expect((await r.call('PATCH', `/people/${person._id}`, { ifMatch: person.version, body: { kind: 'team' } })).status).toBe(200);
      const alpha = (await r.call('GET', '/projects/alpha-upgrade')).body.data;
      expect((await r.call('PATCH', '/projects/alpha-upgrade', { ifMatch: alpha.version, body: { summary: 'A change to carry over' } })).status).toBe(200);
      const plan = await answers(r);
      const now = await dump(db);

      await putBackToRelease1(db);
      expect(await r.services.ready()).toBe(false);
      const old = await dump(db);
      expect(JSON.stringify(old)).toContain(TEXT);

      const logged: string[] = [];
      const run = await runMigrations(db, { log: (line) => logged.push(line) });
      expect(run.applied).toEqual(listMigrationFiles().slice(1).map((file) => file.id)); // the baseline is recorded, not run (OWN-D58)
      expect(logged.join('\n')).not.toContain(TEXT);
      const after = await dump(db);

      // no document is lost; only the two retired collections go (OWN-D120, OWN-D121)
      const gone = ['baselines', 'briefings'];
      for (const name of gone) expect(await hasCollection(db, name), name).toBe(false);
      for (const [name, docs] of Object.entries(old)) if (!gone.includes(name)) expect((after[name] ?? []).map((doc) => String(doc._id)), name).toEqual(expect.arrayContaining(docs.map((doc) => String(doc._id))));
      // every field is as it was before the plan was put back, so nothing outside the declared transforms moved (`company` is new and null, OWN-D59)
      const expected = structuredClone(now);
      for (const person of expected.people ?? []) person.company = null;
      for (const [name, docs] of Object.entries(expected)) if (name !== 'migrations') expect(after[name], name).toEqual(docs);
      expect(JSON.stringify(after)).not.toContain(TEXT);

      expect(await answers(r)).toEqual(plan);

      const infos = (await db.listCollections({}, { nameOnly: false }).toArray()) as { name: string; options?: Json }[];
      for (const name of Object.keys(VALIDATORS) as CollectionName[]) {
        const info = infos.find((candidate) => candidate.name === name);
        expect(JSON.stringify(info?.options?.validator), name).toBe(JSON.stringify(buildValidator(VALIDATORS[name] as never)));
        expect(info?.options, name).toMatchObject({ validationLevel: 'strict', validationAction: 'error' });
      }
      for (const index of ALL_INDEXES) expect((await db.collection(index.collection).indexes()).map((one) => one.name), index.collection).toContain(index.name);
      expect((await db.collection('settings').findOne({ _id: 'settings' as never }))?.schemaVersion).toBe(latestSchemaVersion());
      expect((await r.app.inject({ method: 'GET', url: '/readyz' })).statusCode).toBe(200);
      const out: string[] = [];
      const say = (line: string): void => { out.push(line); };
      const code = await runVerify([], {}, { open: async () => ({ db, close: async () => undefined }), services: (handle) => createServices({ db: handle, clock: fixedClock(new Date(FIXTURE_NOW)), config: { nodeEnv: 'test' } }), out: say, err: say });
      expect(code, out.join('\n')).toBe(0);

      expect((await runMigrations(db)).applied).toEqual([]);
      expect(await dump(db)).toEqual(after);
    } finally {
      await r.close();
    }
  });

  // A known limit, found by this test and not repaired: 0022 puts on today's people validator, which has refused the word `external` since 0028, and then writes to every person.
  // An applied script is never edited (its checksum is stored), so a backup of schema version 21 that holds an external person needs a build from before 0028 first.
  it('REL-072 [api] schema version 21 with a person of the old kind external is refused at 0022: the step is rolled back, no document changes and the version stays 21', async () => {
    const db = await createTestDb('upr1x');
    const r = await refApp({ db });
    await loadFixture(db, { target: 'plan', uri: TEST_MONGO_URI, dbName: db.databaseName, nodeEnv: 'test' });
    try {
      expect((await r.call('POST', '/people', { body: { name: 'Val Vendor', kind: 'consultant' }, key: 'rel-072-consultant' })).status).toBe(201);
      expect((await r.call('POST', '/people', { body: { name: 'Sam Stakeholder', kind: 'stakeholder' }, key: 'rel-072-stakeholder' })).status).toBe(201);
      await putBackToRelease1(db);
      const old = await dump(db);
      await expect(runMigrations(db)).rejects.toMatchObject({ reason: 'failed', message: expect.stringContaining('0022-person-company') });
      const after = await dump(db);
      for (const [name, docs] of Object.entries(old)) if (name !== 'migrations') expect(after[name], name).toEqual(docs);
      expect((after.settings ?? [])[0]?.schemaVersion).toBe(21);
      expect(await r.services.ready()).toBe(false);
    } finally {
      await r.close();
    }
  });
});

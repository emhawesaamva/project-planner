// OWN-D128 (2026-12-26): the dates `from` and `to` of an assignment are removed and deleted everywhere they were stored, the change history included. Migration 0029 unsets them and
// re-applies the validator. The case makes real changes through the API, puts the old members back into every place the old build stored them, and then runs the migration.
import type { Db } from 'mongodb';
import { afterAll, describe, expect, it } from 'vitest';
import { VALIDATORS, buildValidator, ulidFor } from '@pp/schema';
import type { CollectionName } from '@pp/schema';
import { FIXTURE_NOW, loadFixture } from '../../../../fixtures/synthetic/loader.ts';
import { runVerify } from '../../cli/verify.ts';
import type { VerifyDeps } from '../../cli/verify.ts';
import * as migration0029 from '../../migrations/0029-drop-assignment-dates.ts';
import { runMigrations } from '../../src/db/migrations.ts';
import { fixedClock } from '../../src/services/clock.ts';
import { createServices } from '../../src/services/create-services.ts';
import { latestSchemaVersion, migrationsAfter } from '../support/later-migrations.ts';
import { makeProject } from '../support/projects.ts';
import { refApp } from '../support/ref.ts';
import { TEST_MONGO_URI, createTestDb, dropTestDbs } from '../support/testdb.ts';

afterAll(dropTestDbs);

const MIGRATION = '0029-drop-assignment-dates';
const NEXT = migrationsAfter(MIGRATION);
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const generated = (name: CollectionName): Json => JSON.parse(JSON.stringify(buildValidator(VALIDATORS[name] as never))) as Json;
const differing = async (db: Db): Promise<string[]> => {
  const out: string[] = [];
  for (const name of Object.keys(VALIDATORS) as CollectionName[]) {
    const [info] = (await db.listCollections({ name }, { nameOnly: false }).toArray()) as { options?: { validator?: unknown } }[];
    if (JSON.stringify(info?.options?.validator ?? null) !== JSON.stringify(generated(name))) out.push(name);
  }
  return out.sort();
};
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
const ok = async (answer: Promise<{ status: number; body: Json }>): Promise<Json> => {
  const got = await answer;
  expect(got.status, JSON.stringify(got.body)).toBeLessThan(300);
  return got.body;
};
/** Dates no other record of the fixture uses: whatever holds one of them holds a date of an assignment. */
const FROM = '2031-01-06';
const TO = '2031-02-07';
const holding = (all: Record<string, Json[]>, text: string): string[] => Object.keys(all).filter((name) => JSON.stringify(all[name]).includes(text)).sort();

describe('migration 0029 (OWN-D128 the dates of an assignment are removed with their data)', () => {
  it('OWN-D128-AC-01 OWN-D128-AC-02 [api] on a live-shaped database (schemaVersion 28) no document holds a date of an assignment afterwards, nothing else changes (capacity rows keep their from), a second run changes nothing, and undo, redo and a replayed request work without bringing one back', async () => {
    const db = await createTestDb('mig0029');
    const r = await refApp({ db });
    await loadFixture(db, { target: 'plan', uri: TEST_MONGO_URI, dbName: db.databaseName, nodeEnv: 'test' });
    try {
      // ---- real changes ----
      const p = await makeProject(r, { type: 'work', lifecycle: 'active', startDate: '2027-01-04', sizeDays: 5 });
      const gone = await makeProject(r, { type: 'work', lifecycle: 'active', startDate: '2027-01-04', sizeDays: 5 });
      const person = async (name: string): Promise<string> => (await ok(r.call('POST', '/people', { body: { name, kind: 'team', capacity: [{ from: '2027-01-04', percent: 80 }] }, key: `own-d128-${name.replace(' ', '-')}` }))).data.id;
      const ids = [await person('One A'), await person('Two B'), await person('Three C')] as [string, string, string];
      const url = `/projects/${p.key}/assignments`;
      const createBody = { personId: ids[0], allocationPercent: 50 };
      const created = await ok(r.call('POST', url, { body: createBody, key: 'own-d128-create' }));
      const only = (await ok(r.call('POST', url, { body: { personId: ids[1], allocationPercent: 30 } }))).data;
      const removed = (await ok(r.call('POST', url, { body: { personId: ids[2], allocationPercent: 20 } }))).data;
      await ok(r.call('POST', `/projects/${gone.key}/assignments`, { body: { personId: ids[0] } }));
      const mixed = await ok(r.call('PATCH', `/assignments/${created.data.id}`, { ifMatch: 1, body: { allocationPercent: 60 } }));
      const datesOnly = (await ok(r.call('PATCH', `/assignments/${only.id}`, { ifMatch: 1, body: { role: 'Stands for a date' } }))).changeSetId as string;
      await db.collection('assignments').updateOne({ _id: only.id }, { $set: { role: null } });
      const drop = (await ok(r.call('DELETE', `/assignments/${removed.id}`, { ifMatch: 1 }))).changeSetId as string;
      await ok(r.call('DELETE', `/projects/${gone.key}`, { ifMatch: (await ok(r.call('GET', `/projects/${gone.key}`))).data.version }));
      // a deleted baseline lives on in its history records, each with the whole snapshot (OWN-D121)
      const anyRecord = (await db.collection('auditLog').findOne({ entityType: 'assignments' })) as unknown as Json;
      const snapshot = { _id: 'bas_01JD5K8Q2M7R4T9W3XAB6C0DE5', name: 'Old', plan: { people: [{ _id: ids[0], capacity: [{ from: '2027-01-04', percent: 80 }] }], projects: [{ _id: p.id, assignments: [{ _id: only.id, allocationPercent: 30 }] }, { _id: gone.id, assignments: [] }] } };
      for (const action of ['create', 'delete'] as const) {
        await db.collection('auditLog').insertOne({ ...anyRecord, _id: ulidFor('aud', `baseline-${action}`, 0), changeSetId: null, entityType: 'baselines', entityId: snapshot._id, projectId: null, action, diff: [{ path: '', before: action === 'delete' ? snapshot : null, after: action === 'create' ? snapshot : null }], versionAfter: null } as never);
      }
      const clean = await dump(db);

      // ---- the state before 0029: both members on every assignment, null where not set, in the places the build before wrote them ----
      const old = generated('assignments');
      for (const field of ['from', 'to']) { old.$jsonSchema.properties[field] = { bsonType: ['string', 'null'] }; old.$jsonSchema.required.push(field); }
      await db.command({ collMod: 'assignments', validator: old, validationLevel: 'strict', validationAction: 'error' });
      await db.collection('assignments').updateMany({}, { $set: { from: null, to: null } });
      await db.collection('assignments').updateMany({ projectId: { $in: [p.id, gone.id] } }, { $set: { from: FROM, to: TO } });
      for (const doc of (await db.collection('auditLog').find({ entityType: 'assignments' }).toArray()) as Json[]) {
        for (const item of doc.diff as Json[]) if (item.path === '') for (const side of ['before', 'after']) if (item[side]) Object.assign(item[side], { from: FROM, to: null });
        if (doc.changeSetId === mixed.changeSetId) doc.diff.push({ path: '/from', before: null, after: FROM });
        if (doc.changeSetId === datesOnly) doc.diff = [{ path: '/from', before: null, after: FROM }, { path: '/to', before: null, after: TO }];
        await db.collection('auditLog').updateOne({ _id: doc._id as never }, { $set: { diff: doc.diff } });
      }
      for (const doc of (await db.collection('auditLog').find({ entityType: 'baselines' }).toArray()) as Json[]) {
        for (const side of ['before', 'after']) if (doc.diff[0][side]) Object.assign(doc.diff[0][side].plan.projects[0].assignments[0], { from: FROM, to: TO });
        await db.collection('auditLog').updateOne({ _id: doc._id as never }, { $set: { diff: doc.diff } });
      }
      for (const doc of (await db.collection('changeSets').find({ 'operations.entity': 'assignments' }).toArray()) as Json[]) {
        for (const operation of doc.operations as Json[]) if (operation.data && operation.entity === 'assignments') operation.data = doc._id === datesOnly ? { from: FROM, to: TO } : { ...operation.data, from: FROM };
        await db.collection('changeSets').updateOne({ _id: doc._id as never }, { $set: { operations: doc.operations } });
      }
      await db.collection('changeFeed').updateOne({ changeSetId: mixed.changeSetId }, { $push: { 'entities.0.changedPaths': '/from' } } as never);
      await db.collection('changeFeed').updateOne({ changeSetId: datesOnly }, { $set: { 'entities.0.changedPaths': ['/from', '/to'] } } as never);
      await db.collection('idempotencyKeys').updateOne({ 'responseBody.data.id': created.data.id }, { $set: { 'responseBody.data.from': FROM, 'responseBody.data.to': null } });
      await db.collection('settings').updateOne({ _id: 'settings' as never }, { $set: { schemaVersion: 28 } });
      await db.collection('migrations').deleteMany({ _id: { $in: [MIGRATION, ...NEXT] as never[] } });
      expect(await differing(db)).toContain('assignments');
      expect(await r.services.ready()).toBe(false);
      expect(holding(await dump(db), FROM)).toEqual(['assignments', 'auditLog', 'changeSets', 'idempotencyKeys']);

      // ---- the deploy's migrate step ----
      const logged: string[] = [];
      expect((await runMigrations(db, { log: (line) => logged.push(line) })).applied).toEqual([MIGRATION, ...NEXT]);
      const text = logged.join('\n');
      expect(text).toContain('validators re-applied (OWN-D128): assignments');
      expect(text).toMatch(/assignment dates removed: assignments \d+ \(3 with a date\), auditLog [1-9]\d*, changeSets [1-9]\d*, changeFeed 2, idempotencyKeys 1/);
      expect(text).toContain('people with more than one assignment on one project: 0');
      expect(text).not.toContain('2031');
      expect(await differing(db)).toEqual([]);
      const after = await dump(db);
      expect([...holding(after, FROM), ...holding(after, TO)]).toEqual([]);

      // everything else is as it was before the dates were put in; the change that touched only the dates keeps one name, with no value
      const expected = structuredClone(clean);
      const find = (name: string, test: (doc: Json) => boolean): Json => (expected[name] ?? []).find(test) as Json;
      find('auditLog', (doc) => doc.changeSetId === datesOnly && doc.entityType === 'assignments').diff = [{ path: '/from', before: null, after: null }];
      find('changeSets', (doc) => doc._id === datesOnly).operations[0].data = { from: null };
      find('changeFeed', (doc) => doc.changeSetId === datesOnly).entities[0].changedPaths = [];
      find('settings', () => true).schemaVersion = latestSchemaVersion();
      for (const name of Object.keys(expected)) if (name !== 'migrations') expect(after[name], name).toEqual(expected[name]);
      expect(after.idempotencyKeys?.some((doc) => doc.responseBody.data.capacity?.[0]?.from === '2027-01-04')).toBe(true); // a person's stored answer keeps its capacity row
      expect(await r.services.ready()).toBe(true);
      const checked = await verify(db);
      expect(checked.code, checked.out.join('\n')).toBe(0);

      // a second run is a no-op, and so is the script itself; a person twice on a project is reported and left alone
      expect((await runMigrations(db)).applied).toEqual([]);
      const again = async (): Promise<string[]> => {
        const lines: string[] = [];
        const session = db.client.startSession();
        try {
          await session.withTransaction(async () => { lines.length = 0; await migration0029.up({ db, session, log: (line) => lines.push(line), now: new Date(FIXTURE_NOW) }); });
        } finally {
          await session.endSession();
        }
        return lines;
      };
      expect(await again()).toEqual(['assignment dates removed: assignments 0 (0 with a date), auditLog 0, changeSets 0, changeFeed 0, idempotencyKeys 0', 'people with more than one assignment on one project: 0 (left as they are, both count)']);
      expect(await dump(db)).toEqual(after);
      await db.collection('assignments').updateOne({ _id: only.id }, { $set: { personId: ids[0] } });
      expect((await again())[1]).toBe('WARNING people with more than one assignment on one project: 1 (left as they are, both count)');
      expect((await verify(db)).code).toBe(0); // such a pair is no failure
      await db.collection('assignments').updateOne({ _id: only.id }, { $set: { personId: ids[1] } });
      expect(await dump(db)).toEqual(after);

      // ---- the old history still works ----
      const one = (id: string) => db.collection('assignments').findOne({ _id: id as never }) as Promise<Json | null>;
      const replay = await r.call('POST', url, { body: createBody, key: 'own-d128-create' });
      expect(replay.status).toBe(201);
      expect(replay.body.data).toEqual(created.data);
      await ok(r.call('POST', `/changes/${mixed.changeSetId}/undo`, { body: {} }));
      expect(await one(created.data.id)).toMatchObject({ allocationPercent: 50 });
      await ok(r.call('POST', `/changes/${mixed.changeSetId}/redo`, { body: {} }));
      expect(await one(created.data.id)).toMatchObject({ allocationPercent: 60 });
      await ok(r.call('POST', `/changes/${drop}/undo`, { body: {} }));
      expect(await one(removed.id)).toMatchObject({ allocationPercent: 20 });
      const undo = await r.call('POST', `/changes/${datesOnly}/undo`, { body: {} });
      expect(undo.status, JSON.stringify(undo.body)).toBe(409);
      expect(undo.body).toMatchObject({ code: 'undo_blocked', reason: 'nothing_to_undo' });
      const redo = await r.call('POST', `/changes/${datesOnly}/redo`, { body: {} });
      expect(redo.body).toMatchObject({ code: 'redo_blocked', reason: 'nothing_to_redo' });
      await ok(r.call('POST', `/projects/${gone.key}/restore`, { body: {} }));
      const last = await dump(db);
      expect([...holding(last, FROM), ...holding(last, TO)]).toEqual([]);
      for (const row of last.assignments ?? []) { expect(row).not.toHaveProperty('from'); expect(row).not.toHaveProperty('to'); }
      expect((await verify(db)).code).toBe(0);
    } finally {
      await r.close();
    }
  });

  it('OWN-D128-AC-02 [api] a database restored from history written before (dates still in the audit) undoes without bringing them back', async () => {
    const r = await refApp({ label: 'own128undo' });
    try {
      const p = await makeProject(r, { type: 'work', startDate: '2027-01-04' });
      const id = (await ok(r.call('POST', '/people', { body: { name: 'Avery', kind: 'team' } }))).data.id as string;
      const made = (await ok(r.call('POST', `/projects/${p.key}/assignments`, { body: { personId: id, allocationPercent: 50 } }))).data;
      const patch = await ok(r.call('PATCH', `/assignments/${made.id}`, { ifMatch: made.version, body: { allocationPercent: 40 } }));
      await r.db.collection('auditLog').updateOne({ changeSetId: patch.changeSetId, entityType: 'assignments' }, { $push: { diff: { path: '/to', before: FROM, after: TO } } } as never);
      await r.db.collection('changeSets').updateOne({ _id: patch.changeSetId as never }, { $set: { 'operations.0.data.to': TO } });
      await ok(r.call('POST', `/changes/${patch.changeSetId}/undo`, { body: {} }));
      await ok(r.call('POST', `/changes/${patch.changeSetId}/redo`, { body: {} }));
      const now = await r.db.collection('assignments').findOne({ _id: made.id as never });
      expect(now).toMatchObject({ allocationPercent: 40 });
      expect(now).not.toHaveProperty('to');
    } finally {
      await r.close();
    }
  });
});

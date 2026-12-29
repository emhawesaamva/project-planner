// OWN-D129 (2026-12-26): the alias list of a project is removed and deleted everywhere it was stored, the change history included; a person's aliases stay. Migration 0030 unsets it and
// re-applies the validator. The case makes real changes through the API, puts the old member back into every place the old build stored it, and then runs the migration.
import type { Db } from 'mongodb';
import { afterAll, describe, expect, it } from 'vitest';
import { VALIDATORS, buildValidator, ulidFor } from '@pp/schema';
import type { CollectionName } from '@pp/schema';
import { FIXTURE_NOW, loadFixture } from '../../../../fixtures/synthetic/loader.ts';
import { runVerify } from '../../cli/verify.ts';
import type { VerifyDeps } from '../../cli/verify.ts';
import * as migration0030 from '../../migrations/0030-drop-project-aliases.ts';
import { runMigrations } from '../../src/db/migrations.ts';
import { fixedClock } from '../../src/services/clock.ts';
import { createServices } from '../../src/services/create-services.ts';
import { latestSchemaVersion, migrationsAfter } from '../support/later-migrations.ts';
import { makeProject } from '../support/projects.ts';
import { refApp } from '../support/ref.ts';
import { TEST_MONGO_URI, createTestDb, dropTestDbs } from '../support/testdb.ts';

afterAll(dropTestDbs);

const MIGRATION = '0030-drop-project-aliases';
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
const TEXT = 'SENTINEL-alias';
const holding = (all: Record<string, Json[]>, text: string): string[] => Object.keys(all).filter((name) => JSON.stringify(all[name]).includes(text)).sort();

describe('migration 0030 (OWN-D129 the aliases of a project are removed with their data)', () => {
  it('OWN-D129-AC-01 OWN-D129-AC-02 [api] on a live-shaped database (schemaVersion 29) no document holds an alias of a project afterwards, nothing else changes (people keep theirs), a second run changes nothing, and undo, redo, an old key and a replayed request work without bringing one back', async () => {
    const db = await createTestDb('mig0030');
    const r = await refApp({ db });
    await loadFixture(db, { target: 'plan', uri: TEST_MONGO_URI, dbName: db.databaseName, nodeEnv: 'test' });
    try {
      // ---- real changes ----
      const createBody = { key: 'mixed-one', title: 'Mixed', lifecycle: 'active', startDate: '2027-01-04' };
      const created = await ok(r.call('POST', '/projects', { body: createBody, key: 'own-d129-create' }));
      const only = await makeProject(r, { type: 'work', lifecycle: 'active', startDate: '2027-01-04' });
      const gone = await makeProject(r, { type: 'work', lifecycle: 'active', startDate: '2027-01-04' });
      const pat = (await ok(r.call('POST', '/people', { body: { name: 'Pat', kind: 'team', aliases: ['PERSON-alias'] }, key: 'own-d129-person' }))).data;
      await ok(r.call('PATCH', `/people/${pat.id}`, { ifMatch: 1, body: { aliases: ['PERSON-alias', 'PERSON-alias-2'] } }));
      const version = async (id: string): Promise<number> => ((await db.collection('projects').findOne({ _id: id as never })) as unknown as Json).version;
      const mixed = (await ok(r.call('PATCH', '/projects/mixed-one', { ifMatch: 1, body: { title: 'Mixed renamed' } }))).changeSetId as string;
      const before = (await db.collection('projects').findOne({ _id: only.id as never })) as unknown as Json;
      const listOnly = (await ok(r.call('PATCH', `/projects/${only.key}`, { ifMatch: await version(only.id), body: { summary: 'Stands for a list' } }))).changeSetId as string;
      await db.collection('projects').updateOne({ _id: only.id as never }, { $set: { summary: before.summary } });
      await ok(r.call('DELETE', `/projects/${gone.key}`, { ifMatch: await version(gone.id) }));
      const anyRecord = (await db.collection('auditLog').findOne({ entityType: 'projects' })) as unknown as Json;
      const snapshot = { _id: 'bas_01JD5K8Q2M7R4T9W3XAB6C0DE5', name: 'Old', plan: { people: [], projects: [{ _id: only.id, key: only.key, tasks: [] }] } };
      for (const action of ['create', 'delete'] as const) {
        await db.collection('auditLog').insertOne({ ...anyRecord, _id: ulidFor('aud', `baseline-${action}`, 0), changeSetId: null, entityType: 'baselines', entityId: snapshot._id, projectId: null, action, diff: [{ path: '', before: action === 'delete' ? snapshot : null, after: action === 'create' ? snapshot : null }], versionAfter: null } as never);
      }
      const clean = await dump(db);

      // ---- the state before 0030: a list on every project, empty where not set, in the places the build before wrote it ----
      const old = generated('projects');
      old.$jsonSchema.properties.aliases = { bsonType: 'array', items: { bsonType: 'string' } };
      old.$jsonSchema.required.push('aliases');
      await db.command({ collMod: 'projects', validator: old, validationLevel: 'strict', validationAction: 'error' });
      await db.collection('projects').updateMany({}, { $set: { aliases: [] } });
      await db.collection('projects').updateMany({ _id: { $in: [created.data.id, only.id, gone.id] as never[] } }, { $set: { aliases: [TEXT] } });
      for (const doc of (await db.collection('auditLog').find({ entityType: { $in: ['projects', 'baselines'] } }).toArray()) as Json[]) {
        for (const item of doc.diff as Json[]) {
          if (item.path === '') for (const side of ['before', 'after']) if (item[side]) (doc.entityType === 'projects' ? item[side] : item[side].plan.projects[0]).aliases = [TEXT];
        }
        if (doc.changeSetId === mixed) doc.diff.unshift({ path: '/aliases', before: [], after: [TEXT] });
        if (doc.changeSetId === listOnly) doc.diff = [{ path: '/aliases', before: [], after: [TEXT] }];
        await db.collection('auditLog').updateOne({ _id: doc._id as never }, { $set: { diff: doc.diff } });
      }
      for (const doc of (await db.collection('changeSets').find({ 'operations.entity': 'projects' }).toArray()) as Json[]) {
        for (const operation of doc.operations as Json[]) if (operation.data && operation.entity === 'projects') operation.data = doc._id === listOnly ? { aliases: [TEXT] } : { ...operation.data, aliases: [TEXT] };
        await db.collection('changeSets').updateOne({ _id: doc._id as never }, { $set: { operations: doc.operations } });
      }
      await db.collection('changeFeed').updateOne({ changeSetId: mixed }, { $push: { 'entities.0.changedPaths': '/aliases' } } as never);
      await db.collection('changeFeed').updateOne({ changeSetId: listOnly }, { $set: { 'entities.0.changedPaths': ['/aliases'] } } as never);
      await db.collection('idempotencyKeys').updateOne({ 'responseBody.data.id': created.data.id }, { $set: { 'responseBody.data.aliases': [TEXT] } });
      await db.collection('settings').updateOne({ _id: 'settings' as never }, { $set: { schemaVersion: 29 } });
      await db.collection('migrations').deleteMany({ _id: { $in: [MIGRATION, ...NEXT] as never[] } });
      expect(await differing(db)).toContain('projects');
      expect(await r.services.ready()).toBe(false);
      expect(holding(await dump(db), TEXT)).toEqual(['auditLog', 'changeSets', 'idempotencyKeys', 'projects']);

      // ---- the deploy's migrate step ----
      const logged: string[] = [];
      expect((await runMigrations(db, { log: (line) => logged.push(line) })).applied).toEqual([MIGRATION, ...NEXT]);
      const text = logged.join('\n');
      expect(text).toContain('validators re-applied (OWN-D129): projects');
      expect(text).toMatch(/project aliases removed: projects \d+ \(3 with an alias\), auditLog [1-9]\d*, changeSets [1-9]\d*, changeFeed 2, idempotencyKeys 1/);
      expect(text).not.toContain(TEXT);
      expect(await differing(db)).toEqual([]);
      const after = await dump(db);
      expect(holding(after, TEXT)).toEqual([]);
      expect(holding(after, 'PERSON-alias')).toEqual(['auditLog', 'changeSets', 'idempotencyKeys', 'people']); // a person's aliases are another field

      // everything else is as it was before the lists were put in; the change that touched only the list keeps its name, with no value
      const expected = structuredClone(clean);
      const find = (name: string, test: (doc: Json) => boolean): Json => (expected[name] ?? []).find(test) as Json;
      find('auditLog', (doc) => doc.changeSetId === listOnly && doc.entityType === 'projects').diff = [{ path: '/aliases', before: null, after: null }];
      find('changeSets', (doc) => doc._id === listOnly).operations[0].data = { aliases: null };
      find('changeFeed', (doc) => doc.changeSetId === listOnly).entities[0].changedPaths = [];
      find('settings', () => true).schemaVersion = latestSchemaVersion();
      for (const name of Object.keys(expected)) if (name !== 'migrations') expect(after[name], name).toEqual(expected[name]);
      expect(await r.services.ready()).toBe(true);
      const checked = await verify(db);
      expect(checked.code, checked.out.join('\n')).toBe(0);

      // a second run is a no-op, and so is the script itself
      expect((await runMigrations(db)).applied).toEqual([]);
      const lines: string[] = [];
      const session = db.client.startSession();
      try {
        await session.withTransaction(async () => { lines.length = 0; await migration0030.up({ db, session, log: (line) => lines.push(line), now: new Date(FIXTURE_NOW) }); });
      } finally {
        await session.endSession();
      }
      expect(lines).toEqual(['project aliases removed: projects 0 (0 with an alias), auditLog 0, changeSets 0, changeFeed 0, idempotencyKeys 0']);
      expect(await dump(db)).toEqual(after);

      // ---- the old history still works ----
      const one = (id: string) => db.collection('projects').findOne({ _id: id as never }) as Promise<Json | null>;
      const replay = await r.call('POST', '/projects', { body: createBody, key: 'own-d129-create' });
      expect(replay.status).toBe(201);
      expect(replay.body.data).toEqual(created.data);
      await ok(r.call('POST', `/changes/${mixed}/undo`, { body: {} }));
      expect(await one(created.data.id)).toMatchObject({ title: 'Mixed' });
      await ok(r.call('POST', `/changes/${mixed}/redo`, { body: {} }));
      expect(await one(created.data.id)).toMatchObject({ title: 'Mixed renamed' });
      const undo = await r.call('POST', `/changes/${listOnly}/undo`, { body: {} });
      expect(undo.status, JSON.stringify(undo.body)).toBe(409);
      expect(undo.body).toMatchObject({ code: 'undo_blocked', reason: 'nothing_to_undo' });
      expect((await r.call('POST', `/changes/${listOnly}/redo`, { body: {} })).body).toMatchObject({ code: 'redo_blocked', reason: 'nothing_to_redo' });
      await ok(r.call('POST', `/projects/${gone.key}/restore`, { body: {} }));
      const last = await dump(db);
      expect(holding(last, TEXT)).toEqual([]);
      for (const row of last.projects ?? []) expect(row).not.toHaveProperty('aliases');
      expect((await verify(db)).code).toBe(0);
    } finally {
      await r.close();
    }
  });
});

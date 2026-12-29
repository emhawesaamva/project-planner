// OWN-D120 and OWN-D121 (2026-12-26): the briefings and the baselines are removed. Migration 0027 drops both collections and re-applies the `auditLog` validator; the history stays.
// The API can no longer write either, so the case puts the collections and the history of the old build into the database by hand (synthetic text), and then runs the migration.
import type { Db } from 'mongodb';
import { afterAll, describe, expect, it } from 'vitest';
import { ALL_INDEXES, COLLECTION_NAMES, VALIDATORS, buildValidator, ulidFor } from '@pp/schema';
import type { CollectionName } from '@pp/schema';
import { FIXTURE_NOW, loadFixture } from '../../../../fixtures/synthetic/loader.ts';
import { exportDatabase, parseExport, stringifyExport } from '../../cli/backup.ts';
import { runVerify } from '../../cli/verify.ts';
import type { VerifyDeps } from '../../cli/verify.ts';
import { runMigrations } from '../../src/db/migrations.ts';
import { fixedClock } from '../../src/services/clock.ts';
import { createServices } from '../../src/services/create-services.ts';
import { makeProject } from '../support/projects.ts';
import { AS_OTHER, AS_VIEWER, asPlanner, refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';
import { OLD_BASELINE_TEXT, oldBaseline, putOldBaselines } from '../support/old-baselines.ts';
import { latestSchemaVersion, migrationsAfter } from '../support/later-migrations.ts';
import { TEST_MONGO_URI, createTestDb, dropTestDbs } from '../support/testdb.ts';

afterAll(dropTestDbs);

const MIGRATION = '0027-drop-briefings-and-baselines';
const NEXT = migrationsAfter(MIGRATION); // the later scripts run after it
const DROPPED = ['briefings', 'baselines'];
const TEXT = 'SENTINEL-briefing';
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const NAMES = Object.keys(VALIDATORS) as CollectionName[];
const generated = (name: CollectionName): Json => JSON.parse(JSON.stringify(buildValidator(VALIDATORS[name] as never))) as Json;
const differing = async (db: Db): Promise<string[]> => {
  const infos = (await db.listCollections({}, { nameOnly: false }).toArray()) as { name: string; options?: { validator?: unknown } }[];
  return NAMES.filter((name) => JSON.stringify(infos.find((info) => info.name === name)?.options?.validator ?? null) !== JSON.stringify(generated(name))).sort();
};
const collections = async (db: Db): Promise<string[]> => (await db.listCollections({}, { nameOnly: true }).toArray()).map((info) => info.name).sort();
async function dump(db: Db): Promise<Record<string, Json[]>> {
  const out: Record<string, Json[]> = {};
  for (const name of await collections(db)) out[name] = (await db.collection(name).find({}).sort({ _id: 1 }).toArray()) as Json[];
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

const AT = new Date('2026-12-04T10:00:00.000Z');
const ACTOR = { userId: 'usr_owner', tokenId: null, name: 'Owner' };
const STAMP = { version: 1, createdAt: AT, createdBy: 'usr_owner', updatedAt: AT, updatedBy: 'usr_owner' };
const briefing = (slug: string, sortOrder: number, extra: Json = {}): Json => ({
  _id: ulidFor('aud', slug, 0).replace('aud_', 'brf_'), ...STAMP, title: `${TEXT} ${slug}`, audience: null, slug, sortOrder, visibility: 'normal', blocks: [{ type: 'text', md: `${TEXT} text` }], asOf: null, baselineId: null, ...extra,
});

/** One change set of the old build on briefings, with its audit and feed records. */
async function writeSet(db: Db, key: string, action: 'create' | 'update' | 'delete', doc: Json, version: number): Promise<string> {
  const id = ulidFor('chs', key, 0);
  const counter = (await db.collection('counters').findOneAndUpdate({ _id: 'changeSeq' as never }, { $inc: { value: 1 } }, { returnDocument: 'after' })) as unknown as { value: number };
  const json = JSON.parse(JSON.stringify(doc)) as Json;
  const { _id, version: _v, createdAt: _c, createdBy: _cb, updatedAt: _u, updatedBy: _ub, ...data } = json;
  void [_id, _v, _c, _cb, _u, _ub];
  const operation = action === 'create' ? { op: 'create', entity: 'briefings', data } : action === 'update' ? { op: 'update', entity: 'briefings', id: doc._id, expectedVersion: version - 1, data: { title: `${TEXT} renamed` } } : { op: 'delete', entity: 'briefings', id: doc._id, expectedVersion: version };
  const diff = action === 'create' ? [{ path: '', before: null, after: json }] : action === 'update' ? [{ path: '/title', before: json.title, after: `${TEXT} renamed` }] : [{ path: '', before: json, after: null }];
  const entity = { entityType: 'briefings', entityId: doc._id, projectId: null, action, versionBefore: action === 'create' ? null : version - (action === 'update' ? 1 : 0), versionAfter: action === 'delete' ? null : version };
  const shared = { actor: ACTOR, channel: 'ui', reason: `Synthetic ${key}`, proposalId: null, undoes: null, redoes: null };
  await db.collection('changeSets').insertOne({ _id: id as never, seq: counter.value, at: AT, requestId: `req_${id.slice(4)}`, operations: [operation], idMap: {}, entities: [entity], undoneBy: null, redoneBy: null, summary: `1 ${action}`, ...shared });
  await db.collection('auditLog').insertOne({ _id: ulidFor('aud', key, 0) as never, at: AT, actor: ACTOR, channel: 'ui', requestId: `req_${id.slice(4)}`, tool: null, changeSetId: id, entityType: 'briefings', entityId: doc._id, projectId: null, action, diff, detail: null, reason: shared.reason, proposalId: null, cascade: false, versionAfter: entity.versionAfter });
  await db.collection('changeFeed').insertOne({ _id: counter.value as never, at: AT, changeSetId: id, projectIds: [], entities: [{ entityType: 'briefings', entityId: doc._id, projectId: null, projectKey: null, action, version: entity.versionAfter, label: String(doc.title), changedPaths: action === 'update' ? ['/title'] : [], externalRefs: [] }], ...shared });
  return id;
}

/** The database as the build before 0027 left it (schema version 26): the collections with their indexes, three briefings, two baselines, and their history. */
async function age(r: Ref) {
  const { db } = r;
  const p = await makeProject(r, { type: 'work', startDate: '2027-01-04', lifecycle: 'active' });
  await ok(r.call('POST', `/projects/${p.key}/tasks`, { body: { name: 'One', effortDays: 2 } }));
  const task = (await ok(r.call('GET', `/projects/${p.key}/tasks`))).data[0] as Json;
  const mixed = (await ok(r.call('PATCH', `/tasks/${task.id}`, { ifMatch: task.version, body: { name: 'Two' } }))).changeSetId as string;

  const audit = generated('auditLog');
  const types = audit.$jsonSchema.properties.entityType;
  types.enum = types.enum.filter((name: string) => name !== 'briefings' && name !== 'baselines');
  types.enum.splice(types.enum.indexOf('savedViews'), 0, 'baselines', 'briefings'); // where the old build had them
  await db.command({ collMod: 'auditLog', validator: audit, validationLevel: 'strict', validationAction: 'error' });
  await db.createCollection('briefings', { validator: { $jsonSchema: { bsonType: 'object', required: ['_id', 'slug', 'title', 'blocks'] } }, validationLevel: 'strict', validationAction: 'error' });
  await db.collection('briefings').createIndex({ slug: 1 }, { name: 'briefings_slug_unique', unique: true });
  await db.collection('briefings').createIndex({ sortOrder: 1 }, { name: 'briefings_sortOrder' });
  const kept = briefing('kept-view', 1);
  const secret = briefing('secret-view', 2, { visibility: 'restricted' });
  const gone = briefing('gone-view', 3);
  await db.collection('briefings').insertMany([kept, secret, gone] as never[]);
  const sets = {
    create: await writeSet(db, 'create-kept', 'create', kept, 1), secret: await writeSet(db, 'create-secret', 'create', secret, 1),
    update: await writeSet(db, 'update-kept', 'update', kept, 2), drop: await writeSet(db, 'delete-gone', 'delete', gone, 1),
  };
  await db.collection('briefings').deleteOne({ _id: gone._id as never });
  await db.collection('briefings').updateOne({ _id: kept._id as never }, { $set: { title: `${TEXT} renamed`, version: 2 } });
  // a mixed change set: a task and a briefing
  await db.collection('changeSets').updateOne({ _id: mixed as never }, { $push: {
    operations: { op: 'update', entity: 'briefings', id: kept._id, expectedVersion: 2, data: { audience: TEXT } },
    entities: { entityType: 'briefings', entityId: kept._id, projectId: null, action: 'update', versionBefore: 2, versionAfter: 3 },
  } } as never);
  const own = (await db.collection('auditLog').findOne({ changeSetId: mixed })) as unknown as Json;
  await db.collection('auditLog').insertOne({ ...own, _id: ulidFor('aud', 'mixed', 0), entityType: 'briefings', entityId: kept._id, projectId: null, diff: [{ path: '/audience', before: null, after: TEXT }], versionAfter: 3 } as never);

  // two baselines, and the audit records of one that was taken and deleted: no change set, the whole snapshot in the record
  await putOldBaselines(db, { basis: false });
  const lost = JSON.parse(JSON.stringify(oldBaseline(7))) as Json;
  for (const action of ['create', 'delete'] as const) {
    await db.collection('auditLog').insertOne({ ...own, _id: ulidFor('aud', `baseline-${action}`, 0), changeSetId: null, entityType: 'baselines', entityId: lost._id, projectId: null, action, diff: [{ path: '', before: action === 'delete' ? lost : null, after: action === 'create' ? lost : null }], versionAfter: action === 'create' ? 1 : null } as never);
  }

  await db.collection('settings').updateOne({ _id: 'settings' as never }, { $set: { schemaVersion: 26 } });
  await db.collection('migrations').deleteMany({ _id: { $in: [MIGRATION, ...NEXT] as never[] } });
  return { task: task.id as string, mixed, sets, kept: kept._id as string };
}

/** The old history reads, and undo and redo leave the briefing out. */
async function historyWorks(r: Ref, h: Awaited<ReturnType<typeof age>>): Promise<void> {
  const briefingSets = Object.values(h.sets);
  const feed: Json[] = [];
  for (let after = 'start', more = true; more;) {
    const page = await ok(r.call('GET', '/changes/feed', { query: { after, detail: 'diff', includeOwn: 'true', limit: '200' } }));
    feed.push(...page.data);
    after = page.page.nextCursor as string;
    more = page.page.hasMore as boolean;
  }
  for (const id of briefingSets) expect(feed.find((item) => item.changeSetId === id)?.entities[0].diff.length, id).toBeGreaterThan(0);
  expect((await r.call('GET', '/changes/feed', { query: { after: 'start', entityType: 'briefings' } })).status).toBe(422); // no longer an entity

  const listed = (await ok(r.call('GET', '/changes', { query: { limit: '200' } }))).data.map((row: Json) => row.id) as string[];
  expect(listed).toEqual(expect.arrayContaining([...briefingSets, h.mixed]));
  const undoable = (await ok(r.call('GET', '/changes', { query: { limit: '200', undoable: 'true' } }))).data.map((row: Json) => row.id) as string[];
  expect(undoable).toContain(h.mixed);
  const rest = (await ok(r.call('GET', '/changes', { query: { limit: '200', undoable: 'false' } }))).data.map((row: Json) => row.id) as string[];
  for (const id of briefingSets) { expect(undoable).not.toContain(id); expect(rest).toContain(id); }
  for (const id of [...briefingSets, h.mixed]) {
    const one = (await ok(r.call('GET', `/changes/${id}`, { query: { expand: 'operations,audit' } }))).data;
    expect(one.operations.some((operation: Json) => operation.entity === 'briefings')).toBe(true);
    expect(one.audit.some((record: Json) => record.entityType === 'briefings')).toBe(true);
  }
  // the owner reads the audit records; nobody else does (a briefing could be restricted, and a snapshot holds restricted projects)
  const baselines = (await ok(r.call('GET', '/audit', { query: { entityType: 'baselines', limit: '200' } }))).data as Json[];
  expect(baselines.map((record) => record.action).sort()).toEqual(['create', 'delete']);
  expect(JSON.stringify(baselines)).toContain(OLD_BASELINE_TEXT);
  for (const headers of [AS_VIEWER, asPlanner(), AS_OTHER]) expect(JSON.stringify((await r.call('GET', '/audit', { query: { entityType: 'baselines', limit: '200' }, headers })).body)).not.toContain(OLD_BASELINE_TEXT);
  expect((await ok(r.call('GET', '/audit', { query: { entityType: 'briefings', limit: '200' } }))).data).toHaveLength(5);
  for (const headers of [AS_VIEWER, asPlanner(), AS_OTHER]) expect(JSON.stringify((await r.call('GET', '/audit', { query: { entityType: 'briefings', limit: '200' }, headers })).body)).not.toContain(TEXT);

  const refused = async (id: string, verb: 'undo' | 'redo', reason: string): Promise<void> => {
    const answer = await r.call('POST', `/changes/${id}/${verb}`, { body: {} });
    expect(answer.status, JSON.stringify(answer.body)).toBe(409);
    expect(answer.body).toMatchObject({ code: `${verb}_blocked`, reason });
  };
  for (const id of briefingSets) { await refused(id, 'undo', 'nothing_to_undo'); await refused(id, 'redo', 'nothing_to_redo'); }
  const name = async (): Promise<unknown> => ((await r.db.collection('tasks').findOne({ _id: h.task as never })) as unknown as Json).name;
  await ok(r.call('POST', `/changes/${h.mixed}/undo`, { body: {} }));
  expect(await name()).toBe('One');
  await ok(r.call('POST', `/changes/${h.mixed}/redo`, { body: {} }));
  expect(await name()).toBe('Two');
  for (const name of DROPPED) expect(await collections(r.db)).not.toContain(name);
}

describe('migration 0027 (OWN-D120 the briefings, OWN-D121 the baselines are removed)', () => {
  it('OWN-D120-AC-01 OWN-D120-AC-02 OWN-D121-AC-01 [api] on a live-shaped database (schemaVersion 26) both collections are dropped, every other document stays as it was, the history of briefings and baselines reads, undo and redo leave them out, pp verify passes and a second run changes nothing', async () => {
    const db = await createTestDb('mig0027');
    const r = await refApp({ db });
    await loadFixture(db, { target: 'plan', uri: TEST_MONGO_URI, dbName: db.databaseName, nodeEnv: 'test' });
    try {
      const h = await age(r);
      expect(await differing(db)).toEqual(['auditLog']);
      expect(await r.services.ready()).toBe(false);
      const before = await dump(db);
      expect(before.briefings).toHaveLength(2);
      expect(before.baselines).toHaveLength(2);

      const logged: string[] = [];
      expect((await runMigrations(db, { log: (line) => logged.push(line) })).applied).toEqual([MIGRATION, ...NEXT]);
      expect(logged.join('\n')).toContain('validators re-applied (OWN-D120, OWN-D121): auditLog');
      expect(logged.join('\n')).toContain('collection dropped: briefings (2 documents)');
      expect(logged.join('\n')).toContain('collection dropped: baselines (2 documents)');
      expect(logged.join('\n')).not.toContain('SENTINEL');
      expect(await differing(db)).toEqual([]);
      expect((await collections(db)).filter((name) => !(COLLECTION_NAMES as readonly string[]).includes(name))).toEqual([]);
      const after = await dump(db);
      for (const name of Object.keys(before)) if (![...DROPPED, 'migrations', 'settings'].includes(name)) expect(after[name], name).toEqual(before[name]);
      expect(after.settings).toEqual([{ ...before.settings?.[0], schemaVersion: latestSchemaVersion() }]);
      expect(await r.services.ready()).toBe(true);
      const checked = await verify(db);
      expect(checked.code, checked.out.join('\n')).toBe(0);

      // a second run is a no-op, and so is the script itself when only its record is lost
      expect((await runMigrations(db)).applied).toEqual([]);
      await db.collection('migrations').deleteMany({ _id: { $in: [MIGRATION, ...NEXT] as never[] } });
      const again: string[] = [];
      expect((await runMigrations(db, { log: (line) => again.push(line) })).applied).toEqual([MIGRATION, ...NEXT]);
      expect(again.join('\n')).not.toContain('collection dropped');
      const repeated = await dump(db);
      for (const name of Object.keys(after)) if (name !== 'migrations') expect(repeated[name], name).toEqual(after[name]);

      await historyWorks(r, h);
      expect((await verify(db)).code).toBe(0);
    } finally {
      await r.close();
    }
  });

  it('OWN-D120-AC-03 OWN-D121-AC-02 [api] a backup taken before 0027 restores into an empty database and is brought up by the migration; one taken after it restores with its history under the new validators', async () => {
    const source = await refApp({ label: 'mig0027src' });
    const target = await createTestDb('mig0027dst');
    const later = await createTestDb('mig0027new');
    try {
      const h = await age(source);
      // mongorestore: the collections with their options and indexes, then the documents
      const restore = async (from: Db, to: Db): Promise<void> => {
        const infos = (await from.listCollections({}, { nameOnly: false }).toArray()) as { name: string; options: Json }[];
        for (const { name, options } of infos) {
          await to.createCollection(name, options);
          for (const { v, key, ...index } of (await from.collection(name).indexes()) as Json[]) { void v; if (index.name !== '_id_') await to.collection(name).createIndex(key, index); }
          const docs = await from.collection(name).find({}).toArray();
          if (docs.length > 0) await to.collection(name).insertMany(docs);
        }
      };
      await restore(source.db, target);
      const exported = parseExport(stringifyExport(await exportDatabase(target)));
      expect(exported.schemaVersion).toBe(26);
      for (const name of DROPPED) expect(exported.collections[name], name).toHaveLength(2); // the old export still holds them
      expect((await runMigrations(target)).applied).toEqual([MIGRATION, ...NEXT]);
      expect((await verify(target)).code).toBe(0);
      const restored = await refApp({ db: target });
      try { await historyWorks(restored, h); } finally { await restored.close(); }

      await restore(target, later); // the kept history passes the strict validator of the new build
      expect(await later.collection('auditLog').countDocuments({ entityType: 'briefings' })).toBe(5);
      expect(await later.collection('auditLog').countDocuments({ entityType: 'baselines' })).toBe(2);
      expect((await verify(later)).code).toBe(0);
      const again = (await exportDatabase(later)).collections;
      for (const name of DROPPED) expect(again).not.toHaveProperty(name);
    } finally {
      await source.close();
    }
  });
});

describe('OWN-D120, OWN-D121 the briefings and the baselines are gone from the API', () => {
  it('OWN-D120-AC-04 OWN-D121-AC-03 [api] every briefing and baseline route is 404, changes.apply and changes.preview refuse the entities with 422 and write nothing, and a fresh database has no such collection or index', async () => {
    const r = await refApp({ label: 'own120api' });
    try {
      for (const [method, url] of [['GET', '/briefings'], ['GET', '/briefings/finance'], ['POST', '/briefings'], ['PATCH', '/briefings/finance'], ['DELETE', '/briefings/finance'], ['GET', '/baselines'], ['POST', '/baselines'], ['GET', `/baselines/${oldBaseline()._id}`], ['DELETE', `/baselines/${oldBaseline()._id}`]] as const) {
        expect((await r.call(method, url, method === 'POST' || method === 'PATCH' ? { body: { title: 'x' } } : {})).status, `${method} ${url}`).toBe(404);
      }
      const before = await r.db.collection('changeSets').countDocuments({});
      for (const entity of DROPPED) {
        const operations = [{ op: 'create', entity, data: { title: 'View', slug: 'a-view' } }];
        for (const url of ['/changes', '/changes/preview']) expect((await r.call('POST', url, { body: { operations, reason: 'OWN-D120 test.' } })).status, `${url} ${entity}`).toBe(422);
      }
      expect(await r.db.collection('changeSets').countDocuments({})).toBe(before);
      for (const name of DROPPED) {
        expect(await collections(r.db)).not.toContain(name); // 0023 makes `baselines` on a fresh database and 0027 drops it again
        expect(ALL_INDEXES.some((index) => (index.collection as string) === name)).toBe(false);
        expect(Object.keys(VALIDATORS)).not.toContain(name);
      }
    } finally {
      await r.close();
    }
  });
});

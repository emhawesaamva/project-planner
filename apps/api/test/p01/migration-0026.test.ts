// OWN-D109 (2026-12-26): the task field `basis` is removed and its text is deleted everywhere it was stored, the change history included. Migration 0026 unsets it and re-applies
// the validators of `tasks` and `baselines`; the baselines are gone since OWN-D121, so 0027 drops the old collection the case holds. The case makes real changes through the API, puts the old member and a sentinel text back into every place the old build stored it,
// and then runs the migration.
import type { Db } from 'mongodb';
import { afterAll, describe, expect, it } from 'vitest';
import { VALIDATORS, buildValidator, ulidFor } from '@pp/schema';
import type { CollectionName } from '@pp/schema';
import { FIXTURE_NOW, loadFixture } from '../../../../fixtures/synthetic/loader.ts';
import { runVerify } from '../../cli/verify.ts';
import type { VerifyDeps } from '../../cli/verify.ts';
import * as migration0026 from '../../migrations/0026-drop-task-basis.ts';
import { runMigrations } from '../../src/db/migrations.ts';
import { fixedClock } from '../../src/services/clock.ts';
import { createServices } from '../../src/services/create-services.ts';
import { startHarness } from '../p12/harness.ts';
import { makeProject } from '../support/projects.ts';
import { refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';
import { OLD_BASELINE_TEXT, hasCollection, oldBaseline, putOldBaselines } from '../support/old-baselines.ts';
import { migrationsAfter } from '../support/later-migrations.ts';
import { TEST_MONGO_URI, createTestDb, dropTestDbs } from '../support/testdb.ts';

afterAll(dropTestDbs);

const MIGRATION = '0026-drop-task-basis';
const NEXT = migrationsAfter(MIGRATION); // the later scripts run after it
const TEXT = 'SENTINEL-basis';
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const NAMES = Object.keys(VALIDATORS) as CollectionName[];
const generated = (name: CollectionName): Json => JSON.parse(JSON.stringify(buildValidator(VALIDATORS[name] as never))) as Json;
const storedValidator = async (db: Db, name: string): Promise<string> => {
  const [info] = (await db.listCollections({ name }, { nameOnly: false }).toArray()) as { options?: { validator?: unknown } }[];
  return JSON.stringify(info?.options?.validator ?? null);
};
const differing = async (db: Db): Promise<string[]> => {
  const out: string[] = [];
  for (const name of NAMES) if ((await storedValidator(db, name)) !== JSON.stringify(generated(name))) out.push(name);
  return out.sort();
};
const setValidator = (db: Db, name: string, validator: Json) => db.command({ collMod: name, validator, validationLevel: 'strict', validationAction: 'error' });
/** Every document of every collection of the database (not only the known ones), by collection. */
async function dump(db: Db): Promise<Record<string, Json[]>> {
  const out: Record<string, Json[]> = {};
  for (const { name } of await db.listCollections({}, { nameOnly: true }).toArray()) out[name] = (await db.collection(name).find({}).sort({ _id: 1 }).toArray()) as Json[];
  return out;
}
const holding = (all: Record<string, Json[]>, text: string): string[] => Object.keys(all).filter((name) => JSON.stringify(all[name]).includes(text)).sort();
async function verify(db: Db): Promise<{ code: number; out: string[] }> {
  const out: string[] = [];
  const deps: VerifyDeps = {
    open: async () => ({ db, close: async () => undefined }), services: (handle) => createServices({ db: handle, clock: fixedClock(new Date(FIXTURE_NOW)), config: { nodeEnv: 'test' } }),
    out: (line) => out.push(line), err: (line) => out.push(line),
  };
  return { code: await runVerify([], {}, deps), out };
}

/** The validator of `tasks` as it was before 0026: a required `basis` (text or null). */
function withBasis(): Json {
  const validator = generated('tasks');
  const task = validator.$jsonSchema;
  expect(task.properties).not.toHaveProperty('basis');
  task.properties.basis = { bsonType: ['string', 'null'] };
  task.required = [...task.required, 'basis'];
  return validator;
}

const ok = async (answer: Promise<{ status: number; body: Json }>): Promise<Json> => {
  const got = await answer;
  expect(got.status, JSON.stringify(got.body)).toBeLessThan(300);
  return got.body;
};

/** Real changes of each kind; returns their change sets. */
async function history(r: Ref) {
  const p = await makeProject(r, { type: 'work', startDate: '2027-01-04', lifecycle: 'active' });
  const gone = await makeProject(r, { type: 'work', startDate: '2027-01-04', lifecycle: 'active' });
  const createBody = { name: 'Mixed', effortDays: 2 };
  const created = await ok(r.call('POST', `/projects/${p.key}/tasks`, { body: createBody, key: 'own-d109-create' }));
  const mixed = created.data.id as string;
  const only = (await ok(r.call('POST', `/projects/${p.key}/tasks`, { body: { name: 'Only', effortDays: 1 } }))).data.id as string;
  const removed = (await ok(r.call('POST', `/projects/${p.key}/tasks`, { body: { name: 'Removed', effortDays: 3 } }))).data;
  await ok(r.call('POST', `/projects/${gone.key}/tasks`, { body: { name: 'In a deleted project', effortDays: 1 } }));
  const rename = await ok(r.call('PATCH', `/tasks/${mixed}`, { ifMatch: 1, body: { name: 'Mixed renamed' }, key: 'own-d109-rename' }));
  const touch = await ok(r.call('PATCH', `/tasks/${only}`, { ifMatch: 1, body: { name: 'Only touched' } }));
  const drop = await ok(r.call('DELETE', `/tasks/${removed.id}`, { ifMatch: removed.version }));
  await ok(r.call('DELETE', `/projects/${gone.key}`, { ifMatch: (await ok(r.call('GET', `/projects/${gone.key}`))).data.version }));
  // a deleted baseline lives on in two history records, each with the whole snapshot
  const lost = oldBaseline(5);
  const own = (await r.db.collection('auditLog').findOne({ entityType: 'tasks' })) as unknown as Json;
  const plain = JSON.parse(JSON.stringify(lost).replaceAll(`,"basis":"${OLD_BASELINE_TEXT}"`, '')) as Json;
  for (const action of ['create', 'delete'] as const) {
    await r.db.collection('auditLog').insertOne({ ...own, _id: ulidFor('aud', `baseline-${action}`, 0), changeSetId: null, entityType: 'baselines', entityId: lost._id, projectId: null, action, diff: [{ path: '', before: action === 'delete' ? plain : null, after: action === 'create' ? plain : null }], versionAfter: null } as never);
  }
  return { p, gone, createBody, created, mixed, only, removed: removed.id as string, rename: rename.changeSetId as string, touch: touch.changeSetId as string, drop: drop.changeSetId as string, lost: lost._id };
}

/** Puts `basis` back where the build before OWN-D109 stored it. */
async function agePlan(db: Db, h: Awaited<ReturnType<typeof history>>): Promise<void> {
  const image = (value: Json | null): void => { if (value) value.basis = `${TEXT} image`; };
  const snapshot = (doc: Json | null): void => { for (const project of doc?.plan?.projects ?? []) for (const task of project.tasks) task.basis = `${TEXT} snapshot`; };
  await db.collection('tasks').updateMany({}, { $set: { basis: `${TEXT} task` } });
  await db.collection('tasks').updateOne({ _id: h.only as never }, { $set: { basis: null } });
  await putOldBaselines(db);
  for (const doc of (await db.collection('auditLog').find({ entityType: { $in: ['tasks', 'baselines'] } }).toArray()) as Json[]) {
    for (const item of doc.diff as Json[]) if (item.path === '') for (const side of [item.before, item.after]) (doc.entityType === 'tasks' ? image : snapshot)(side);
    if (doc.changeSetId === h.rename) doc.diff.unshift({ path: '/basis', before: `${TEXT} old`, after: `${TEXT} new` });
    if (doc.changeSetId === h.touch) doc.diff = [{ path: '/basis', before: null, after: `${TEXT} new` }];
    await db.collection('auditLog').replaceOne({ _id: doc._id as never }, doc);
  }
  for (const doc of (await db.collection('changeSets').find({ 'operations.entity': 'tasks' }).toArray()) as Json[]) {
    for (const operation of doc.operations as Json[]) if (operation.data) operation.data = doc._id === h.touch ? { basis: `${TEXT} operation` } : { ...operation.data, basis: `${TEXT} operation` };
    await db.collection('changeSets').replaceOne({ _id: doc._id as never }, doc);
  }
  for (const id of [h.rename, h.touch]) await db.collection('changeFeed').updateOne({ changeSetId: id }, { $push: { 'entities.0.changedPaths': '/basis' } } as never);
  const answers = (await db.collection('idempotencyKeys').find({}).toArray()) as Json[];
  expect(answers).toHaveLength(2);
  for (const doc of answers) {
    doc.responseBody.data.basis = `${TEXT} answer`;
    doc.responseBody.meta = { ...doc.responseBody.meta, aged: [{ path: '/basis', before: null, after: `${TEXT} answer` }] };
    await db.collection('idempotencyKeys').replaceOne({ _id: doc._id as never }, doc);
  }
}

describe('migration 0026 (OWN-D109 the task field basis is removed with its data)', () => {
  it('OWN-D109-AC-01 OWN-D109-AC-02 [api] on a live-shaped database (schemaVersion 25) no document of any collection holds the text of basis afterwards, nothing else changes, a second run changes nothing, and undo, redo and a replayed request work without bringing it back', async () => {
    const db = await createTestDb('mig0026');
    const r = await refApp({ db });
    await loadFixture(db, { target: 'plan', uri: TEST_MONGO_URI, dbName: db.databaseName, nodeEnv: 'test' });
    try {
      // ---- the state before 0026 ----
      const h = await history(r);
      const clean = await dump(db);
      await setValidator(db, 'tasks', withBasis());
      await agePlan(db, h);
      await db.collection('settings').updateOne({ _id: 'settings' as never }, { $set: { schemaVersion: 25 } });
      await db.collection('migrations').deleteMany({ _id: { $in: [MIGRATION, ...NEXT] as never[] } });
      expect(await differing(db)).toEqual(['tasks']);
      expect(await r.services.ready()).toBe(false);
      const aged = await dump(db);
      expect(holding(aged, OLD_BASELINE_TEXT)).toEqual(['auditLog', 'baselines']);
      expect(holding(aged, TEXT)).toEqual(['auditLog', 'changeSets', 'idempotencyKeys', 'tasks']);
      expect(holding(aged, '/basis')).toEqual(['auditLog', 'changeFeed', 'idempotencyKeys']);
      const lostAudit = (aged.auditLog ?? []).filter((doc) => doc.entityId === h.lost);
      expect(lostAudit.map((doc) => doc.action).sort()).toEqual(['create', 'delete']); // a deleted baseline lives on in two history records
      for (const doc of lostAudit) expect(JSON.stringify(doc)).toContain(TEXT);

      // ---- the deploy's migrate step ----
      const logged: string[] = [];
      expect((await runMigrations(db, { log: (line) => logged.push(line) })).applied).toEqual([MIGRATION, ...NEXT]);
      expect(logged.join('\n')).toContain('validators re-applied (OWN-D109): tasks, baselines');
      expect(logged.join('\n')).toMatch(/basis removed: tasks [1-9]\d*, baselines [1-9]\d*, auditLog [1-9]\d*, changeSets [1-9]\d*, changeFeed 2, idempotencyKeys 2/);
      expect(logged.join('\n')).not.toContain(TEXT);
      expect(await differing(db)).toEqual([]);
      const after = await dump(db);
      expect(holding(after, TEXT)).toEqual([]);
      expect(await hasCollection(db, 'baselines')).toBe(false); // OWN-D121: 0027

      // everything else is as it was before `basis` was put in: the same documents, versions and stamps. The change that touched only `basis` keeps the name, with no value
      const expected = structuredClone(clean);
      const find = (name: string, test: (doc: Json) => boolean): Json => (expected[name] ?? []).find(test) as Json;
      find('auditLog', (doc) => doc.changeSetId === h.touch && doc.entityType === 'tasks').diff = [{ path: '/basis', before: null, after: null }];
      find('changeSets', (doc) => doc._id === h.touch).operations[0].data = { basis: null };
      for (const doc of expected.idempotencyKeys ?? []) doc.responseBody.meta = { ...doc.responseBody.meta, aged: [] };
      for (const name of Object.keys(expected)) if (name !== 'migrations') expect(after[name], name).toEqual(expected[name]);
      expect(await r.services.ready()).toBe(true);
      const checked = await verify(db);
      expect(checked.code, checked.out.join('\n')).toBe(0);

      // a second run is a no-op, and so is the script itself, with or without its record
      expect((await runMigrations(db)).applied).toEqual([]);
      const lines: string[] = [];
      const session = db.client.startSession();
      try {
        await session.withTransaction(async () => { lines.length = 0; await migration0026.up({ db, session, log: (line) => lines.push(line), now: new Date(FIXTURE_NOW) }); });
      } finally {
        await session.endSession();
      }
      expect(lines).toEqual(['basis removed: tasks 0, baselines 0, auditLog 0, changeSets 0, changeFeed 0, idempotencyKeys 0']);
      expect(await dump(db)).toEqual(after);

      // ---- the old history still works ----
      const task = (id: string) => db.collection('tasks').findOne({ _id: id as never }) as Promise<Json | null>;
      const replay = await r.call('POST', `/projects/${h.p.key}/tasks`, { body: h.createBody, key: 'own-d109-create' });
      expect(replay.status).toBe(201);
      expect(replay.body.data).toEqual(h.created.data);
      expect(await db.collection('tasks').countDocuments({ projectId: h.p.id, name: /^Mixed/ })).toBe(1);

      await ok(r.call('POST', `/changes/${h.rename}/undo`, { body: {} }));
      expect(await task(h.mixed)).toMatchObject({ name: 'Mixed' });
      await ok(r.call('POST', `/changes/${h.rename}/redo`, { body: {} }));
      expect(await task(h.mixed)).toMatchObject({ name: 'Mixed renamed' });
      await ok(r.call('POST', `/changes/${h.drop}/undo`, { body: {} }));
      expect(await task(h.removed)).toMatchObject({ name: 'Removed', effortDays: 3 });
      const refused = await r.call('POST', `/changes/${h.touch}/undo`, { body: {} });
      expect(refused.status, JSON.stringify(refused.body)).toBe(409);
      expect(refused.body).toMatchObject({ code: 'undo_blocked', reason: 'nothing_to_undo' });
      const again = await r.call('POST', `/changes/${h.touch}/redo`, { body: {} });
      expect(again.status, JSON.stringify(again.body)).toBe(409);
      expect(again.body).toMatchObject({ code: 'redo_blocked', reason: 'nothing_to_redo' });
      await ok(r.call('POST', `/projects/${h.gone.key}/restore`, { body: {} }));
      const last = await dump(db);
      expect(holding(last, TEXT)).toEqual([]);
      for (const row of last.tasks ?? []) expect(row).not.toHaveProperty('basis');
      expect(holding(last, '"basis"')).toEqual(['changeSets']); // the one operation that keeps the name, without a value
      expect((await verify(db)).code).toBe(0);
    } finally {
      await r.close();
    }
  });

  it('OWN-D109-AC-02 [api] a database restored from history written before (basis still in the audit) undoes without bringing it back', async () => {
    const r = await refApp({ label: 'own109undo' });
    try {
      const p = await makeProject(r, { type: 'work', startDate: '2027-01-04' });
      const made = (await ok(r.call('POST', `/projects/${p.key}/tasks`, { body: { name: 'One', effortDays: 1 } }))).data;
      const patch = await ok(r.call('PATCH', `/tasks/${made.id}`, { ifMatch: made.version, body: { name: 'Two' } }));
      await r.db.collection('auditLog').updateOne({ changeSetId: patch.changeSetId, entityType: 'tasks' }, { $push: { diff: { path: '/basis', before: 'OLD', after: 'NEW' } } } as never);
      await r.db.collection('changeSets').updateOne({ _id: patch.changeSetId as never }, { $set: { 'operations.0.data.basis': 'NEW' } });
      await ok(r.call('POST', `/changes/${patch.changeSetId}/undo`, { body: {} }));
      await ok(r.call('POST', `/changes/${patch.changeSetId}/redo`, { body: {} }));
      const now = await r.db.collection('tasks').findOne({ _id: made.id as never });
      expect(now).toMatchObject({ name: 'Two' });
      expect(now).not.toHaveProperty('basis');
    } finally {
      await r.close();
    }
  });
});

describe('OWN-D109 requests that still send basis', () => {
  it('OWN-D109-AC-03 [api] tasks.create, tasks.update, changes.apply and changes.preview answer 422 unrecognized_keys naming basis and write nothing; no task read returns it', async () => {
    const r = await refApp({ label: 'own109api' });
    try {
      const p = await makeProject(r, { type: 'work', startDate: '2027-01-04' });
      const made = (await ok(r.call('POST', `/projects/${p.key}/tasks`, { body: { name: 'One', effortDays: 1 } }))).data;
      expect(made).not.toHaveProperty('basis');
      const before = await r.db.collection('changeSets').countDocuments({});
      const create = { op: 'create', entity: 'tasks', data: { projectId: p.id, name: 'Two', basis: 'x' } };
      const update = { op: 'update', entity: 'tasks', id: made.id, expectedVersion: made.version, data: { basis: null } };
      const answers = [
        await r.call('POST', `/projects/${p.key}/tasks`, { body: { name: 'Two', basis: 'x' } }),
        await r.call('PATCH', `/tasks/${made.id}`, { ifMatch: made.version, body: { basis: null } }),
        await r.call('POST', '/changes', { body: { operations: [create], reason: 'OWN-D109 test.' } }),
        await r.call('POST', '/changes', { body: { operations: [update], reason: 'OWN-D109 test.' } }),
      ];
      for (const answer of answers) {
        expect(answer.status, JSON.stringify(answer.body)).toBe(422);
        expect(answer.body.errors).toEqual([expect.objectContaining({ code: 'unrecognized_keys', path: expect.stringMatching(/\/basis$/) })]);
      }
      const preview = await r.call('POST', '/changes/preview', { body: { operations: [create], reason: 'OWN-D109 test.' } });
      expect(JSON.stringify(preview.body)).toMatch(/unrecognized_keys/);
      expect(await r.db.collection('changeSets').countDocuments({})).toBe(before);
      for (const url of [`/tasks/${made.id}`, `/projects/${p.key}/tasks`, `/plan/projects/${p.key}`]) {
        const read = await r.call('GET', url);
        expect(read.status, url).toBe(200);
        expect(JSON.stringify(read.body), url).not.toContain('"basis"');
      }
    } finally {
      await r.close();
    }
  });

  it('OWN-D109-AC-04 [mcp] create_task, update_task and apply_changes refuse basis with unrecognized_keys; the tools and the guide do not name it', async () => {
    const h = await startHarness('own109mcp');
    try {
      const client = await h.connect();
      const task = (await h.db.collection('tasks').findOne({})) as unknown as Json;
      const project = (await h.db.collection('projects').findOne({ _id: task.projectId as never })) as unknown as Json;
      const reason = 'OWN-D109 test.';
      const calls: [string, Json][] = [
        ['create_task', { projectRef: project.key, name: 'Two', basis: 'x', reason }],
        ['update_task', { taskId: task._id, expectedVersion: task.version, basis: 'x', reason }],
        ['apply_changes', { operations: [{ op: 'update', entity: 'tasks', id: task._id, expectedVersion: task.version, data: { basis: 'x' } }], reason }],
      ];
      for (const [name, args] of calls) {
        const answer = await client.callTool({ name, arguments: args });
        expect(answer.isError, name).toBe(true);
        expect(answer.structuredContent, name).toMatchObject({ code: 'validation', errors: [{ code: 'unrecognized_keys', path: expect.stringMatching(/basis$/) }] });
      }
      expect(JSON.stringify((await client.listTools()).tools)).not.toMatch(/\bbasis\b/);
      expect(JSON.stringify(await client.callTool({ name: 'get_guide', arguments: {} }))).not.toMatch(/\bbasis\b/);
    } finally {
      await h.close();
    }
  });
});

// Owner 2026-12-30 ("In the trash, give me a "Delete Permanently" button."): `trash.get` and `trash.delete`. One project or person in the trash goes for good
// with what it holds; the history that was there stays word for word, says what was deleted, and nothing brings the record back. Synthetic names only.
import type { Db, Document } from 'mongodb';
import { afterAll, describe, expect, it } from 'vitest';
import { runVerify } from '../../cli/verify.ts';
import { fixedClock } from '../../src/services/clock.ts';
import { createServices } from '../../src/services/create-services.ts';
import { asPlanner, AS_NOBODY, AS_OTHER, AS_VIEWER, refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';
import { dropTestDbs } from '../support/testdb.ts';

afterAll(dropTestDbs);

interface Rec { id: string; version: number; changeSetId: string }
const HISTORY = ['auditLog', 'changeSets', 'changeFeed'];
async function add(r: Ref, path: string, body: Record<string, unknown>): Promise<Rec> {
  const response = await r.call('POST', path, { body });
  expect(response.status, `${path} ${JSON.stringify(response.body)}`).toBe(201);
  return { id: response.body.data.id, version: response.body.data.version, changeSetId: response.body.changeSetId };
}
const versionIn = async (r: Ref, collection: string, id: string): Promise<number> => Number((await r.db.collection(collection).findOne({ _id: id as never }))?.version);
async function toTrash(r: Ref, kind: 'projects' | 'people', id: string): Promise<Rec> {
  const response = await r.call('DELETE', `/${kind}/${id}`, { ifMatch: await versionIn(r, kind, id) });
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  return { id, version: await versionIn(r, kind, id), changeSetId: response.body.changeSetId };
}
const purge = (r: Ref, rec: { id: string; version: number }) => r.call('DELETE', `/trash/${rec.id}`, { ifMatch: rec.version });
const undo = (r: Ref, changeSetId: string) => r.call('POST', `/changes/${changeSetId}/undo`, { body: {} });
const redo = (r: Ref, changeSetId: string) => r.call('POST', `/changes/${changeSetId}/redo`, { body: {} });
const names = async (db: Db): Promise<string[]> => (await db.listCollections({}, { nameOnly: true }).toArray()).map((entry) => entry.name);
const dump = async (db: Db, collections: readonly string[]): Promise<Record<string, Document[]>> => Object.fromEntries(await Promise.all(collections.map(async (name) => [name, await db.collection(name).find().sort({ _id: 1 }).toArray()] as const)));
/** Every collection but the history and the stored answers of recent requests, as text. */
const plan = async (db: Db): Promise<string> => JSON.stringify(await dump(db, (await names(db)).filter((name) => ![...HISTORY, 'idempotencyKeys'].includes(name))));

/** A project with one of everything, another that waits on it, and calendar windows for the first alone, for both and for all. */
async function world(r: Ref) {
  const person = await add(r, '/people', { name: 'Robin Ready', kind: 'team', capacity: [{ from: '2026-12-01', percent: 100 }] });
  const gone = await add(r, '/projects', { key: 'doomed', title: 'Doomed', type: 'work', lifecycle: 'active', startDate: '2027-01-04' });
  const kept = await add(r, '/projects', { key: 'kept', title: 'Kept', type: 'work', lifecycle: 'active', startDate: '2027-01-04', sizeDays: 10 });
  const milestone = await add(r, '/projects/doomed/milestones', { name: 'Go-live', date: '2027-02-01' });
  await add(r, '/projects/doomed/milestones', { name: 'Handover', date: '2027-03-01' });
  const deadline = await add(r, '/projects/doomed/milestones', { name: 'Audit due', kind: 'deadline', date: '2027-04-01' });
  const task = await add(r, '/projects/doomed/tasks', { name: 'Build it', milestoneId: milestone.id, effortDays: 5 });
  const wait = await add(r, '/projects/doomed/waits', { name: 'Vendor', startDate: '2027-01-11', days: 5 });
  const assignment = await add(r, '/projects/doomed/assignments', { personId: person.id, allocationPercent: 50 });
  await add(r, '/projects/kept/assignments', { personId: person.id, allocationPercent: 50 });
  const attachment = await add(r, '/projects/doomed/attachments', { title: 'Charter', url: 'https://example.test/charter', kind: 'link' });
  const own = await add(r, '/projects/doomed/dependencies', { type: 'project', title: 'Needs Kept', target: { projectId: kept.id } });
  const waiting = await add(r, '/projects/kept/dependencies', { type: 'project', title: 'Needs Doomed', target: { projectId: gone.id, milestoneId: milestone.id }, needBy: '2027-01-20' });
  const alone = await add(r, '/events', { name: 'Doomed freeze', kind: 'other', start: '2027-05-03', finish: '2027-05-07', scope: 'projects', projectIds: [gone.id] });
  const both = await add(r, '/events', { name: 'Shared freeze', kind: 'other', start: '2027-06-07', finish: '2027-06-11', scope: 'projects', projectIds: [gone.id, kept.id] });
  const named = await add(r, '/projects/kept/dependencies', { type: 'event', title: 'In the freeze', eventId: alone.id });
  return { person, gone, kept, milestone, deadline, task, wait, assignment, attachment, own, waiting, alone, both, named };
}

async function verify(db: Db): Promise<string> {
  const out: string[] = [];
  await runVerify([], {}, { open: async () => ({ db, close: async () => undefined }), services: (handle) => createServices({ db: handle, clock: fixedClock(new Date('2026-12-04T15:00:00Z')), config: { nodeEnv: 'test' } }), out: (line) => out.push(line), err: (line) => out.push(line) });
  return out.filter((line) => !line.startsWith('NOT RUN')).join('\n');
}

describe('the permanent delete of a project in the trash (owner 2026-12-30)', () => {
  it('[api] says first what goes, then takes the project and everything that names it out of every collection, frees its keys, and leaves the plan and pp verify in order', async () => {
    const r = await refApp({ label: 'trashp' });
    try {
      const w = await world(r);
      expect((await r.call('POST', '/projects/doomed/rename-key', { body: { key: 'doomed-two' }, ifMatch: await versionIn(r, 'projects', w.gone.id) })).status).toBe(200);
      const trashed = await toTrash(r, 'projects', w.gone.id);
      expect((await r.call('POST', '/projects', { body: { key: 'doomed-two', title: 'Too early' } })).status).toBe(409); // in the trash its keys are taken
      const history = await dump(r.db, HISTORY);

      const before = await plan(r.db);
      const told = await r.call('GET', `/trash/${w.gone.id}`);
      expect(told.status, JSON.stringify(told.body)).toBe(200);
      expect(told.headers.etag).toBe(`"${trashed.version}"`);
      expect(told.body.data).toMatchObject({
        id: w.gone.id, kind: 'project', name: 'Doomed', key: 'doomed-two', version: trashed.version, archived: false,
        holds: { milestones: 2, deadlines: 1, tasks: 1, waits: 1, people: 1, attachments: 1, dependencies: 1 },
        elsewhere: { dependencies: 1, dependencyProjects: ['Kept'], windowsDeleted: 1, windowsDeletedNames: ['Doomed freeze'], windowsChanged: 1 },
      });
      expect(await plan(r.db)).toBe(before); // a dry run writes nothing
      expect(await dump(r.db, HISTORY)).toEqual(history);

      const done = await purge(r, trashed);
      expect(done.status, JSON.stringify(done.body)).toBe(200);
      expect(done.body).toMatchObject({ data: { id: w.gone.id, deleted: true, permanent: true }, warnings: [] });

      // nothing of the plan names it or anything it held
      const after = await plan(r.db);
      for (const one of [w.gone, w.milestone, w.deadline, w.task, w.wait, w.assignment, w.attachment, w.own, w.waiting, w.alone]) expect(after, one.id).not.toContain(one.id);
      for (const collection of ['milestones', 'tasks', 'waits', 'attachments']) expect(await r.db.collection(collection).countDocuments({}), collection).toBe(0);
      expect(await r.db.collection('events').findOne({ _id: w.both.id as never })).toMatchObject({ scope: 'projects', projectIds: [w.kept.id], version: 2 });
      expect(await r.db.collection('dependencies').find().toArray()).toMatchObject([{ _id: w.named.id, eventId: null, window: { start: '2027-05-03', finish: '2027-05-07' }, version: 2 }]);
      expect((await r.call('GET', `/trash/${w.gone.id}`)).status).toBe(404);
      expect((await purge(r, trashed)).status).toBe(404);
      expect((await r.call('POST', `/projects/${w.gone.id}/restore`, { body: {} })).status).toBe(404);
      expect((await r.call('GET', '/projects/doomed-two', { query: { includeDeleted: 'true' } })).status).toBe(404);

      // the history: what was there is as it was, and one change set more says who, when and what
      const now = await dump(r.db, HISTORY);
      for (const name of HISTORY) expect((now[name] as Document[]).filter((doc) => (history[name] as Document[]).some((old) => String(old._id) === String(doc._id))), name).toEqual(history[name]);
      const set = await r.db.collection('changeSets').findOne({ _id: done.body.changeSetId });
      expect(set).toMatchObject({ channel: 'ui', actor: { userId: 'usr_owner' }, operations: [{ op: 'delete', entity: 'projects', id: w.gone.id, expectedVersion: trashed.version }], summary: 'deleted permanently: 2 updated, 11 deleted', undoneBy: null });
      const records = await r.db.collection('auditLog').find({ changeSetId: done.body.changeSetId }).toArray();
      expect(records).toHaveLength(13);
      expect(records.find((record) => record.entityId === w.gone.id)).toMatchObject({
        action: 'delete', versionAfter: null, cascade: false, diff: [{ path: '', before: { title: 'Doomed', key: 'doomed-two' }, after: null }],
        detail: { permanent: true, name: 'Doomed', key: 'doomed-two', holds: { milestones: 2, deadlines: 1, tasks: 1, waits: 1, people: 1, attachments: 1, dependencies: 1 }, elsewhere: { dependencies: 1, windowsDeleted: 1, windowsChanged: 1 } },
      });

      // the other project still computes, and the integrity checks pass
      for (const path of ['/plan/summary', '/plan/load', '/plan/schedule-notes', '/plan/dependency-tracker', '/plan/health']) expect((await r.call('GET', path)).status, path).toBe(200);
      const kept = await r.call('GET', '/projects/kept', { query: { expand: 'calc,dependencies' } });
      expect(kept.body.data.calc.schedule).not.toBeNull();
      const report = await verify(r.db);
      expect(report).not.toContain('FAIL ');
      expect(report).toContain('pp verify: PASS');

      // both keys and the title are free
      const again = await add(r, '/projects', { key: 'doomed-two', title: 'Doomed', lifecycle: 'active' });
      await add(r, '/projects', { key: 'doomed', title: 'Doomed again' });
      // the history names the old project by its title, never by a key that the new one has now
      const listed = await r.call('GET', `/changes/${w.task.changeSetId}`, { query: { expand: 'labels' } });
      expect(listed.body.data.entities[0]).toMatchObject({ projectId: w.gone.id, projectTitle: 'Doomed', projectKey: null });
      expect(again.id).not.toBe(w.gone.id);
    } finally {
      await r.close();
    }
  });

  it('[api] an undo or a redo of anything that made, changed or named it is refused in words, and so is one of the permanent delete itself; the rest of the plan can still be undone', async () => {
    const r = await refApp({ label: 'trashu' });
    try {
      const w = await world(r);
      const rename = await r.call('PATCH', '/projects/doomed', { body: { summary: 'New words' }, ifMatch: await versionIn(r, 'projects', w.gone.id) });
      const taskGone = await r.call('DELETE', `/tasks/${w.task.id}`, { ifMatch: 1 });
      expect(taskGone.status).toBe(200);
      // Kept waited on it, and now waits on nothing: an undo would put the target back
      const loose = await add(r, '/projects/kept/dependencies', { type: 'project', title: 'Was on Doomed', target: { projectId: w.gone.id } });
      const moved = await r.call('PATCH', `/dependencies/${loose.id}`, { body: { type: 'vendor', target: null, ownerText: 'Vendor' }, ifMatch: 1 });
      expect(moved.status, JSON.stringify(moved.body)).toBe(200);
      const deleted = await add(r, '/projects/kept/dependencies', { type: 'project', title: 'Deleted before', target: { projectId: w.gone.id } });
      const removed = await r.call('DELETE', `/dependencies/${deleted.id}`, { ifMatch: 1 });
      // a change that was undone before: a redo would write into it
      const slip = await r.call('PATCH', `/milestones/${w.milestone.id}`, { body: { date: '2027-02-08' }, ifMatch: await versionIn(r, 'milestones', w.milestone.id) });
      expect((await undo(r, slip.body.changeSetId)).status).toBe(201);
      const keptEdit = await r.call('PATCH', '/projects/kept', { body: { summary: 'Mine' }, ifMatch: await versionIn(r, 'projects', w.kept.id) });

      const trashed = await toTrash(r, 'projects', w.gone.id);
      const done = await purge(r, trashed);
      expect(done.status, JSON.stringify(done.body)).toBe(200);
      const state = await dump(r.db, await names(r.db));

      const project = [
        ['its creation', w.gone.changeSetId], ['an edit', rename.body.changeSetId], ['the delete to the trash', trashed.changeSetId], ['a task that was made', w.task.changeSetId], ['a task that was deleted', taskGone.body.changeSetId],
        ['a dependency elsewhere that lost its target', moved.body.changeSetId], ['a dependency elsewhere that was deleted before', removed.body.changeSetId],
      ] as const;
      for (const [what, id] of project) {
        const answer = await undo(r, id);
        expect([answer.status, answer.body.code, answer.body.detail, answer.body.blockers?.[0]?.reason], what).toEqual([409, 'undo_blocked', 'The project was deleted permanently.', 'project_purged']);
      }
      for (const [what, id] of [['the dependency of the other project that went', w.waiting.changeSetId], ['the window that went', w.alone.changeSetId]] as const) {
        const answer = await undo(r, id);
        expect([answer.status, answer.body.code, answer.body.blockers?.[0]?.reason], what).toEqual([409, 'undo_blocked', what.startsWith('the window') ? expect.stringMatching(/purged$/) : 'record_purged']);
      }
      expect((await redo(r, slip.body.changeSetId)).body).toMatchObject({ status: 409, code: 'redo_blocked', detail: 'The project was deleted permanently.', blockers: [{ reason: 'project_purged' }] });
      expect((await undo(r, done.body.changeSetId)).body).toMatchObject({ status: 409, code: 'undo_blocked', reason: 'is_permanent', detail: 'A permanent delete cannot be undone.' });
      expect(await dump(r.db, await names(r.db))).toEqual(state); // no refusal wrote anything

      const undoable = await r.call('GET', '/changes', { query: { undoable: 'true', limit: '200' } });
      const ids = (undoable.body.data as { id: string }[]).map((row) => row.id);
      expect(ids).toContain(keptEdit.body.changeSetId);
      expect(ids).not.toContain(done.body.changeSetId);
      expect((await undo(r, keptEdit.body.changeSetId)).status).toBe(201);
    } finally {
      await r.close();
    }
  });

  it('[api] a creation that was undone and then deleted permanently is not made again by a redo', async () => {
    const r = await refApp({ label: 'trashr' });
    try {
      const project = await add(r, '/projects', { key: 'undone', title: 'Undone' });
      const person = await add(r, '/people', { name: 'Undone Person', kind: 'team' });
      for (const [kind, one, reason] of [['projects', project, 'project_purged'], ['people', person, 'person_purged']] as const) {
        expect((await undo(r, one.changeSetId)).status).toBe(201);
        expect((await purge(r, { id: one.id, version: await versionIn(r, kind, one.id) })).status).toBe(200);
        expect((await redo(r, one.changeSetId)).body).toMatchObject({ status: 409, code: 'redo_blocked', blockers: [{ reason, entityId: one.id }] });
        expect(await r.db.collection(kind).countDocuments({ _id: one.id as never })).toBe(0);
      }
    } finally {
      await r.close();
    }
  });

  it('[api] refuses a record that is not in the trash, a stale version, a missing If-Match and an id of another kind, and writes nothing; an archived project in the trash goes like any other; a repeated request is answered once', async () => {
    const r = await refApp({ label: 'trashn' });
    try {
      const w = await world(r);
      const live = await dump(r.db, await names(r.db));
      const expectNothing = async () => expect(await dump(r.db, (await names(r.db)))).toEqual(live);
      for (const [id, version] of [[w.gone.id, await versionIn(r, 'projects', w.gone.id)], [w.person.id, 1]] as const) {
        const refused = await purge(r, { id, version });
        expect([refused.status, refused.body.errors[0].code]).toEqual([422, 'trash.not_in_trash']);
        expect((await r.call('GET', `/trash/${id}`)).status).toBe(422);
      }
      expect((await purge(r, { id: w.task.id, version: 1 })).status).toBe(404); // only a project or a person has a trash
      expect((await purge(r, { id: 'prj_01JD5K8Q2M7R4T9W3XAB6C0DEF', version: 1 })).status).toBe(404);
      await expectNothing();

      expect((await r.call('POST', `/projects/${w.gone.id}/archive`, { body: {}, ifMatch: await versionIn(r, 'projects', w.gone.id) })).status).toBe(200);
      // archived and not deleted: unknown, as everywhere outside Settings, Projects (OWN-D148), whatever version is stated
      expect((await r.call('GET', `/trash/${w.gone.id}`)).status).toBe(404);
      for (const version of [1, await versionIn(r, 'projects', w.gone.id)]) expect((await purge(r, { id: w.gone.id, version })).status).toBe(404);
      const trashed = await toTrash(r, 'projects', w.gone.id);
      const inTrash = await dump(r.db, await names(r.db));
      const stale = await purge(r, { id: w.gone.id, version: trashed.version - 1 });
      expect(stale.body).toMatchObject({ status: 409, code: 'version_conflict', currentVersion: trashed.version });
      expect((await r.call('DELETE', `/trash/${w.gone.id}`)).status).toBe(428);
      expect(await dump(r.db, await names(r.db))).toEqual(inTrash);
      expect((await r.call('GET', `/trash/${w.gone.id}`)).body.data.archived).toBe(true);

      const first = await r.call('DELETE', `/trash/${w.gone.id}`, { ifMatch: trashed.version, key: 'purge-once' });
      const second = await r.call('DELETE', `/trash/${w.gone.id}`, { ifMatch: trashed.version, key: 'purge-once' });
      expect([first.status, second.status, second.body.changeSetId]).toEqual([200, 200, first.body.changeSetId]);
      expect(await r.db.collection('projects').countDocuments({})).toBe(1);
      expect(await verify(r.db)).not.toContain('FAIL ');
    } finally {
      await r.close();
    }
  });

  it('[api] only the owner on a signed-in screen: a planner, a viewer, another user, nobody and the token are refused, for the dry run as for the delete, and nothing is written; no change-set request can ask for it', async () => {
    const r = await refApp({ label: 'trasha' });
    try {
      const w = await world(r);
      const trashed = await toTrash(r, 'projects', w.gone.id);
      const before = await dump(r.db, await names(r.db));
      const callers = [['a planner', { headers: asPlanner() }, 403, 'forbidden'], ['a viewer', { headers: AS_VIEWER }, 403, 'forbidden'], ['another user', { headers: AS_OTHER }, 403, 'forbidden'], ['nobody', { headers: AS_NOBODY }, 401, 'unauthenticated'], ['the token', { token: true }, 403, 'session_required']] as const;
      for (const [who, as, status, code] of callers) {
        for (const answer of [await r.call('GET', `/trash/${w.gone.id}`, as), await r.call('DELETE', `/trash/${w.gone.id}`, { ...as, ifMatch: trashed.version })]) expect([answer.status, answer.body.code], who).toEqual([status, code]);
      }
      for (const token of [false, true]) {
        const plain = await r.call('POST', '/changes', { token, body: { operations: [{ op: 'delete', entity: 'projects', id: w.gone.id, expectedVersion: trashed.version }], reason: 'Try it this way.' } });
        expect(plain.status).toBeGreaterThanOrEqual(400);
        const flagged = await r.call('POST', '/changes', { token, body: { operations: [{ op: 'delete', entity: 'projects', id: w.gone.id, expectedVersion: trashed.version, permanent: true }], reason: 'Try it this way.' } });
        expect(flagged.status).toBe(422);
      }
      expect(await dump(r.db, await names(r.db))).toEqual(before);
    } finally {
      await r.close();
    }
  });
});

describe('the permanent delete of a person in the trash (owner 2026-12-30)', () => {
  it('[api] takes the person alone, frees the name, and keeps it in the history of who was on what; an undo that would bring them back is refused', async () => {
    const r = await refApp({ label: 'trashh' });
    try {
      const person = await add(r, '/people', { name: 'Lee Left', kind: 'team' });
      const project = await add(r, '/projects', { key: 'closed-one', title: 'Closed One', type: 'work', lifecycle: 'active', startDate: '2026-11-02' });
      const assignment = await add(r, '/projects/closed-one/assignments', { personId: person.id, allocationPercent: 40 });
      expect((await r.call('POST', '/people/reorder', { body: { personIds: [person.id] } })).status).toBe(200);
      // on a project, a deleted one too, a person does not reach the trash: that is why nothing is left behind
      expect((await r.call('DELETE', `/people/${person.id}`, { ifMatch: 1 })).status).toBe(409);
      const off = await r.call('DELETE', `/assignments/${assignment.id}`, { ifMatch: 1 });
      expect(off.status).toBe(200);
      const trashed = await toTrash(r, 'people', person.id);
      expect((await r.call('GET', `/trash/${person.id}`)).body.data).toMatchObject({ kind: 'person', name: 'Lee Left', key: null, holds: { people: 0, tasks: 0 }, elsewhere: { dependencies: 0 } });
      const done = await purge(r, trashed);
      expect(done.status, JSON.stringify(done.body)).toBe(200);
      expect(await plan(r.db)).not.toContain(person.id);
      expect(await r.db.collection('auditLog').findOne({ changeSetId: done.body.changeSetId })).toMatchObject({ entityType: 'people', entityId: person.id, action: 'delete', versionAfter: null, detail: { permanent: true, name: 'Lee Left' } });

      expect((await r.call('GET', `/changes/${assignment.changeSetId}`, { query: { expand: 'labels' } })).body.data.entities[0].label).toBe('Lee Left');
      for (const id of [person.changeSetId, off.body.changeSetId, trashed.changeSetId]) expect((await undo(r, id)).body).toMatchObject({ status: 409, code: 'undo_blocked', detail: 'The person was deleted permanently.', blockers: [{ reason: 'person_purged' }] });
      expect((await add(r, '/people', { name: 'Lee Left', kind: 'team' })).id).not.toBe(person.id);
      expect(await versionIn(r, 'projects', project.id)).toBeGreaterThan(0);
      expect(await verify(r.db)).not.toContain('FAIL ');
    } finally {
      await r.close();
    }
  });

  it('[api] one that something still refers to is refused with what does, and stays in the trash', async () => {
    const r = await refApp({ label: 'trashi' });
    try {
      const person = await add(r, '/people', { name: 'Still Here', kind: 'team' });
      await add(r, '/projects', { key: 'holder', title: 'Holder', type: 'work', lifecycle: 'active', startDate: '2027-01-04' });
      const assignment = await add(r, '/projects/holder/assignments', { personId: person.id, allocationPercent: 40 });
      await r.db.collection('people').updateOne({ _id: person.id as never }, { $set: { deletedAt: new Date('2026-12-04T10:00:00Z') } }); // no operation leaves it so
      const refused = await purge(r, person);
      expect(refused.body).toMatchObject({ status: 409, code: 'in_use', referenceCount: 1, references: [{ entityType: 'assignments', id: assignment.id }] });
      expect(await r.db.collection('people').countDocuments({ _id: person.id as never })).toBe(1);
    } finally {
      await r.close();
    }
  });
});

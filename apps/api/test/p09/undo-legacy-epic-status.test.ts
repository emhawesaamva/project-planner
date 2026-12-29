// OWN-D44 and OWN-D45: history written before migration 0019 names a project's `externalRefs` list (now its `epic`) and the task status `under-way` (now
// `in-progress`), in audit diffs, stored operations and the whole-document image of a deleted task. An undo or redo of such a change set maps them to the current
// member and value; the history itself is never rewritten. These tests rewrite the stored history of real change sets into the old shape.
import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';
import { makeProject } from '../support/projects.ts';

afterAll(dropTestDbs);

const doc = async (r: Ref, collection: string, id: string) => r.db.collection(collection).findOne({ _id: id as never }) as Promise<Record<string, unknown> | null>;
const ref = (key: string) => ({ system: 'jira', key, url: null, note: null });

describe('undo and redo of change sets written before the epic and in-progress (OWN-D44, OWN-D45)', () => {
  it('OWN-D44 [api] a project update whose diff and operation name /externalRefs undoes and redoes as the epic; the history is not rewritten', async () => {
    const r = await refApp({ label: 'owd44undo' });
    try {
      const p = await makeProject(r, { title: 'Legacy epic' });
      const patch = await r.call('PATCH', `/projects/${p.key}`, { ifMatch: p.version, body: { epic: 'KEY-2' } });
      expect(patch.status, JSON.stringify(patch.body)).toBe(200);
      const audit = await r.db.collection('auditLog').findOne({ changeSetId: patch.body.changeSetId, entityType: 'projects' });
      await r.db.collection('auditLog').updateOne({ _id: audit?._id as never }, { $set: { diff: [{ path: '/externalRefs', before: [], after: [ref('key-2'), ref('KEY-3')] }] } });
      await r.db.collection('changeSets').updateOne({ _id: patch.body.changeSetId as never }, { $set: { 'operations.0.data': { externalRefs: [ref('key-2'), ref('KEY-3')] } } });
      const storedBefore = await r.db.collection('changeSets').findOne({ _id: patch.body.changeSetId as never });
      const auditBefore = await r.db.collection('auditLog').findOne({ _id: audit?._id as never });

      const undone = await r.call('POST', `/changes/${patch.body.changeSetId}/undo`, { body: {} });
      expect(undone.status, `undo: ${JSON.stringify(undone.body)}`).toBe(201);
      expect(await doc(r, 'projects', p.id)).toMatchObject({ epic: null, externalRefKeys: [] });
      const redone = await r.call('POST', `/changes/${patch.body.changeSetId}/redo`, { body: {} });
      expect(redone.status, `redo: ${JSON.stringify(redone.body)}`).toBe(201);
      const now = await doc(r, 'projects', p.id);
      expect(now).toMatchObject({ epic: 'KEY-2', externalRefKeys: ['jira:key-2'] }); // the first Jira key of the old list, upper-cased
      expect(now).not.toHaveProperty('externalRefs');
      for (const change of [undone, redone]) {
        const row = await r.db.collection('auditLog').findOne({ changeSetId: change.body.changeSetId, entityType: 'projects' });
        expect(JSON.stringify(row?.diff)).not.toMatch(/externalRefs"/);
      }
      expect((await r.db.collection('changeSets').findOne({ _id: patch.body.changeSetId as never }))?.operations).toEqual(storedBefore?.operations);
      expect(await r.db.collection('auditLog').findOne({ _id: audit?._id as never })).toEqual(auditBefore);
    } finally {
      await r.close();
    }
  });

  it('OWN-D45 [api] a task status change and a deleted task written with under-way undo and redo as in-progress', async () => {
    const r = await refApp({ label: 'owd45undo' });
    try {
      const p = await makeProject(r, { title: 'Legacy status' });
      const made = await r.call('POST', `/projects/${p.key}/tasks`, { body: { name: 'Build', effortDays: 2 } });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      const id = made.body.data.id as string;
      const started = await r.call('POST', `/tasks/${id}/status`, { ifMatch: made.body.data.version, body: { status: 'in-progress' } });
      expect(started.status, JSON.stringify(started.body)).toBe(200);
      const audit = await r.db.collection('auditLog').findOne({ changeSetId: started.body.changeSetId, entityType: 'tasks' });
      await r.db.collection('auditLog').updateOne({ _id: audit?._id as never }, { $set: { diff: [{ path: '/status', before: 'not-started', after: 'under-way' }] } });
      await r.db.collection('changeSets').updateOne({ _id: started.body.changeSetId as never }, { $set: { 'operations.0.data': { status: 'under-way' } } });

      const undone = await r.call('POST', `/changes/${started.body.changeSetId}/undo`, { body: {} });
      expect(undone.status, `undo: ${JSON.stringify(undone.body)}`).toBe(201);
      expect(await doc(r, 'tasks', id)).toMatchObject({ status: 'not-started' });
      const redone = await r.call('POST', `/changes/${started.body.changeSetId}/redo`, { body: {} });
      expect(redone.status, `redo: ${JSON.stringify(redone.body)}`).toBe(201);
      expect(await doc(r, 'tasks', id)).toMatchObject({ status: 'in-progress' });

      // a deleted task whose whole-document before image holds under-way comes back in-progress
      const latest = await r.call('GET', `/tasks/${id}`);
      const removed = await r.call('DELETE', `/tasks/${id}`, { ifMatch: latest.body.data.version });
      expect(removed.status, JSON.stringify(removed.body)).toBe(200);
      const gone = await r.db.collection('auditLog').findOne({ changeSetId: removed.body.changeSetId, entityType: 'tasks' });
      await r.db.collection('auditLog').updateOne({ _id: gone?._id as never }, { $set: { 'diff.0.before.status': 'under-way' } });
      const back = await r.call('POST', `/changes/${removed.body.changeSetId}/undo`, { body: {} });
      expect(back.status, JSON.stringify(back.body)).toBe(201);
      expect(await doc(r, 'tasks', id)).toMatchObject({ name: 'Build', status: 'in-progress' });
    } finally {
      await r.close();
    }
  });
});

// OWN-D47: history written before migration 0020 names a project's `kind` (now `type`), in audit diffs, stored operations and the whole-document image of a deleted
// project. An undo or redo of such a change set maps it to `type`; the history itself is never rewritten. These tests rewrite the stored history of real change
// sets into the old shape.
import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';
import { makeProject } from '../support/projects.ts';

afterAll(dropTestDbs);

const doc = async (r: Ref, collection: string, id: string) => r.db.collection(collection).findOne({ _id: id as never }) as Promise<Record<string, unknown> | null>;

describe('undo and redo of change sets written while a project had a kind (OWN-D47)', () => {
  it('OWN-D47 [api] a project update whose diff and operation name /kind undoes and redoes as the type; the history is not rewritten', async () => {
    const r = await refApp({ label: 'owd47undo' });
    try {
      const p = await makeProject(r, { title: 'Legacy kind' });
      const patch = await r.call('PATCH', `/projects/${p.key}`, { ifMatch: p.version, body: { type: 'event', startDate: '2027-03-01', finishDate: '2027-03-05' } });
      expect(patch.status, JSON.stringify(patch.body)).toBe(200);
      const audit = await r.db.collection('auditLog').findOne({ changeSetId: patch.body.changeSetId, entityType: 'projects' });
      const diff = (audit?.diff as { path: string; before: unknown; after: unknown }[]).map((item) => (item.path === '/type' ? { ...item, path: '/kind' } : item));
      expect(diff.some((item) => item.path === '/kind')).toBe(true);
      await r.db.collection('auditLog').updateOne({ _id: audit?._id as never }, { $set: { diff } });
      const op = (await r.db.collection('changeSets').findOne({ _id: patch.body.changeSetId as never }))?.operations[0].data as Record<string, unknown>;
      const { type, ...rest } = op;
      await r.db.collection('changeSets').updateOne({ _id: patch.body.changeSetId as never }, { $set: { 'operations.0.data': { ...rest, kind: type } } });
      const storedBefore = await r.db.collection('changeSets').findOne({ _id: patch.body.changeSetId as never });
      const auditBefore = await r.db.collection('auditLog').findOne({ _id: audit?._id as never });

      const undone = await r.call('POST', `/changes/${patch.body.changeSetId}/undo`, { body: {} });
      expect(undone.status, `undo: ${JSON.stringify(undone.body)}`).toBe(201);
      expect(await doc(r, 'projects', p.id)).toMatchObject({ type: 'work' });
      const redone = await r.call('POST', `/changes/${patch.body.changeSetId}/redo`, { body: {} });
      expect(redone.status, `redo: ${JSON.stringify(redone.body)}`).toBe(201);
      const now = await doc(r, 'projects', p.id);
      expect(now).toMatchObject({ type: 'event' });
      expect(now).not.toHaveProperty('kind');
      for (const change of [undone, redone]) {
        const row = await r.db.collection('auditLog').findOne({ changeSetId: change.body.changeSetId, entityType: 'projects' });
        expect(JSON.stringify(row?.diff)).not.toMatch(/"path":"\/kind"/);
      }
      expect((await r.db.collection('changeSets').findOne({ _id: patch.body.changeSetId as never }))?.operations).toEqual(storedBefore?.operations);
      expect(await r.db.collection('auditLog').findOne({ _id: audit?._id as never })).toEqual(auditBefore);
    } finally {
      await r.close();
    }
  });

  it('OWN-D47 [api] a deleted project whose whole-document image holds kind is restored with type', async () => {
    const r = await refApp({ label: 'owd47undo2' });
    try {
      const p = await makeProject(r, { title: 'Gone with a kind' });
      const removed = await r.call('DELETE', `/projects/${p.key}`, { ifMatch: p.version, query: { reason: 'test' } });
      expect([200, 204], JSON.stringify(removed.body)).toContain(removed.status);
      const changeSetId = removed.body?.changeSetId as string | undefined;
      expect(changeSetId).toBeTruthy();
      const audit = await r.db.collection('auditLog').findOne({ changeSetId, entityType: 'projects' });
      const diff = (audit?.diff as { path: string; before: unknown; after: unknown }[]).map((item) => {
        if (item.path === '/type') return { ...item, path: '/kind' };
        if (item.path !== '' || item.before === null || typeof item.before !== 'object') return item;
        const { type, ...rest } = item.before as Record<string, unknown>;
        return { ...item, before: { ...rest, kind: type } };
      });
      await r.db.collection('auditLog').updateOne({ _id: audit?._id as never }, { $set: { diff } });
      const undone = await r.call('POST', `/changes/${changeSetId}/undo`, { body: {} });
      expect(undone.status, JSON.stringify(undone.body)).toBe(201);
      const back = await doc(r, 'projects', p.id);
      expect(back).toMatchObject({ type: 'work', deletedAt: null });
      expect(back).not.toHaveProperty('kind');
    } finally {
      await r.close();
    }
  });
});

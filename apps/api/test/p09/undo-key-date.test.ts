// OWN-D16: the milestone kind `key-date` is removed and migration 0012 deleted those documents, but history still names them (create, update and delete
// records, stored operations). An undo or redo of a change set that touched one must neither fail nor recreate it: its operations are left out, the rest
// of the change set is reversed or repeated, and a change set with nothing else is refused with `undo_blocked` / `redo_blocked` (`nothing_to_undo` /
// `nothing_to_redo`). These tests make a real change set with a deadline, rewrite its stored history into the old shape (kind `key-date`) and delete the
// document, which is the state migration 0012 leaves behind. The history itself is never rewritten by the product.
import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';
import { makeProject } from '../support/projects.ts';

afterAll(dropTestDbs);

/** Give the stored history of a deadline's create change set the shape it had as a key date, and remove the document (what 0012 did). */
async function becomeKeyDate(r: Ref, changeSetId: string, id: string): Promise<void> {
  await r.db.collection('auditLog').updateMany({ entityType: 'milestones', entityId: id, action: 'create' }, { $set: { 'diff.$[w].after.kind': 'key-date', 'diff.$[w].after.number': null } }, { arrayFilters: [{ 'w.path': '' }] });
  await r.db.collection('changeSets').updateOne({ _id: changeSetId as never }, { $set: { 'operations.$[o].data.kind': 'key-date' } }, { arrayFilters: [{ 'o.entity': 'milestones', 'o.op': 'create', 'o.data.kind': 'deadline' }] });
  await r.db.collection('milestones').deleteOne({ _id: id as never });
}

describe('undo and redo of change sets that touched a key date (OWN-D16)', () => {
  it('OWN-D16 [api] a change set that only created a key date is refused by undo (nothing_to_undo) and, once undone, by redo (nothing_to_redo): no change set is written, nothing is recreated, the history is not rewritten', async () => {
    const r = await refApp({ label: 'owd16undo1' });
    try {
      const p = await makeProject(r, { title: 'Key date only' });
      const made = await r.call('POST', `/projects/${p.key}/milestones`, { body: { kind: 'deadline', name: 'Legacy key date', date: '2027-03-31', deadlineType: 'soft' } });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      const id = made.body.data.id as string;
      const set = made.body.changeSetId as string;

      // a real undo first, so that the change set is "undone" and can be redone
      const realUndo = await r.call('POST', `/changes/${set}/undo`, { body: {} });
      expect(realUndo.status, JSON.stringify(realUndo.body)).toBe(201);
      await becomeKeyDate(r, set, id);
      const sets = await r.db.collection('changeSets').countDocuments({});
      const original = await r.db.collection('changeSets').findOne({ _id: set as never });
      const audit = await r.db.collection('auditLog').find({ entityId: id }).sort({ _id: 1 }).toArray();

      const redo = await r.call('POST', `/changes/${set}/redo`, { body: {} });
      expect(redo.status, JSON.stringify(redo.body)).toBe(409);
      expect(redo.body).toMatchObject({ code: 'redo_blocked', reason: 'nothing_to_redo' });
      expect(await r.db.collection('milestones').countDocuments({ projectId: p.id })).toBe(0);
      expect(await r.db.collection('changeSets').countDocuments({})).toBe(sets);
      expect(await r.db.collection('changeSets').findOne({ _id: set as never })).toEqual(original);
      expect(await r.db.collection('auditLog').find({ entityId: id }).sort({ _id: 1 }).toArray()).toEqual(audit);

      // an undo of a key date's own create (never undone): the same refusal
      const again = await r.call('POST', `/projects/${p.key}/milestones`, { body: { kind: 'deadline', name: 'Second legacy key date', date: '2027-04-01', deadlineType: 'soft' } });
      expect(again.status, JSON.stringify(again.body)).toBe(201);
      await becomeKeyDate(r, again.body.changeSetId, again.body.data.id);
      const setsBefore = await r.db.collection('changeSets').countDocuments({});
      const undo = await r.call('POST', `/changes/${again.body.changeSetId}/undo`, { body: {} });
      expect(undo.status, JSON.stringify(undo.body)).toBe(409);
      expect(undo.body).toMatchObject({ code: 'undo_blocked', reason: 'nothing_to_undo' });
      expect(await r.db.collection('changeSets').countDocuments({})).toBe(setsBefore);
      expect((await r.db.collection('changeSets').findOne({ _id: again.body.changeSetId as never }))?.undoneBy).toBeNull();
      expect(await r.db.collection('milestones').countDocuments({ projectId: p.id })).toBe(0);
    } finally {
      await r.close();
    }
  });

  it('OWN-D16 [api] a change set that created a milestone and a key date is undone and redone for the milestone alone: the key date is neither recreated nor a failure', async () => {
    const r = await refApp({ label: 'owd16undo2' });
    try {
      const p = await makeProject(r, { title: 'Mixed change set' });
      const applied = await r.call('POST', '/changes', { body: { reason: 'one milestone and one legacy key date', operations: [
        { op: 'create', entity: 'milestones', tempId: 'm1', data: { projectId: p.id, name: 'Gate', date: '2027-03-01' } },
        { op: 'create', entity: 'milestones', tempId: 'k1', data: { projectId: p.id, kind: 'deadline', name: 'Legacy key date', date: '2027-03-31', deadlineType: 'soft' } },
      ] } });
      expect(applied.status, JSON.stringify(applied.body)).toBe(201);
      const set = applied.body.changeSetId as string;
      const rows = await r.db.collection('milestones').find({ projectId: p.id }).toArray();
      const gate = rows.find((row) => row.kind === 'milestone');
      const key = rows.find((row) => row.kind === 'deadline');
      if (!gate || !key) throw new Error('the change set did not create both');
      await becomeKeyDate(r, set, key._id as unknown as string);

      const undo = await r.call('POST', `/changes/${set}/undo`, { body: {} });
      expect(undo.status, JSON.stringify(undo.body)).toBe(201);
      expect(await r.db.collection('milestones').countDocuments({ projectId: p.id })).toBe(0);
      const undoSet = await r.db.collection('changeSets').findOne({ _id: undo.body.changeSetId as never });
      expect((undoSet?.entities as { entityType: string }[]).map((entity) => entity.entityType).sort()).toEqual(['milestones', 'projects']); // OWN-D85: the project's counter goes back with it
      expect(JSON.stringify(undoSet)).not.toContain(key._id as unknown as string);

      const redo = await r.call('POST', `/changes/${set}/redo`, { body: {} });
      expect(redo.status, JSON.stringify(redo.body)).toBe(201);
      const after = await r.db.collection('milestones').find({ projectId: p.id }).toArray();
      expect(after).toHaveLength(1);
      expect(after[0]).toMatchObject({ kind: 'milestone', name: 'Gate' });
      expect(after.some((row) => (row.kind as string) === 'key-date')).toBe(false);
    } finally {
      await r.close();
    }
  });
});

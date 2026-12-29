// OWN-D14: history written while milestones had `action` and `notes` and dependencies had `asWritten` and `notes` still names those members (audit diffs,
// stored operations, the whole-document `before` image of a deleted record). An undo or redo of such a change set must not fail and must not write them
// back: the paths and members are dropped, everything else is reversed or repeated. The history itself is never rewritten. These tests rewrite the stored
// history of a real change set into the old shape (the old values are non-null, so a reversal that kept them would be refused by the strict schemas).
import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';
import { makeProject } from '../support/projects.ts';

afterAll(dropTestDbs);

const REMOVED = /OLD-|NEW-|"action"|"asWritten"|"notes"/;
const doc = async (r: Ref, collection: string, id: string) => r.db.collection(collection).findOne({ _id: id as never }) as Promise<Record<string, unknown> | null>;
const person = async (r: Ref): Promise<string> => {
  const response = await r.call('POST', '/people', { body: { name: 'P owner', kind: 'team', capacity: [{ from: '2027-01-04', percent: 50 }] } });
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  return response.body.data.id;
};

/** A milestone renamed by a real change set, whose stored history is then rewritten as it was before OWN-D14 (action and notes changed with the name). */
async function legacyMilestone(r: Ref, label: string) {
  const owner = await person(r);
  const p = await makeProject(r, { title: label });
  const made = await r.call('POST', `/projects/${p.key}/milestones`, { body: { name: 'One', date: '2027-03-01' } });
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  const patch = await r.call('PATCH', `/milestones/${made.body.data.id}`, { ifMatch: made.body.data.version, body: { name: 'Two' } });
  expect(patch.status, JSON.stringify(patch.body)).toBe(200);
  const audit = await r.db.collection('auditLog').findOne({ changeSetId: patch.body.changeSetId, entityType: 'milestones' });
  if (!audit) throw new Error('no audit row');
  return { id: made.body.data.id as string, changeSetId: patch.body.changeSetId as string, auditId: audit._id, project: p, owner };
}

describe('undo and redo of change sets written while milestones and dependencies had text fields (OWN-D14)', () => {
  it('OWN-D14 [api] a milestone update whose diff names /action and /notes undoes to the earlier name and redoes to the new one without either member, nothing fails, the history is not rewritten', async () => {
    const r = await refApp({ label: 'owd14undo1' });
    try {
      const c = await legacyMilestone(r, 'Legacy milestone members');
      await r.db.collection('auditLog').updateOne({ _id: c.auditId as never }, { $set: { diff: [
        { path: '/name', before: 'One', after: 'Two' },
        { path: '/action', before: 'OLD-action', after: 'NEW-action' },
        { path: '/notes', before: 'OLD-notes', after: 'NEW-notes' },
      ] } });
      await r.db.collection('changeSets').updateOne({ _id: c.changeSetId as never }, { $set: { 'operations.0.data': { name: 'Two', action: 'NEW-action', notes: 'NEW-notes' } } });
      const storedBefore = await r.db.collection('changeSets').findOne({ _id: c.changeSetId as never });
      const auditBefore = await r.db.collection('auditLog').findOne({ _id: c.auditId as never });

      const undone = await r.call('POST', `/changes/${c.changeSetId}/undo`, { body: {} });
      expect(undone.status, JSON.stringify(undone.body)).toBe(201);
      expect(await doc(r, 'milestones', c.id)).toMatchObject({ name: 'One' });
      const undoAudit = await r.db.collection('auditLog').findOne({ changeSetId: undone.body.changeSetId, entityType: 'milestones' });
      expect(undoAudit?.diff).toEqual([{ path: '/name', before: 'Two', after: 'One' }]);

      const redone = await r.call('POST', `/changes/${c.changeSetId}/redo`, { body: {} });
      expect(redone.status, JSON.stringify(redone.body)).toBe(201);
      expect(await doc(r, 'milestones', c.id)).toMatchObject({ name: 'Two' });
      const redoAudit = await r.db.collection('auditLog').findOne({ changeSetId: redone.body.changeSetId, entityType: 'milestones' });
      expect(JSON.stringify(redoAudit?.diff)).not.toMatch(REMOVED);
      const stored = await doc(r, 'milestones', c.id);
      expect(stored).not.toHaveProperty('action');
      expect(stored).not.toHaveProperty('notes');

      expect((await r.db.collection('changeSets').findOne({ _id: c.changeSetId as never }))?.operations).toEqual(storedBefore?.operations);
      expect(await r.db.collection('auditLog').findOne({ _id: c.auditId as never })).toEqual(auditBefore);

      // the API itself no longer takes them
      for (const body of [{ action: 'x' }, { notes: 'x' }]) {
        const current = await r.call('GET', `/milestones/${c.id}`);
        const refused = await r.call('PATCH', `/milestones/${c.id}`, { ifMatch: current.body.data.version, body });
        expect(refused.status, JSON.stringify(body)).toBe(422);
      }
    } finally {
      await r.close();
    }
  });

  it('OWN-D14 [api] a deleted milestone whose whole-document before image holds action and notes is restored by the undo without them', async () => {
    const r = await refApp({ label: 'owd14undo2' });
    try {
      const p = await makeProject(r, { title: 'Deleted milestone' });
      const made = await r.call('POST', `/projects/${p.key}/milestones`, { body: { name: 'Gone', date: '2027-03-01' } });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      const removed = await r.call('DELETE', `/milestones/${made.body.data.id}`, { ifMatch: made.body.data.version });
      expect(removed.status, JSON.stringify(removed.body)).toBe(200);
      expect(await doc(r, 'milestones', made.body.data.id)).toBeNull();
      const audit = await r.db.collection('auditLog').findOne({ changeSetId: removed.body.changeSetId, entityType: 'milestones' });
      expect(audit?.diff).toHaveLength(1);
      await r.db.collection('auditLog').updateOne({ _id: audit?._id as never }, { $set: { 'diff.0.before.action': 'OLD-action', 'diff.0.before.notes': 'OLD-notes' } });

      const undone = await r.call('POST', `/changes/${removed.body.changeSetId}/undo`, { body: {} });
      expect(undone.status, JSON.stringify(undone.body)).toBe(201);
      const back = await doc(r, 'milestones', made.body.data.id);
      expect(back).toMatchObject({ name: 'Gone', date: '2027-03-01' });
      expect(back).not.toHaveProperty('action');
      expect(back).not.toHaveProperty('notes');
      const undoAudit = await r.db.collection('auditLog').findOne({ changeSetId: undone.body.changeSetId, entityType: 'milestones' });
      expect(JSON.stringify(undoAudit?.diff)).not.toMatch(REMOVED);
    } finally {
      await r.close();
    }
  });

  it('OWN-D14 [api] a dependency update whose diff names /asWritten and /notes, and a deleted dependency whose before image holds them, undo and redo without them', async () => {
    const r = await refApp({ label: 'owd14undo3' });
    try {
      const p = await makeProject(r, { title: 'Legacy dependency members' });
      const made = await r.call('POST', `/projects/${p.key}/dependencies`, { body: { type: 'decision', title: 'Decide the vendor' } });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      const id = made.body.data.id as string;
      const patch = await r.call('PATCH', `/dependencies/${id}`, { ifMatch: made.body.data.version, body: { title: 'Decide the supplier' } });
      expect(patch.status, JSON.stringify(patch.body)).toBe(200);
      const audit = await r.db.collection('auditLog').findOne({ changeSetId: patch.body.changeSetId, entityType: 'dependencies' });
      await r.db.collection('auditLog').updateOne({ _id: audit?._id as never }, { $set: { diff: [
        { path: '/title', before: 'Decide the vendor', after: 'Decide the supplier' },
        { path: '/asWritten', before: 'OLD-asWritten', after: 'NEW-asWritten' },
        { path: '/notes', before: 'OLD-notes', after: 'NEW-notes' },
      ] } });
      await r.db.collection('changeSets').updateOne({ _id: patch.body.changeSetId as never }, { $set: { 'operations.0.data': { title: 'Decide the supplier', asWritten: 'NEW-asWritten', notes: 'NEW-notes' } } });

      const undone = await r.call('POST', `/changes/${patch.body.changeSetId}/undo`, { body: {} });
      expect(undone.status, JSON.stringify(undone.body)).toBe(201);
      expect(await doc(r, 'dependencies', id)).toMatchObject({ title: 'Decide the vendor' });
      const redone = await r.call('POST', `/changes/${patch.body.changeSetId}/redo`, { body: {} });
      expect(redone.status, JSON.stringify(redone.body)).toBe(201);
      const current = await doc(r, 'dependencies', id);
      expect(current).toMatchObject({ title: 'Decide the supplier' });
      expect(current).not.toHaveProperty('asWritten');
      expect(current).not.toHaveProperty('notes');
      for (const change of [undone, redone]) {
        const row = await r.db.collection('auditLog').findOne({ changeSetId: change.body.changeSetId, entityType: 'dependencies' });
        expect(JSON.stringify(row?.diff)).not.toMatch(REMOVED);
      }

      // the whole-document before image of a deleted dependency
      const removed = await r.call('DELETE', `/dependencies/${id}`, { ifMatch: (await doc(r, 'dependencies', id))?.version as number });
      expect(removed.status, JSON.stringify(removed.body)).toBe(200);
      const deletion = await r.db.collection('auditLog').findOne({ changeSetId: removed.body.changeSetId, entityType: 'dependencies' });
      await r.db.collection('auditLog').updateOne({ _id: deletion?._id as never }, { $set: { 'diff.0.before.asWritten': 'OLD-asWritten', 'diff.0.before.notes': 'OLD-notes' } });
      const restored = await r.call('POST', `/changes/${removed.body.changeSetId}/undo`, { body: {} });
      expect(restored.status, JSON.stringify(restored.body)).toBe(201);
      const back = await doc(r, 'dependencies', id);
      expect(back).toMatchObject({ title: 'Decide the supplier' });
      expect(back).not.toHaveProperty('asWritten');
      expect(back).not.toHaveProperty('notes');

      // the resolve route no longer takes a note
      const open = await r.call('GET', `/dependencies/${id}`);
      const refused = await r.call('POST', `/dependencies/${id}/resolve`, { ifMatch: open.body.data.version, body: { note: 'Delivered.' } });
      expect(refused.status).toBe(422);
    } finally {
      await r.close();
    }
  });
});

describe('a change set that only touched removed members (OWN-D14)', () => {
  it('OWN-D14 [api] a milestone change set that only changed /notes and a dependency change set that only changed /asWritten are refused by undo and redo with undo_blocked and redo_blocked (nothing_to_undo, nothing_to_redo): no empty change set is written and the original stays as it was', async () => {
    const r = await refApp({ label: 'owd14undo4' });
    try {
      const p = await makeProject(r, { title: 'Removed members only' });
      const ms = await r.call('POST', `/projects/${p.key}/milestones`, { body: { name: 'One', date: '2027-03-01' } });
      const msId = ms.body.data.id as string;
      const touch = await r.call('PATCH', `/milestones/${msId}`, { ifMatch: ms.body.data.version, body: { dateNote: 'placeholder' } });
      expect(touch.status, JSON.stringify(touch.body)).toBe(200);
      await r.db.collection('auditLog').updateOne({ changeSetId: touch.body.changeSetId, entityType: 'milestones' }, { $set: { diff: [{ path: '/notes', before: 'OLD-notes', after: 'NEW-notes' }] } });
      await r.db.collection('changeSets').updateOne({ _id: touch.body.changeSetId as never }, { $set: { 'operations.0.data': { notes: 'NEW-notes' } } });
      const sets = await r.db.collection('changeSets').countDocuments({});

      const undo = await r.call('POST', `/changes/${touch.body.changeSetId}/undo`, { body: {} });
      expect(undo.status, JSON.stringify(undo.body)).toBe(409);
      expect(undo.body).toMatchObject({ code: 'undo_blocked', reason: 'nothing_to_undo' });
      expect(await r.db.collection('changeSets').countDocuments({})).toBe(sets);
      expect((await r.db.collection('changeSets').findOne({ _id: touch.body.changeSetId as never }))?.undoneBy).toBeNull();
      expect(await doc(r, 'milestones', msId)).toMatchObject({ version: 2, dateNote: 'placeholder' });

      // redo needs an undone original: mark it by hand-free means, with a real undo of a real change set that is then given the legacy shape
      const real = await r.call('PATCH', `/milestones/${msId}`, { ifMatch: 2, body: { name: 'Two' } });
      expect(real.status, JSON.stringify(real.body)).toBe(200);
      const undone = await r.call('POST', `/changes/${real.body.changeSetId}/undo`, { body: {} });
      expect(undone.status, JSON.stringify(undone.body)).toBe(201);
      await r.db.collection('changeSets').updateOne({ _id: real.body.changeSetId as never }, { $set: { 'operations.0.data': { notes: 'NEW-notes' } } });
      const redo = await r.call('POST', `/changes/${real.body.changeSetId}/redo`, { body: {} });
      expect(redo.status, JSON.stringify(redo.body)).toBe(409);
      expect(redo.body).toMatchObject({ code: 'redo_blocked', reason: 'nothing_to_redo' });

      // a dependency change set that only changed /asWritten
      const dep = await r.call('POST', `/projects/${p.key}/dependencies`, { body: { type: 'decision', title: 'Decide' } });
      const depTouch = await r.call('PATCH', `/dependencies/${dep.body.data.id}`, { ifMatch: dep.body.data.version, body: { whenNote: 'x' } });
      await r.db.collection('auditLog').updateOne({ changeSetId: depTouch.body.changeSetId, entityType: 'dependencies' }, { $set: { diff: [{ path: '/asWritten', before: 'OLD-asWritten', after: 'NEW-asWritten' }] } });
      const depUndo = await r.call('POST', `/changes/${depTouch.body.changeSetId}/undo`, { body: {} });
      expect(depUndo.status, JSON.stringify(depUndo.body)).toBe(409);
      expect(depUndo.body).toMatchObject({ code: 'undo_blocked', reason: 'nothing_to_undo' });
    } finally {
      await r.close();
    }
  });
});

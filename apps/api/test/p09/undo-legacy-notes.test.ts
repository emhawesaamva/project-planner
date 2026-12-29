// OWN-D34: history written while projects, assignments and people had `notes` still names `/notes` (audit diffs, stored operations, the whole-document `before` image of a
// deleted assignment). An undo or redo of such a change set must not fail and must not write the member back; the history itself is never rewritten. These tests rewrite
// the stored history of a real change set into the old shape (the old values are non-null, so a reversal that kept them would be refused by the strict schemas).
import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';
import { makeProject } from '../support/projects.ts';

afterAll(dropTestDbs);

const doc = async (r: Ref, collection: string, id: string) => r.db.collection(collection).findOne({ _id: id as never }) as Promise<Record<string, unknown> | null>;

describe('undo and redo of change sets written while projects, assignments and people had notes (OWN-D34)', () => {
  it('OWN-D34 [api] a project, a person and an assignment update whose diff names /notes undo and redo without it, a change set that only changed notes is refused, the history is not rewritten', async () => {
    const r = await refApp({ label: 'owd34undo1' });
    try {
      const personMade = await r.call('POST', '/people', { body: { name: 'Notes person', kind: 'team', capacity: [{ from: '2027-01-04', percent: 50 }] } });
      expect(personMade.status, JSON.stringify(personMade.body)).toBe(201);
      const p = await makeProject(r, { title: 'Legacy notes' });
      const asg = await r.call('POST', `/projects/${p.key}/assignments`, { body: { personId: personMade.body.data.id, allocationPercent: 20, role: 'One' } });
      expect(asg.status, JSON.stringify(asg.body)).toBe(201);

      const cases = [
        { collection: 'projects', entity: 'projects', url: `/projects/${p.key}`, id: p.id, version: p.version, field: 'title', before: p.data.title as string, after: 'Legacy notes renamed' },
        { collection: 'people', entity: 'people', url: `/people/${personMade.body.data.id}`, id: personMade.body.data.id as string, version: personMade.body.data.version as number, field: 'title', before: null, after: 'Lead' },
        { collection: 'assignments', entity: 'assignments', url: `/assignments/${asg.body.data.id}`, id: asg.body.data.id as string, version: asg.body.data.version as number, field: 'role', before: 'One', after: 'Two' },
      ];
      for (const c of cases) {
        const patch = await r.call('PATCH', c.url, { ifMatch: c.version, body: { [c.field]: c.after } });
        expect(patch.status, `${c.entity}: ${JSON.stringify(patch.body)}`).toBe(200);
        const audit = await r.db.collection('auditLog').findOne({ changeSetId: patch.body.changeSetId, entityType: c.entity });
        await r.db.collection('auditLog').updateOne({ _id: audit?._id as never }, { $set: { diff: [
          { path: `/${c.field}`, before: c.before, after: c.after },
          { path: '/notes', before: 'OLD-notes', after: 'NEW-notes' },
        ] } });
        await r.db.collection('changeSets').updateOne({ _id: patch.body.changeSetId as never }, { $set: { 'operations.0.data': { [c.field]: c.after, notes: 'NEW-notes' } } });
        const storedBefore = await r.db.collection('changeSets').findOne({ _id: patch.body.changeSetId as never });
        const auditBefore = await r.db.collection('auditLog').findOne({ _id: audit?._id as never });

        const undone = await r.call('POST', `/changes/${patch.body.changeSetId}/undo`, { body: {} });
        expect(undone.status, `${c.entity} undo: ${JSON.stringify(undone.body)}`).toBe(201);
        expect(await doc(r, c.collection, c.id)).toMatchObject({ [c.field]: c.before });
        const redone = await r.call('POST', `/changes/${patch.body.changeSetId}/redo`, { body: {} });
        expect(redone.status, `${c.entity} redo: ${JSON.stringify(redone.body)}`).toBe(201);
        const now = await doc(r, c.collection, c.id);
        expect(now).toMatchObject({ [c.field]: c.after });
        expect(now).not.toHaveProperty('notes');
        for (const change of [undone, redone]) {
          const row = await r.db.collection('auditLog').findOne({ changeSetId: change.body.changeSetId, entityType: c.entity });
          expect(JSON.stringify(row?.diff), c.entity).not.toMatch(/"path":"\/notes"|OLD-|NEW-/);
        }
        expect((await r.db.collection('changeSets').findOne({ _id: patch.body.changeSetId as never }))?.operations).toEqual(storedBefore?.operations);
        expect(await r.db.collection('auditLog').findOne({ _id: audit?._id as never })).toEqual(auditBefore);

      }

      // a change set whose only change was notes
      const current = await r.call('GET', `/assignments/${asg.body.data.id}`);
      const touch = await r.call('PATCH', `/assignments/${asg.body.data.id}`, { ifMatch: current.body.data.version, body: { role: 'Three' } });
      expect(touch.status, JSON.stringify(touch.body)).toBe(200);
      const audit = await r.db.collection('auditLog').findOne({ changeSetId: touch.body.changeSetId, entityType: 'assignments' });
      await r.db.collection('auditLog').updateOne({ _id: audit?._id as never }, { $set: { diff: [{ path: '/notes', before: 'OLD-notes', after: 'NEW-notes' }] } });
      await r.db.collection('changeSets').updateOne({ _id: touch.body.changeSetId as never }, { $set: { 'operations.0.data': { notes: 'NEW-notes' } } });
      const refused = await r.call('POST', `/changes/${touch.body.changeSetId}/undo`, { body: {} });
      expect(refused.status, JSON.stringify(refused.body)).toBe(409);
      expect(JSON.stringify(refused.body)).toMatch(/nothing_to_undo/);
    } finally {
      await r.close();
    }
  });

  it('OWN-D34 [api] a deleted assignment whose whole-document before image holds notes is restored by the undo without it', async () => {
    const r = await refApp({ label: 'owd34undo2' });
    try {
      const personMade = await r.call('POST', '/people', { body: { name: 'Gone person', kind: 'team', capacity: [{ from: '2027-01-04', percent: 50 }] } });
      const p = await makeProject(r, { title: 'Deleted assignment' });
      const made = await r.call('POST', `/projects/${p.key}/assignments`, { body: { personId: personMade.body.data.id, allocationPercent: 25, role: 'Gone' } });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      const removed = await r.call('DELETE', `/assignments/${made.body.data.id}`, { ifMatch: made.body.data.version });
      expect(removed.status, JSON.stringify(removed.body)).toBe(200);
      expect(await doc(r, 'assignments', made.body.data.id)).toBeNull();
      const audit = await r.db.collection('auditLog').findOne({ changeSetId: removed.body.changeSetId, entityType: 'assignments' });
      expect(audit?.diff).toHaveLength(1);
      await r.db.collection('auditLog').updateOne({ _id: audit?._id as never }, { $set: { 'diff.0.before.notes': 'OLD-notes' } });

      const undone = await r.call('POST', `/changes/${removed.body.changeSetId}/undo`, { body: {} });
      expect(undone.status, JSON.stringify(undone.body)).toBe(201);
      const back = await doc(r, 'assignments', made.body.data.id);
      expect(back).toMatchObject({ role: 'Gone', allocationPercent: 25 });
      expect(back).not.toHaveProperty('notes');
      const undoAudit = await r.db.collection('auditLog').findOne({ changeSetId: undone.body.changeSetId, entityType: 'assignments' });
      expect(JSON.stringify(undoAudit?.diff)).not.toMatch(/OLD-|"notes"/);

      // the API itself no longer takes them
      expect((await r.call('POST', '/people', { body: { name: 'With notes', kind: 'team', notes: 'x' } })).status).toBe(422);
      expect((await r.call('POST', `/projects/${p.key}/assignments`, { body: { personId: personMade.body.data.id, notes: 'x' } })).status).toBe(422);
    } finally {
      await r.close();
    }
  });
});

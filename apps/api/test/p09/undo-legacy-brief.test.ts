// OWN-D8 and OWN-D11: history written while the Plan brief was an object still names its members (audit diffs and stored operations of change
// sets). An undo or redo of such a change set must not fail and must not write the old shape: `/brief/whatItIs` maps to `/brief`, the other brief
// members are dropped, a whole-object `/brief` value maps to its `whatItIs`. The history itself is never rewritten.
import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { refApp } from '../support/ref.ts';
import type { Ref as RefApp } from '../support/ref.ts';
import { makeProject } from '../support/projects.ts';

afterAll(dropTestDbs);

const REMOVED = /why|outcome|datesNote|effortNote|deadlineNote|Why it matters/;
type Diff = { path: string; before: unknown; after: unknown }[];

const briefOf = async (r: RefApp, id: string): Promise<unknown> => ((await r.db.collection('projects').findOne({ _id: id as never })) as unknown as { brief: unknown }).brief;

/** A change set that wrote the brief as text, its stored history then rewritten to the shape it had before OWN-D11. */
async function legacyChangeSet(r: RefApp, label: string): Promise<{ id: string; key: string; changeSetId: string; auditId: unknown }> {
  const p = await makeProject(r, { title: label });
  const first = await r.call('PATCH', `/projects/${p.key}`, { ifMatch: p.version, body: { brief: 'Text before.' } });
  expect(first.status, JSON.stringify(first.body)).toBe(200);
  const patch = await r.call('PATCH', `/projects/${p.key}`, { ifMatch: first.body.data.version, body: { brief: 'New text.' } });
  expect(patch.status, JSON.stringify(patch.body)).toBe(200);
  const audit = await r.db.collection('auditLog').findOne({ changeSetId: patch.body.changeSetId, entityType: 'projects' });
  if (!audit) throw new Error('no audit row');
  return { id: p.id, key: p.key, changeSetId: patch.body.changeSetId as string, auditId: audit._id };
}

describe('undo and redo of a change set written while the brief was an object (OWN-D11)', () => {
  it('OWN-D11 [api] a diff at /brief/whatItIs and an operation with an object brief undo and redo to the one text: why, outcome, notes, datesNote, effortNote and deadlineNote are dropped, nothing fails, the history is not rewritten', async () => {
    const r = await refApp({ label: 'owd11undo1' });
    try {
      const c = await legacyChangeSet(r, 'Legacy members');
      await r.db.collection('changeSets').updateOne({ _id: c.changeSetId as never }, { $set: { 'operations.0.data.brief': { whatItIs: 'New text.', why: 'Why it matters.', outcome: 'An outcome.', notes: 'Brief notes.', datesNote: 'Starts in spring.', effortNote: 'Two people.', deadlineNote: 'End of June.' } } });
      const diff: Diff = [
        { path: '/brief/whatItIs', before: 'Text before.', after: 'New text.' },
        { path: '/brief/why', before: null, after: 'Why it matters.' },
        { path: '/brief/outcome', before: null, after: 'An outcome.' },
        { path: '/brief/notes', before: null, after: 'Brief notes.' },
        { path: '/brief/datesNote', before: null, after: 'Starts in spring.' },
        { path: '/brief/effortNote', before: null, after: 'Two people.' },
        { path: '/brief/deadlineNote', before: null, after: 'End of June.' },
      ];
      await r.db.collection('auditLog').updateOne({ _id: c.auditId as never }, { $set: { diff } });
      const storedBefore = await r.db.collection('changeSets').findOne({ _id: c.changeSetId as never });
      const auditBefore = await r.db.collection('auditLog').findOne({ _id: c.auditId as never });
      expect(await briefOf(r, c.id)).toBe('New text.');

      const undone = await r.call('POST', `/changes/${c.changeSetId}/undo`, { body: {} });
      expect(undone.status, JSON.stringify(undone.body)).toBe(201);
      expect(await briefOf(r, c.id)).toBe('Text before.');
      const undoAudit = await r.db.collection('auditLog').findOne({ changeSetId: undone.body.changeSetId, entityType: 'projects' });
      expect(undoAudit?.diff).toEqual([{ path: '/brief', before: 'New text.', after: 'Text before.' }]);

      const redone = await r.call('POST', `/changes/${c.changeSetId}/redo`, { body: {} });
      expect(redone.status, JSON.stringify(redone.body)).toBe(201);
      expect(await briefOf(r, c.id)).toBe('New text.'); // the old whatItIs, as the one text
      const redoAudit = await r.db.collection('auditLog').findOne({ changeSetId: redone.body.changeSetId, entityType: 'projects' });
      expect(JSON.stringify(redoAudit?.diff)).not.toMatch(REMOVED);
      expect(JSON.stringify(await r.db.collection('projects').findOne({ _id: c.id as never }))).not.toMatch(REMOVED);

      // the old history is exactly as it was written
      expect((await r.db.collection('changeSets').findOne({ _id: c.changeSetId as never }))?.operations).toEqual(storedBefore?.operations);
      expect(await r.db.collection('auditLog').findOne({ _id: c.auditId as never })).toEqual(auditBefore);

      // the API itself takes only the text
      for (const body of [{ brief: { whatItIs: 'x' } }, { brief: { why: 'x' } }, { brief: { datesNote: 'x' } }]) {
        const current = await r.call('GET', `/projects/${c.key}`);
        const refused = await r.call('PATCH', `/projects/${c.key}`, { ifMatch: current.body.data.version, body });
        expect(refused.status, JSON.stringify(body)).toBe(422);
      }
    } finally {
      await r.close();
    }
  });

  it('OWN-D11 [api] a diff whose /brief value is a whole object undoes to its whatItIs, and a stored operation whose object brief holds only removed members redoes as no brief change', async () => {
    const r = await refApp({ label: 'owd11undo2' });
    try {
      const c = await legacyChangeSet(r, 'Whole object');
      const old = { whatItIs: 'Text before.', why: 'Old why', outcome: null, notes: null };
      const next = { whatItIs: 'New text.', why: 'Why it matters.', outcome: 'An outcome.', notes: null, datesNote: 'Starts in spring.' };
      await r.db.collection('auditLog').updateOne({ _id: c.auditId as never }, { $set: { diff: [{ path: '/brief', before: old, after: next }] } });
      await r.db.collection('changeSets').updateOne({ _id: c.changeSetId as never }, { $set: { 'operations.0.data.brief': { why: 'Only removed members.', outcome: 'x' } } });

      const undone = await r.call('POST', `/changes/${c.changeSetId}/undo`, { body: {} });
      expect(undone.status, JSON.stringify(undone.body)).toBe(201);
      expect(await briefOf(r, c.id)).toBe('Text before.');
      const undoAudit = await r.db.collection('auditLog').findOne({ changeSetId: undone.body.changeSetId, entityType: 'projects' });
      expect(JSON.stringify(undoAudit?.diff)).not.toMatch(REMOVED);

      // redo: the operation carried nothing of the new brief, so the text stays as the undo left it and nothing is written in the old shape
      const redone = await r.call('POST', `/changes/${c.changeSetId}/redo`, { body: {} });
      expect(redone.status, JSON.stringify(redone.body)).toBe(201);
      expect(await briefOf(r, c.id)).toBe('Text before.');
      expect(JSON.stringify(await r.db.collection('projects').findOne({ _id: c.id as never }))).not.toMatch(REMOVED);
    } finally {
      await r.close();
    }
  });
});

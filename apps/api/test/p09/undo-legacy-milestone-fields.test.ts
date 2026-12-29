// OWN-D37: history written while milestones had `ownerId`, `dateConfirmed`, `actualDate` and `needsMoreResourcing`, and settings had `unconfirmedNearDays`, still names them
// (audit diffs, stored operations, the whole-document `before` image of a deleted milestone). An undo or redo of such a change set must not fail and must not write a member
// back; the history itself is never rewritten. These tests rewrite the stored history of a real change set into the old shape.
import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';
import { makeProject } from '../support/projects.ts';

afterAll(dropTestDbs);

const KEYS = ['ownerId', 'dateConfirmed', 'actualDate', 'needsMoreResourcing'] as const;
const OLD = { ownerId: 'per_01JD5K8Q2M7R4T9W3XAB6C0DEG', dateConfirmed: false, actualDate: '2026-11-18', needsMoreResourcing: true };
const doc = async (r: Ref, collection: string, id: string) => r.db.collection(collection).findOne({ _id: id as never }) as Promise<Record<string, unknown> | null>;

describe('undo and redo of change sets written while milestones had an owner, a date confirmation, an actual date and a resourcing flag (OWN-D37)', () => {
  it('OWN-D37 [api] a milestone update whose diff and operation name the four members undoes and redoes without them, a change set that only changed them is refused, a deleted milestone comes back without them, the history is not rewritten', async () => {
    const r = await refApp({ label: 'owd37undo1' });
    try {
      const p = await makeProject(r, { title: 'Legacy milestone fields' });
      const made = await r.call('POST', `/projects/${p.key}/milestones`, { body: { name: 'Gate', date: '2027-03-01' } });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      const id = made.body.data.id as string;

      // an update: the old history names the date and the four members
      const patch = await r.call('PATCH', `/milestones/${id}`, { ifMatch: made.body.data.version, body: { date: '2027-03-08' } });
      expect(patch.status, JSON.stringify(patch.body)).toBe(200);
      const audit = await r.db.collection('auditLog').findOne({ changeSetId: patch.body.changeSetId, entityType: 'milestones' });
      await r.db.collection('auditLog').updateOne({ _id: audit?._id as never }, { $set: { diff: [
        { path: '/date', before: '2027-03-01', after: '2027-03-08' },
        { path: '/ownerId', before: null, after: OLD.ownerId },
        { path: '/dateConfirmed', before: true, after: false },
        { path: '/actualDate', before: null, after: OLD.actualDate },
        { path: '/needsMoreResourcing', before: false, after: true },
      ] } });
      await r.db.collection('changeSets').updateOne({ _id: patch.body.changeSetId as never }, { $set: { 'operations.0.data': { date: '2027-03-08', ...OLD } } });
      const storedBefore = await r.db.collection('changeSets').findOne({ _id: patch.body.changeSetId as never });
      const auditBefore = await r.db.collection('auditLog').findOne({ _id: audit?._id as never });

      const undone = await r.call('POST', `/changes/${patch.body.changeSetId}/undo`, { body: {} });
      expect(undone.status, `undo: ${JSON.stringify(undone.body)}`).toBe(201);
      expect(await doc(r, 'milestones', id)).toMatchObject({ date: '2027-03-01' });
      const redone = await r.call('POST', `/changes/${patch.body.changeSetId}/redo`, { body: {} });
      expect(redone.status, `redo: ${JSON.stringify(redone.body)}`).toBe(201);
      const now = await doc(r, 'milestones', id);
      expect(now).toMatchObject({ date: '2027-03-08' });
      for (const key of KEYS) expect(now, key).not.toHaveProperty(key);
      for (const change of [undone, redone]) {
        const row = await r.db.collection('auditLog').findOne({ changeSetId: change.body.changeSetId, entityType: 'milestones' });
        expect(JSON.stringify(row?.diff)).not.toMatch(/ownerId|dateConfirmed|actualDate|needsMoreResourcing/);
      }
      expect((await r.db.collection('changeSets').findOne({ _id: patch.body.changeSetId as never }))?.operations).toEqual(storedBefore?.operations);
      expect(await r.db.collection('auditLog').findOne({ _id: audit?._id as never })).toEqual(auditBefore);

      // a change set whose only change was the removed members (for example "confirm the date")
      const current = await r.call('GET', `/milestones/${id}`);
      const touch = await r.call('PATCH', `/milestones/${id}`, { ifMatch: current.body.data.version, body: { doneWhen: 'Signed' } });
      expect(touch.status, JSON.stringify(touch.body)).toBe(200);
      const touched = await r.db.collection('auditLog').findOne({ changeSetId: touch.body.changeSetId, entityType: 'milestones' });
      await r.db.collection('auditLog').updateOne({ _id: touched?._id as never }, { $set: { diff: [{ path: '/dateConfirmed', before: false, after: true }] } });
      await r.db.collection('changeSets').updateOne({ _id: touch.body.changeSetId as never }, { $set: { 'operations.0.data': { dateConfirmed: true } } });
      const refused = await r.call('POST', `/changes/${touch.body.changeSetId}/undo`, { body: {} });
      expect(refused.status, JSON.stringify(refused.body)).toBe(409);
      expect(JSON.stringify(refused.body)).toMatch(/nothing_to_undo/);

      // a deleted milestone whose whole-document before image holds the four members is restored without them
      const latest = await r.call('GET', `/milestones/${id}`);
      const removed = await r.call('DELETE', `/milestones/${id}`, { ifMatch: latest.body.data.version });
      expect(removed.status, JSON.stringify(removed.body)).toBe(200);
      expect(await doc(r, 'milestones', id)).toBeNull();
      const gone = await r.db.collection('auditLog').findOne({ changeSetId: removed.body.changeSetId, entityType: 'milestones' });
      expect(gone?.diff).toHaveLength(1);
      await r.db.collection('auditLog').updateOne({ _id: gone?._id as never }, { $set: Object.fromEntries(KEYS.map((key) => [`diff.0.before.${key}`, OLD[key]])) });
      const back = await r.call('POST', `/changes/${removed.body.changeSetId}/undo`, { body: {} });
      expect(back.status, JSON.stringify(back.body)).toBe(201);
      const restored = await doc(r, 'milestones', id);
      expect(restored).toMatchObject({ name: 'Gate', date: '2027-03-08' });
      for (const key of KEYS) expect(restored, key).not.toHaveProperty(key);
    } finally {
      await r.close();
    }
  });

  it('OWN-D37 [api] a settings change set that names unconfirmedNearDays undoes without it, and one that only changed it is refused', async () => {
    const r = await refApp({ label: 'owd37undo2' });
    try {
      const before = await r.call('GET', '/settings');
      const patch = await r.call('PATCH', '/settings', { ifMatch: before.body.data.version, body: { dependencySoonDays: 21 } });
      expect(patch.status, JSON.stringify(patch.body)).toBe(200);
      const audit = await r.db.collection('auditLog').findOne({ changeSetId: patch.body.changeSetId, entityType: 'settings' });
      const original = (audit?.diff as { path: string; before: unknown }[]).find((item) => item.path === '/dependencySoonDays')?.before;
      await r.db.collection('auditLog').updateOne({ _id: audit?._id as never }, { $set: { diff: [
        { path: '/dependencySoonDays', before: original, after: 21 },
        { path: '/unconfirmedNearDays', before: 60, after: 45 },
      ] } });
      await r.db.collection('changeSets').updateOne({ _id: patch.body.changeSetId as never }, { $set: { 'operations.0.data': { dependencySoonDays: 21, unconfirmedNearDays: 45 } } });
      const undone = await r.call('POST', `/changes/${patch.body.changeSetId}/undo`, { body: {} });
      expect(undone.status, JSON.stringify(undone.body)).toBe(201);
      const settings = await doc(r, 'settings', 'settings');
      expect(settings).toMatchObject({ dependencySoonDays: original });
      expect(settings).not.toHaveProperty('unconfirmedNearDays');

      const current = await r.call('GET', '/settings');
      const touch = await r.call('PATCH', '/settings', { ifMatch: current.body.data.version, body: { dependencySoonDays: 28 } });
      expect(touch.status, JSON.stringify(touch.body)).toBe(200);
      const touched = await r.db.collection('auditLog').findOne({ changeSetId: touch.body.changeSetId, entityType: 'settings' });
      await r.db.collection('auditLog').updateOne({ _id: touched?._id as never }, { $set: { diff: [{ path: '/unconfirmedNearDays', before: 60, after: 45 }] } });
      await r.db.collection('changeSets').updateOne({ _id: touch.body.changeSetId as never }, { $set: { 'operations.0.data': { unconfirmedNearDays: 45 } } });
      const refused = await r.call('POST', `/changes/${touch.body.changeSetId}/undo`, { body: {} });
      expect(refused.status, JSON.stringify(refused.body)).toBe(409);
      expect(JSON.stringify(refused.body)).toMatch(/nothing_to_undo/);

      // the API itself no longer takes the setting
      const again = await r.call('GET', '/settings');
      expect(again.body.data).not.toHaveProperty('unconfirmedNearDays');
      expect((await r.call('PATCH', '/settings', { ifMatch: again.body.data.version, body: { unconfirmedNearDays: 30 } })).status).toBe(422);
    } finally {
      await r.close();
    }
  });
});

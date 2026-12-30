import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { etagOf, refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';
import { makeProject } from '../support/projects.ts';

afterAll(dropTestDbs);

const person = async (r: Ref): Promise<string> => {
  const response = await r.call('POST', '/people', { body: { name: 'P owner', kind: 'team', capacity: [{ from: '2027-01-04', percent: 50 }] } });
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  return response.body.data.id;
};
const addMilestone = (r: Ref, key: string, body: Record<string, unknown>, token = false) => r.call('POST', `/projects/${key}/milestones`, { body, token });
const counts = async (r: Ref) => ({ changeSets: await r.db.collection('changeSets').countDocuments({}), feed: await r.db.collection('changeFeed').countDocuments({}), audit: await r.db.collection('auditLog').countDocuments({}) });
const doc = async (r: Ref, collection: string, id: string) => r.db.collection(collection).findOne({ _id: id as never }) as Promise<Record<string, unknown> | null>;

describe('undo and redo (R1-UNDO)', () => {
  it('P09-AC-04 [api] undo is allowed only while every touched document is at the version the change set produced; it creates a reversing change set; undoing an undo is 409 undo_blocked; a migration-channel change set is refused; redo re-submits the stored operations as a new change set', async () => {
    const r = await refApp({ label: 'p9undo' });
    try {
      const owner = await person(r);
      const p = await makeProject(r);
      const ms = await addMilestone(r, p.key, { name: 'One', date: '2027-03-01' });
      const msId = ms.body.data.id as string;

      // --- an update: a token must send its reason; the undo restores the previous values, as a new change set
      const slip = await r.call('PATCH', `/milestones/${msId}`, { token: true, ifMatch: ms.body.data.version, body: { date: '2027-04-01', reason: 'Slip to April.' } });
      expect(slip.status, JSON.stringify(slip.body)).toBe(200);
      expect(slip.body.changeSetId).toMatch(/^chs_/);
      const quiet = await counts(r);
      for (const body of [{}, { reason: 'no' }, { reason: 'x'.repeat(501) }]) {
        const refused = await r.call('POST', `/changes/${slip.body.changeSetId}/undo`, { token: true, body });
        expect(refused.status, JSON.stringify(body)).toBe(422);
      }
      expect((await r.call('POST', `/changes/${slip.body.changeSetId}/undo`, { token: true, body: {} })).body.code).toBe('reason_required');
      expect(await counts(r)).toEqual(quiet);

      const undone = await r.call('POST', `/changes/${slip.body.changeSetId}/undo`, { token: true, body: { reason: 'The slip was a mistake.' } });
      expect(undone.status, JSON.stringify(undone.body)).toBe(201);
      expect(undone.body.data).toMatchObject({ undoes: slip.body.changeSetId, undoable: false, entities: [{ entityType: 'milestones', entityId: msId, action: 'update', versionBefore: 2, versionAfter: 3 }] });
      expect(undone.body.changeSetId).toBe(undone.body.data.changeSetId);
      expect(await doc(r, 'milestones', msId)).toMatchObject({ date: '2027-03-01', version: 3 });
      expect(await doc(r, 'changeSets', undone.body.changeSetId)).toMatchObject({ undoes: slip.body.changeSetId, reason: `Undo of ${slip.body.changeSetId}: The slip was a mistake.`, channel: 'api', operations: [], redoes: null, undoneBy: null });
      expect(await doc(r, 'changeSets', slip.body.changeSetId)).toMatchObject({ undoneBy: undone.body.changeSetId, redoneBy: null });
      expect(await doc(r, 'changeFeed', (await doc(r, 'changeSets', undone.body.changeSetId))?.seq as string)).toMatchObject({ undoes: slip.body.changeSetId, reason: `Undo of ${slip.body.changeSetId}: The slip was a mistake.` });
      const audit = await r.db.collection('auditLog').findOne({ changeSetId: undone.body.changeSetId, entityId: msId });
      expect(audit).toMatchObject({ action: 'update', versionAfter: 3, diff: [{ path: '/date', before: '2027-04-01', after: '2027-03-01' }] });

      // an undo is not itself undone; the original cannot be undone twice
      const undoOfUndo = await r.call('POST', `/changes/${undone.body.changeSetId}/undo`, { token: true, body: { reason: 'Undo the undo.' } });
      expect(undoOfUndo.status).toBe(409);
      expect(undoOfUndo.body).toMatchObject({ code: 'undo_blocked', reason: 'is_undo' });
      const twice = await r.call('POST', `/changes/${slip.body.changeSetId}/undo`, { token: true, body: { reason: 'Again.' } });
      expect(twice.body).toMatchObject({ code: 'undo_blocked', reason: 'already_undone' });
      expect((await r.call('POST', '/changes/chs_01JD5K8Q2M7R4T9W3XAB6C0DEF/undo', { token: true, body: { reason: 'Nothing there.' } })).status).toBe(404);

      // --- redo: re-submits the stored operations as a new change set; a session needs no reason
      const redone = await r.call('POST', `/changes/${slip.body.changeSetId}/redo`, { body: {} });
      expect(redone.status, JSON.stringify(redone.body)).toBe(201);
      expect(redone.body.data).toMatchObject({ redoes: slip.body.changeSetId, undoable: true });
      expect(await doc(r, 'milestones', msId)).toMatchObject({ date: '2027-04-01', version: 4 });
      expect(await doc(r, 'changeSets', redone.body.changeSetId)).toMatchObject({ redoes: slip.body.changeSetId, reason: `Redo of ${slip.body.changeSetId}`, channel: 'ui' });
      expect(await doc(r, 'changeSets', slip.body.changeSetId)).toMatchObject({ undoneBy: undone.body.changeSetId, redoneBy: redone.body.changeSetId });
      expect((await r.call('POST', `/changes/${slip.body.changeSetId}/redo`, { body: {} })).body).toMatchObject({ code: 'redo_blocked', reason: 'already_redone' });
      expect((await r.call('POST', `/changes/${redone.body.changeSetId}/redo`, { body: {} })).body).toMatchObject({ code: 'redo_blocked', reason: 'not_undone' });
      // a redo is an ordinary change set: it can be undone
      expect((await r.call('POST', `/changes/${redone.body.changeSetId}/undo`, { body: {} })).status).toBe(201);
      expect(await doc(r, 'milestones', msId)).toMatchObject({ date: '2027-03-01', version: 5 });

      // --- a later change blocks the undo (and the redo), naming the document; nothing is written
      const first = await r.call('PATCH', `/milestones/${msId}`, { ifMatch: 5, body: { name: 'Two' } });
      const second = await r.call('PATCH', `/milestones/${msId}`, { ifMatch: 6, body: { name: 'Three' } });
      expect([first.status, second.status]).toEqual([200, 200]);
      const before = await counts(r);
      const blocked = await r.call('POST', `/changes/${first.body.changeSetId}/undo`, { body: {} });
      expect(blocked.status).toBe(409);
      expect(blocked.body.code).toBe('undo_blocked');
      expect(blocked.body.blockers).toEqual([{ entityType: 'milestones', entityId: msId, producedVersion: 6, currentVersion: 7 }]);
      expect(await counts(r)).toEqual(before);
      // the second goes first. (End-to-end F-14: the first is then no longer blocked, because the only later change came with its undo; that leg is in
      // own/end-to-end-fixes.test.ts. Here the second is redone before the first is tried, and a redo is a real later change: it still blocks.)
      expect((await r.call('POST', `/changes/${second.body.changeSetId}/undo`, { body: {} })).status).toBe(201);
      expect(await doc(r, 'milestones', msId)).toMatchObject({ name: 'Two', version: 8 });
      // the redo of the second finds the document where its undo left it (version 8)
      const redoSecond = await r.call('POST', `/changes/${second.body.changeSetId}/redo`, { body: {} });
      expect(redoSecond.status, JSON.stringify(redoSecond.body)).toBe(201);
      expect(await doc(r, 'milestones', msId)).toMatchObject({ name: 'Three', version: 9 });
      const stillBlocked = await r.call('POST', `/changes/${first.body.changeSetId}/undo`, { body: {} });
      expect(stillBlocked.body.blockers).toEqual([{ entityType: 'milestones', entityId: msId, producedVersion: 6, currentVersion: 9 }]);
      // a redo is refused when the same field was changed after the undo (another field does not matter, owner 2026-12-30: undo-other-fields.test.ts)
      const third = await r.call('PATCH', `/milestones/${msId}`, { ifMatch: 9, body: { name: 'Four' } });
      expect((await r.call('POST', `/changes/${third.body.changeSetId}/undo`, { body: {} })).status).toBe(201); // version 11
      expect((await r.call('PATCH', `/milestones/${msId}`, { ifMatch: 11, body: { name: 'Five' } })).status).toBe(200);
      const staleRedo = await r.call('POST', `/changes/${third.body.changeSetId}/redo`, { body: {} });
      expect(staleRedo.status).toBe(409);
      expect(staleRedo.body.code).toBe('redo_blocked');
      expect(staleRedo.body.blockers).toEqual([{ entityType: 'milestones', entityId: msId, producedVersion: 11, currentVersion: 12 }]);

      // --- a created child is deleted by the undo; the counter is worked out again (OWN-D85); a redo creates anew
      const made = await addMilestone(r, p.key, { name: 'Made' }, true); // a token without a reason
      expect(made.status).toBe(422);
      const made2 = await r.call('POST', `/projects/${p.key}/milestones`, { token: true, body: { name: 'Made', reason: 'Add the milestone.' } });
      expect(made2.status, JSON.stringify(made2.body)).toBe(201);
      expect(made2.body.data.number).toBe(2);
      const madeUndo = await r.call('POST', `/changes/${made2.body.changeSetId}/undo`, { token: true, body: { reason: 'Not needed.' } });
      expect(madeUndo.status, JSON.stringify(madeUndo.body)).toBe(201);
      expect(await doc(r, 'milestones', made2.body.data.id)).toBeNull();
      expect(await doc(r, 'projects', p.id)).toMatchObject({ nextMilestoneNumber: 2 });
      const madeRedo = await r.call('POST', `/changes/${made2.body.changeSetId}/redo`, { token: true, body: { reason: 'Needed after all.' } });
      expect(madeRedo.status, JSON.stringify(madeRedo.body)).toBe(201);
      const created = (madeRedo.body.data.entities as { entityType: string; entityId: string; action: string }[]).find((entity) => entity.entityType === 'milestones');
      expect(created).toMatchObject({ action: 'create' });
      expect(created?.entityId).not.toBe(made2.body.data.id); // a fresh id
      expect(await doc(r, 'milestones', created?.entityId as string)).toMatchObject({ number: 2, name: 'Made' });
      expect(await doc(r, 'projects', p.id)).toMatchObject({ nextMilestoneNumber: 3 });

      // --- a document outside the change set refers to what the undo would delete: blocked, naming the referrer
      const target = await addMilestone(r, p.key, { name: 'Target' });
      const task = await r.call('POST', `/projects/${p.key}/tasks`, { body: { name: 'Later task', milestoneId: target.body.data.id, effortDays: 2 } });
      expect(task.status, JSON.stringify(task.body)).toBe(201);
      const refused = await r.call('POST', `/changes/${target.body.changeSetId}/undo`, { body: {} });
      expect(refused.status).toBe(409);
      expect(refused.body.blockers).toEqual([{ entityType: 'milestones', entityId: target.body.data.id, referencedBy: [{ entityType: 'tasks', id: task.body.data.id }] }]);
      expect(await doc(r, 'milestones', target.body.data.id)).not.toBeNull();

      // --- a deleted child comes back with its id, its fields, its creation stamps and the version after the deleted one
      const keep = (await r.call('GET', `/tasks/${task.body.data.id}`)).body.data;
      const removed = await r.call('DELETE', `/tasks/${task.body.data.id}`, { token: true, ifMatch: keep.version, query: { reason: 'Drop the task.' } });
      expect(removed.status, JSON.stringify(removed.body)).toBe(200);
      expect((await r.call('GET', `/tasks/${task.body.data.id}`)).status).toBe(404);
      const restored = await r.call('POST', `/changes/${removed.body.changeSetId}/undo`, { token: true, body: { reason: 'Keep the task.' } });
      expect(restored.status, JSON.stringify(restored.body)).toBe(201);
      expect(restored.body.data.entities).toEqual([expect.objectContaining({ entityType: 'tasks', entityId: task.body.data.id, action: 'create', versionBefore: null, versionAfter: keep.version + 1 })]);
      const back = (await r.call('GET', `/tasks/${task.body.data.id}`)).body.data;
      expect(back).toMatchObject({ ...keep, version: keep.version + 1, updatedAt: expect.any(String) });
      expect(back.createdAt).toBe(keep.createdAt);
      expect(back.createdBy).toBe(keep.createdBy);

      // --- a created project is soft-deleted by the undo (its rank stays as stored, OWN-D24); the tempId chain goes with it
      const chain = await r.call('POST', '/changes', {
        token: true,
        body: {
          reason: 'Chain create.',
          operations: [
            { op: 'create', entity: 'projects', tempId: 'p', data: { key: 'chain-one', title: 'Chain One', rank: 1 } },
            { op: 'create', entity: 'milestones', tempId: 'm', data: { projectId: '@p', name: 'M' } },
            { op: 'create', entity: 'tasks', tempId: 't', data: { projectId: '@p', name: 'T', milestoneId: '@m', effortDays: 2 } },
            { op: 'create', entity: 'projects', tempId: 'q', data: { key: 'chain-two', title: 'Chain Two' } },
            { op: 'create', entity: 'assignments', tempId: 'a', data: { projectId: '@p', personId: owner, allocationPercent: 50 } },
            { op: 'create', entity: 'dependencies', tempId: 'd', data: { projectId: '@p', milestoneId: '@m', type: 'project', title: 'Needs chain two', target: { projectId: '@q' } } },
          ],
        },
        key: 'chain-undo',
      });
      expect(chain.status, JSON.stringify(chain.body)).toBe(201);
      expect(chain.body.data.undoable).toBe(true);
      const ids = chain.body.data.idMap as Record<string, string>;
      expect((await doc(r, 'projects', ids.p as string))?.rank).toBe(1);
      const wiped = await r.call('POST', `/changes/${chain.body.changeSetId}/undo`, { token: true, body: { reason: 'Chain was a test.' }, key: 'chain-undo-1' });
      expect(wiped.status, JSON.stringify(wiped.body)).toBe(201);
      for (const [collection, id] of [['milestones', ids.m], ['tasks', ids.t], ['assignments', ids.a], ['dependencies', ids.d]] as const) expect(await doc(r, collection, id as string), collection).toBeNull();
      expect(await doc(r, 'projects', ids.p as string)).toMatchObject({ rank: 1, deletedPreviousRank: null });
      expect((await doc(r, 'projects', ids.p as string))?.deletedAt).toBeInstanceOf(Date);
      expect((await doc(r, 'projects', ids.q as string))?.deletedAt).toBeInstanceOf(Date);
      expect(await r.db.collection('projects').countDocuments({ rank: { $ne: null }, deletedAt: null })).toBe(0); // no live project holds a rank
      // the replay of the same undo (same key) returns the stored response and writes nothing more
      const afterWipe = await counts(r);
      const replay = await r.call('POST', `/changes/${chain.body.changeSetId}/undo`, { token: true, body: { reason: 'Chain was a test.' }, key: 'chain-undo-1' });
      expect(replay.status).toBe(201);
      expect(replay.headers['idempotent-replayed']).toBe('true');
      expect(await counts(r)).toEqual(afterWipe);
      // the created projects come out of the trash with their ids and keys, their children are made anew (owner 2026-12-30)
      const redoChain = await r.call('POST', `/changes/${chain.body.changeSetId}/redo`, { token: true, body: { reason: 'Chain again.' } });
      expect(redoChain.status, JSON.stringify(redoChain.body)).toBe(201);
      for (const id of [ids.p, ids.q]) expect(await doc(r, 'projects', id as string)).toMatchObject({ deletedAt: null, version: 3 });
      expect(await doc(r, 'projects', ids.p as string)).toMatchObject({ key: 'chain-one', rank: 1, nextMilestoneNumber: 2 });
      expect(await r.db.collection('dependencies').countDocuments({ projectId: ids.p as string, 'target.projectId': ids.q as string })).toBe(1);
      expect(await r.db.collection('projects').countDocuments({ key: { $in: ['chain-one', 'chain-two'] } })).toBe(2);

      // --- a migration-channel change set is refused by the public undo
      const migration = { access: { ...(await import('../../src/services/system-context.ts')).systemPrincipal('migration').access }, actor: (await import('../../src/services/system-context.ts')).systemPrincipal('migration').actor, channel: 'migration' as const, requestId: 'req_p9_migration' };
      const imported = await r.services.changes.apply(migration, { operations: [{ op: 'create', entity: 'goals', data: { name: 'Imported goal', color: '#2A78D6', sortOrder: 0 } }], reason: 'Migration stage.' });
      const refusedMigration = await r.call('POST', `/changes/${imported.changeSetId}/undo`, { body: {} });
      expect(refusedMigration.status).toBe(409);
      expect(refusedMigration.body).toMatchObject({ code: 'undo_blocked', reason: 'migration_channel' });
      expect(await r.db.collection('goals').countDocuments({ name: 'Imported goal' })).toBe(1);

      // the etag of a plain read is untouched by all this (a smoke check that the undo wrote through the one path)
      expect(etagOf((await r.call('GET', `/tasks/${task.body.data.id}`)).headers)).toBe(keep.version + 1);
    } finally {
      await r.close();
    }
  }, 120_000);
});

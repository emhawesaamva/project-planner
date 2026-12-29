import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { deleteRestoreLeg } from '../p12/mcp-legs.ts';
import { etagOf } from '../support/ref.ts';
import { fixtureApp, fixtureId, ranks } from '../support/projects.ts';

afterAll(dropTestDbs);

describe('delete and restore', () => {
  it('P03-AC-08 [api] projects.delete and restore: open to the token with a mandatory reason; delete keeps the rank (OWN-D24); restore takes an optional rank and needs no If-Match; deleted projects are excluded unless includeDeleted', async () => {
    await deleteRestoreLeg(); // the MCP leg carried by P12c (Part 12 section 5)
    const r = await fixtureApp('p3del');
    try {
      const gamma = fixtureId('gamma-hand-over');
      const version = etagOf((await r.call('GET', `/projects/${gamma}`)).headers);
      expect(await ranks(r)).toContain('gamma-hand-over:2');

      // a token needs a reason (Z13): none, or a short one, writes nothing
      const noReason = await r.call('DELETE', `/projects/${gamma}`, { token: true, ifMatch: version });
      expect(noReason.status).toBe(422);
      expect(noReason.body.code).toBe('reason_required');
      expect((await r.call('DELETE', `/projects/${gamma}`, { token: true, ifMatch: version, query: { reason: 'no' } })).body.code).toBe('reason_required');
      expect(await r.db.collection('projects').countDocuments({ deletedAt: { $ne: null } })).toBe(0);
      // the If-Match is required, and a stale one is a conflict
      expect((await r.call('DELETE', `/projects/${gamma}`, { token: true, query: { reason: 'Removing Gamma.' } })).status).toBe(428);
      expect((await r.call('DELETE', `/projects/${gamma}`, { token: true, ifMatch: version + 7, query: { reason: 'Removing Gamma.' } })).status).toBe(409);

      // an earlier change set that touches Gamma's milestone (its undo is judged while Gamma is deleted, below)
      const gammaMilestone = (await r.db.collection('milestones').findOne({ projectId: gamma as never })) as unknown as { _id: string; version: number };
      const slip = await r.call('PATCH', `/milestones/${gammaMilestone._id}`, { token: true, ifMatch: gammaMilestone.version, body: { name: 'Renamed before the delete', reason: 'Rename before the delete.' } });
      expect(slip.status, JSON.stringify(slip.body)).toBe(200);

      const seeded = await ranks(r);
      // the token deletes Gamma (rank 2): its rank stays as stored and nothing else is renumbered (OWN-D24)
      const deleted = await r.call('DELETE', `/projects/${gamma}`, { token: true, ifMatch: version, query: { reason: 'Removing Gamma.' } });
      expect(deleted.status, JSON.stringify(deleted.body)).toBe(200);
      expect(deleted.body.data).toEqual({ id: gamma, deleted: true });
      expect(deleted.body.changeSetId).toEqual(expect.any(String));
      expect(await ranks(r)).toEqual(seeded);
      expect(await r.db.collection('projects').findOne({ _id: gamma as never })).toMatchObject({ rank: 2, deletedPreviousRank: null });
      expect(await r.db.collection('auditLog').findOne({ entityType: 'projects', entityId: gamma, action: 'delete' })).toMatchObject({ reason: 'Removing Gamma.', channel: 'api' });

      // deleted projects are excluded unless includeDeleted; a deleted project is 404 by id and key unless asked for
      const keysOf = async (query: Record<string, string>) => ((await r.call('GET', '/projects', { query })).body.data as { key: string }[]).map((row) => row.key);
      expect(await keysOf({})).not.toContain('gamma-hand-over');
      expect(await keysOf({ includeDeleted: 'true' })).toContain('gamma-hand-over');
      expect((await r.call('GET', `/projects/${gamma}`)).status).toBe(404);
      expect((await r.call('GET', `/projects/${gamma}`, { query: { includeDeleted: 'true' } })).body.data.deletedAt).toEqual(expect.any(String));
      // the children are read-only while the project is deleted (DM-207): no attachment can be added
      expect((await r.call('POST', `/projects/${gamma}/attachments`, { body: { title: 'Late', url: 'https://example.test/x', kind: 'link' } })).status).toBe(404);
      const viaChanges = await r.call('POST', '/changes', { body: { operations: [{ op: 'create', entity: 'attachments', data: { projectId: gamma, title: 'Late', url: 'https://example.test/x', kind: 'link' } }] } });
      expect(viaChanges.status).toBe(422);
      // it cannot be deleted twice, nor edited
      expect((await r.call('PATCH', `/projects/${gamma}`, { ifMatch: 3, body: { title: 'Edited' } })).status).toBe(404);

      // the undo leg (R1-UNDO, DM-542, ruling Q5): an earlier change set that touched Gamma's milestone cannot be undone while Gamma is deleted
      const blockedUndo = await r.call('POST', `/changes/${slip.body.changeSetId}/undo`, { token: true, body: { reason: 'Undo the rename.' } });
      expect(blockedUndo.status).toBe(409);
      expect(blockedUndo.body.code).toBe('undo_blocked');
      expect(blockedUndo.body.blockers).toEqual([expect.objectContaining({ entityType: 'projects', entityId: gamma })]);
      expect(blockedUndo.body.detail).toMatch(/Restore the project first/);
      // changes.undo of the delete itself brings Gamma back as it was
      const undone = await r.call('POST', `/changes/${deleted.body.changeSetId}/undo`, { token: true, body: { reason: 'Gamma was still needed.' } });
      expect(undone.status, JSON.stringify(undone.body)).toBe(201);
      expect(undone.body.data).toMatchObject({ undoes: deleted.body.changeSetId, undoable: false });
      expect(await ranks(r)).toEqual(seeded);
      expect(await r.db.collection('projects').findOne({ _id: gamma as never })).toMatchObject({ deletedAt: null, deletedPreviousRank: null, rank: 2 });
      expect((await r.call('GET', `/projects/${gamma}`)).status).toBe(200);
      // the redo repeats the delete, so the restore below meets the same state as without the undo
      const redone = await r.call('POST', `/changes/${deleted.body.changeSetId}/redo`, { token: true, body: { reason: 'Gamma goes after all.' } });
      expect(redone.status, JSON.stringify(redone.body)).toBe(201);
      expect(await ranks(r)).toEqual(seeded);

      // restore: a token needs a reason, no If-Match; the project keeps the rank it held (2) unless one is given
      const restoreNoReason = await r.call('POST', `/projects/${gamma}/restore`, { token: true, body: {} });
      expect(restoreNoReason.status).toBe(422);
      expect(restoreNoReason.body.code).toBe('reason_required');
      const restored = await r.call('POST', `/projects/${gamma}/restore`, { token: true, body: { reason: 'Deleted by mistake.' } });
      expect(restored.status, JSON.stringify(restored.body)).toBe(200);
      expect(restored.body.data).toMatchObject({ key: 'gamma-hand-over', rank: 2, deletedAt: null });
      expect(await ranks(r)).toEqual(seeded);
      expect(await r.db.collection('projects').findOne({ _id: gamma as never })).toMatchObject({ deletedPreviousRank: null });
      expect(await r.db.collection('auditLog').findOne({ entityType: 'projects', entityId: gamma, action: 'restore', changeSetId: restored.body.changeSetId })).toMatchObject({ reason: 'Deleted by mistake.' });
      // a project that is not deleted cannot be restored (404, API-173)
      expect((await r.call('POST', `/projects/${gamma}/restore`, { body: {} })).status).toBe(404);

      // restore at a given rank: the number is stored as sent, whatever it is (not unique, no position check)
      const again = await r.call('DELETE', `/projects/${gamma}`, { ifMatch: etagOf(restored.headers), query: { reason: 'Second removal.' } });
      expect(again.status).toBe(200);
      const atFive = await r.call('POST', `/projects/${gamma}/restore`, { body: { rank: 5, reason: 'Back at five.' } });
      expect(atFive.body.data.rank).toBe(5);
      expect(await ranks(r)).toContain('gamma-hand-over:5');
      await r.call('DELETE', `/projects/${gamma}`, { ifMatch: etagOf(atFive.headers), query: { reason: 'Third removal.' } });
      expect((await r.call('POST', `/projects/${gamma}/restore`, { body: { rank: 40, reason: 'Far away.' } })).body.data.rank).toBe(40);
    } finally {
      await r.close();
    }
  }, 60_000);
});

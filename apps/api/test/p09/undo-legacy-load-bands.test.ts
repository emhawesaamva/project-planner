// OWN-D72: history written while `settings.loadBands` held four thresholds still names four (audit diffs and stored operations). Undo and redo of such a change set map them to
// five with the rule of migration 0023, so the strict stored and patch schemas accept the result; the history itself is not rewritten.
import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { refApp } from '../support/ref.ts';

afterAll(dropTestDbs);

describe('undo and redo of a settings change set written with four load thresholds (OWN-D72)', () => {
  it('OWN-D72 [api] an old change from the default to a customised four undoes to the new default and redoes to the customised list with one threshold added', async () => {
    const r = await refApp({ label: 'owd72undo' });
    try {
      const bands = async (): Promise<unknown> => (await r.db.collection('settings').findOne({ _id: 'settings' as never }))?.loadBands;
      const before = await r.call('GET', '/settings');
      const patch = await r.call('PATCH', '/settings', { ifMatch: before.body.data.version, body: { loadBands: [0.8, 0.9, 1, 1.2, 1.4] } }); // what 0023 makes of the old four below
      expect(patch.status, JSON.stringify(patch.body)).toBe(200);
      const diff = [{ path: '/loadBands', before: [0.75, 1, 1.25, 1.5], after: [0.8, 1, 1.2, 1.4] }];
      const audit = { changeSetId: patch.body.changeSetId, entityType: 'settings' };
      expect((await r.db.collection('auditLog').updateOne(audit, { $set: { diff } })).matchedCount).toBe(1);
      await r.db.collection('changeSets').updateOne({ _id: patch.body.changeSetId as never }, { $set: { 'operations.0.data': { loadBands: [0.8, 1, 1.2, 1.4] } } });

      const undone = await r.call('POST', `/changes/${patch.body.changeSetId}/undo`, { body: {} });
      expect(undone.status, JSON.stringify(undone.body)).toBe(201);
      expect(await bands()).toEqual([0.75, 0.9, 1.1, 1.3, 1.5]);
      const redone = await r.call('POST', `/changes/${patch.body.changeSetId}/redo`, { body: {} });
      expect(redone.status, JSON.stringify(redone.body)).toBe(201);
      expect(await bands()).toEqual([0.8, 0.9, 1, 1.2, 1.4]);
      expect((await r.db.collection('auditLog').findOne(audit))?.diff).toEqual(diff); // the history is not rewritten
    } finally {
      await r.close();
    }
  });
});

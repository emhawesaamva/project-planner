// OWN-D15: history written while the setting was `appTitle` names `/appTitle` (audit diffs and stored operations of settings change sets). An undo or redo of such a change set maps it to
// `/installationName` with migration 0013's value rule (an old built-in name is null), never writes `appTitle`, and never rewrites the history.
import { afterAll, describe, expect, it } from 'vitest';
import { LEGACY_APP_TITLE_SAMPLE } from '@pp/schema';
import { dropTestDbs } from '../support/testdb.ts';
import { refApp } from '../support/ref.ts';
import type { Ref as RefApp } from '../support/ref.ts';

afterAll(dropTestDbs);

const OLD_DEFAULT = LEGACY_APP_TITLE_SAMPLE;
const settingsDoc = async (r: RefApp): Promise<Record<string, unknown>> => (await r.db.collection('settings').findOne({ _id: 'settings' as never })) as unknown as Record<string, unknown>;

/** A settings change set made with the current field, its stored history then rewritten to the shape it had when the field was `appTitle`. */
async function legacySettingsChange(r: RefApp, from: string | null, to: string, legacy: { before: string; after: string; op: string }): Promise<{ changeSetId: string; auditId: unknown }> {
  const current = await r.call('GET', '/settings');
  const prepared = await r.call('PATCH', '/settings', { ifMatch: current.body.data.version, body: { installationName: from } });
  expect(prepared.status, JSON.stringify(prepared.body)).toBe(200);
  const patch = await r.call('PATCH', '/settings', { ifMatch: prepared.body.data.version, body: { installationName: to } });
  expect(patch.status, JSON.stringify(patch.body)).toBe(200);
  const audit = await r.db.collection('auditLog').findOne({ changeSetId: patch.body.changeSetId, entityType: 'settings' });
  if (!audit) throw new Error('no audit row');
  await r.db.collection('auditLog').updateOne({ _id: audit._id }, { $set: { diff: [{ path: '/appTitle', before: legacy.before, after: legacy.after }] } });
  await r.db.collection('changeSets').updateOne({ _id: patch.body.changeSetId as never }, { $set: { 'operations.0.data': { appTitle: legacy.op } } });
  return { changeSetId: patch.body.changeSetId as string, auditId: audit._id };
}

describe('undo and redo of a settings change set written while the setting was appTitle (OWN-D15)', () => {
  it('OWN-D15 [api] a diff at /appTitle and an operation with appTitle undo and redo as installationName, an old built-in name maps to null, appTitle is never written and the history is not rewritten', async () => {
    const r = await refApp({ label: 'owd15undo1' });
    try {
      const c = await legacySettingsChange(r, 'Example Team', 'Second Team', { before: 'Example Team', after: 'Second Team', op: 'Second Team' });
      const storedBefore = await r.db.collection('changeSets').findOne({ _id: c.changeSetId as never });
      const auditBefore = await r.db.collection('auditLog').findOne({ _id: c.auditId as never });
      expect((await settingsDoc(r)).installationName).toBe('Second Team');

      const undone = await r.call('POST', `/changes/${c.changeSetId}/undo`, { body: {} });
      expect(undone.status, JSON.stringify(undone.body)).toBe(201);
      expect((await settingsDoc(r)).installationName).toBe('Example Team');
      const undoAudit = await r.db.collection('auditLog').findOne({ changeSetId: undone.body.changeSetId, entityType: 'settings' });
      expect(undoAudit?.diff).toEqual([{ path: '/installationName', before: 'Second Team', after: 'Example Team' }]);

      const redone = await r.call('POST', `/changes/${c.changeSetId}/redo`, { body: {} });
      expect(redone.status, JSON.stringify(redone.body)).toBe(201);
      expect((await settingsDoc(r)).installationName).toBe('Second Team');
      expect('appTitle' in (await settingsDoc(r))).toBe(false);
      expect(JSON.stringify(await r.db.collection('auditLog').find({ changeSetId: redone.body.changeSetId }).toArray())).not.toMatch(/appTitle/);

      // the old history is exactly as it was written
      expect((await r.db.collection('changeSets').findOne({ _id: c.changeSetId as never }))?.operations).toEqual(storedBefore?.operations);
      expect(await r.db.collection('auditLog').findOne({ _id: c.auditId as never })).toEqual(auditBefore);

      // a built-in name before the change undoes to null; one in the operation redoes as null
      const d = await legacySettingsChange(r, 'Example Team', 'Third Team', { before: OLD_DEFAULT, after: 'Third Team', op: OLD_DEFAULT });
      const undoneD = await r.call('POST', `/changes/${d.changeSetId}/undo`, { body: {} });
      expect(undoneD.status, JSON.stringify(undoneD.body)).toBe(201);
      expect((await settingsDoc(r)).installationName).toBeNull();
      const redoneD = await r.call('POST', `/changes/${d.changeSetId}/redo`, { body: {} });
      expect(redoneD.status, JSON.stringify(redoneD.body)).toBe(201);
      expect((await settingsDoc(r)).installationName).toBeNull();
      expect('appTitle' in (await settingsDoc(r))).toBe(false);

      // the API itself takes only installationName
      const current = await r.call('GET', '/settings');
      const refused = await r.call('PATCH', '/settings', { ifMatch: current.body.data.version, body: { appTitle: 'x' } });
      expect(refused.status).toBe(422);
    } finally {
      await r.close();
    }
  });
});

import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { refApp } from '../support/ref.ts';

afterAll(dropTestDbs);

describe('people.reorder from the token', () => {
  it('REL-AC-18 [api] the token may reorder people: people.reorder with the token and a reason is 200, writes settings.peopleOrder in one change set, and people.list returns the new order; no session is needed', async () => {
    const r = await refApp({ label: 'reorder' });
    try {
      const ids: string[] = [];
      for (const name of ['Avery', 'Blake', 'Casey']) ids.push((await r.call('POST', '/people', { body: { name, kind: 'team' } })).body.data.id);
      const order = [ids[2], ids[0], ids[1]];
      const before = await r.db.collection('changeSets').countDocuments({});
      const response = await r.call('POST', '/people/reorder', { token: true, body: { personIds: order, reason: 'Order for the planning review.' } });
      expect(response.status).toBe(200);
      expect(response.body.data).toEqual({ peopleOrder: order });
      expect(await r.db.collection('changeSets').countDocuments({})).toBe(before + 1);
      const changeSet = await r.db.collection('changeSets').findOne({ _id: response.body.changeSetId });
      expect(changeSet).toMatchObject({ channel: 'api', reason: 'Order for the planning review.' });
      expect(changeSet?.entities).toEqual([expect.objectContaining({ entityType: 'settings', entityId: 'settings', action: 'update' })]);
      expect((await r.db.collection('settings').findOne({ _id: 'settings' as never }))?.peopleOrder).toEqual(order);
      expect((await r.call('GET', '/people', { token: true })).body.data.map((row: { id: string }) => row.id)).toEqual(order);
      // a token write without a reason writes nothing (REL-AC-08)
      const refused = await r.call('POST', '/people/reorder', { token: true, body: { personIds: ids } });
      expect(refused.status).toBe(422);
      expect(refused.body.code).toBe('reason_required');
      expect((await r.db.collection('settings').findOne({ _id: 'settings' as never }))?.peopleOrder).toEqual(order);
    } finally {
      await r.close();
    }
  });
});

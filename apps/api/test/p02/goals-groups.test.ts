import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { refApp } from '../support/ref.ts';
import { projectDoc } from '../support/project-doc.ts';

afterAll(dropTestDbs);

describe('goals and groups', () => {
  it('P02-AC-07 [api] goals and groups: unique names (409 duplicate with goal.name_duplicate / group.name_duplicate), reorder permutation, archive, delete is in_use while a project (including closed) references them', async () => {
    const r = await refApp({ label: 'goals' });
    try {
      const goal = async (name: string) => {
        const response = await r.call('POST', '/goals', { body: { name, color: '#2a6f97' } });
        expect(response.status, JSON.stringify(response.body)).toBe(201);
        return response.body.data as { id: string; version: number; sortOrder: number };
      };
      const a = await goal('Reliability');
      const b = await goal('Growth');
      const c = await goal('Cost');
      // sortOrder defaults to last
      expect([a.sortOrder, b.sortOrder, c.sortOrder]).toEqual([0, 1, 2]);
      const dupGoal = await r.call('POST', '/goals', { body: { name: 'reliability', color: '#2a6f97' } });
      expect(dupGoal.status).toBe(409);
      expect(dupGoal.body.code).toBe('duplicate');
      expect(dupGoal.body.errors[0]).toMatchObject({ code: 'goal.name_duplicate' });
      expect((await r.call('PATCH', `/goals/${b.id}`, { ifMatch: b.version, body: { name: 'RELIABILITY' } })).body.errors[0]).toMatchObject({ code: 'goal.name_duplicate' });

      // reorder: a permutation of every goal, anything else is 422; sortOrder is rewritten
      for (const bad of [[a.id, b.id], [a.id, b.id, b.id], [a.id, b.id, c.id, 'gol_01JD5K8Q2M7R4T9W3XAB6C0DEF']]) {
        expect((await r.call('POST', '/goals/reorder', { body: { goalIds: bad } })).status).toBe(422);
      }
      const reordered = await r.call('POST', '/goals/reorder', { body: { goalIds: [c.id, a.id, b.id] } });
      expect(reordered.status).toBe(200);
      expect(reordered.body.data.map((row: { id: string; sortOrder: number }) => [row.id, row.sortOrder])).toEqual([[c.id, 0], [a.id, 1], [b.id, 2]]);
      expect((await r.call('GET', '/goals')).body.data.map((row: { name: string }) => row.name)).toEqual(['Cost', 'Reliability', 'Growth']);

      // archive hides nothing from the list but is filterable
      const current = (await r.call('GET', `/goals/${b.id}`)).body.data as { version: number };
      const archived = await r.call('PATCH', `/goals/${b.id}`, { ifMatch: current.version, body: { archived: true } });
      expect(archived.status, JSON.stringify(archived.body)).toBe(200);
      expect(archived.body.data.archived).toBe(true);
      expect((await r.call('GET', '/goals', { query: { archived: 'false' } })).body.data.map((row: { name: string }) => row.name)).toEqual(['Cost', 'Reliability']);

      // delete is in_use while any project that is not deleted lists the goal, closed ones included (UC-26, OWN-D63: a deleted project no longer holds it;
      // `apps/api/test/own/journeys-writes.test.ts` covers that side)
      await r.db.collection('projects').insertOne(projectDoc('prj_01JD5K8Q2M7R4T9W3XAB6C0DE1', { title: 'Closed one', lifecycle: 'complete', goalIds: [a.id], closure: { date: '2026-11-01', outcome: '', kind: 'complete', previousRank: null } }) as never);
      const inUse = await r.call('DELETE', `/goals/${a.id}`, { ifMatch: (await r.call('GET', `/goals/${a.id}`)).body.data.version });
      expect(inUse.status).toBe(409);
      expect(inUse.body.code).toBe('in_use');
      expect(JSON.stringify(inUse.body)).toContain('prj_01JD5K8Q2M7R4T9W3XAB6C0DE1');
      const free = await r.call('DELETE', `/goals/${c.id}`, { ifMatch: (await r.call('GET', `/goals/${c.id}`)).body.data.version });
      expect(free.status).toBe(200);
      expect(free.body.data).toEqual({ id: c.id, deleted: true });
      expect((await r.call('GET', `/goals/${c.id}`)).status).toBe(404);
      expect(await r.db.collection('auditLog').countDocuments({ entityType: 'goals', entityId: c.id, action: 'delete' })).toBe(1);

      // groups: the same rules
      const group = async (name: string) => (await r.call('POST', '/groups', { body: { name } })).body.data as { id: string; version: number };
      const g1 = await group('Platform');
      const g2 = await group('Data');
      const dupGroup = await r.call('POST', '/groups', { body: { name: 'platform' } });
      expect(dupGroup.status).toBe(409);
      expect(dupGroup.body.errors[0]).toMatchObject({ code: 'group.name_duplicate' });
      expect((await r.call('PATCH', `/groups/${g2.id}`, { ifMatch: g2.version, body: { archived: true, description: 'Merged away' } })).body.data).toMatchObject({ archived: true, description: 'Merged away' });
      await r.db.collection('projects').insertOne(projectDoc('prj_01JD5K8Q2M7R4T9W3XAB6C0DE2', { title: 'Uses group', lifecycle: 'active', groupId: g1.id }) as never);
      const groupInUse = await r.call('DELETE', `/groups/${g1.id}`, { ifMatch: g1.version });
      expect(groupInUse.status).toBe(409);
      expect(groupInUse.body.code).toBe('in_use');
      expect((await r.call('DELETE', `/groups/${g2.id}`, { ifMatch: (await r.call('GET', `/groups/${g2.id}`)).body.data.version })).status).toBe(200);
      expect((await r.call('GET', '/groups')).body.data.map((row: { name: string }) => row.name)).toEqual(['Platform']);
    } finally {
      await r.close();
    }
  });
});

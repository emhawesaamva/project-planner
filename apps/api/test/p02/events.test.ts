import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { refApp } from '../support/ref.ts';
import { projectDoc } from '../support/project-doc.ts';

afterAll(dropTestDbs);

const base = { name: 'Window', start: '2027-01-04', finish: '2027-01-15' };

describe('events', () => {
  it('P02-AC-08 [api] events: scope all has no projectIds, scope projects needs one (event.scope_projects_required), event.dates_invalid, blocksMilestones defaults true for freeze; list filters kind, scope, start.lte, finish.gte; delete needs plan:write only', async () => {
    const r = await refApp({ label: 'events' });
    try {
      const make = async (body: Record<string, unknown>) => {
        const response = await r.call('POST', '/events', { body });
        expect(response.status, JSON.stringify(response.body)).toBe(201);
        return response.body.data as { id: string; version: number; blocksMilestones: boolean };
      };
      const freeze = await make({ ...base, name: 'Freeze', kind: 'freeze', scope: 'all' });
      const holiday = await make({ ...base, name: 'Holiday', kind: 'holiday', scope: 'all', start: '2027-02-15', finish: '2027-02-15' });
      expect([freeze.blocksMilestones, holiday.blocksMilestones]).toEqual([true, false]);
      expect((await make({ ...base, name: 'Explicit', kind: 'freeze', scope: 'all', blocksMilestones: false })).blocksMilestones).toBe(false);

      // scope rules and dates
      const needsProjects = await r.call('POST', '/events', { body: { ...base, kind: 'freeze', scope: 'projects' } });
      expect(needsProjects.status).toBe(422);
      expect(needsProjects.body.errors[0].code).toBe('event.scope_projects_required');
      const allWithProjects = await r.call('POST', '/events', { body: { ...base, kind: 'freeze', scope: 'all', projectIds: ['prj_01JD5K8Q2M7R4T9W3XAB6C0DEF'] } });
      expect(allWithProjects.status).toBe(422);
      const backwards = await r.call('POST', '/events', { body: { ...base, kind: 'freeze', scope: 'all', start: '2027-02-01', finish: '2027-01-01' } });
      expect(backwards.status).toBe(422);
      expect(backwards.body.errors[0].code).toBe('event.dates_invalid');
      const notADay = await r.call('POST', '/events', { body: { ...base, kind: 'freeze', scope: 'all', finish: '2027-02-30' } });
      expect(notADay.status).toBe(422);
      expect(notADay.body.errors[0].code).toBe('event.dates_invalid');
      // a project the window names must exist
      const missing = await r.call('POST', '/events', { body: { ...base, kind: 'freeze', scope: 'projects', projectIds: ['prj_01JD5K8Q2M7R4T9W3XAB6C0DEF'] } });
      expect(missing.status).toBe(422);
      await r.db.collection('projects').insertOne(projectDoc('prj_01JD5K8Q2M7R4T9W3XAB6C0DE3', { title: 'Real' }) as never);
      const scoped = await make({ ...base, name: 'Scoped', kind: 'freeze', scope: 'projects', projectIds: ['prj_01JD5K8Q2M7R4T9W3XAB6C0DE3'] });

      // list filters
      const names = async (query: Record<string, string>) => ((await r.call('GET', '/events', { query })).body.data as { name: string }[]).map((row) => row.name);
      expect(await names({})).toEqual(['Freeze', 'Explicit', 'Scoped', 'Holiday']) // ties on start fall back to id (creation order);
      expect(await names({ kind: 'holiday' })).toEqual(['Holiday']);
      expect(await names({ scope: 'projects' })).toEqual(['Scoped']);
      expect(await names({ 'start.lte': '2027-01-04' })).toEqual(['Freeze', 'Explicit', 'Scoped']);
      expect(await names({ 'finish.gte': '2027-02-01' })).toEqual(['Holiday']);
      expect(await names({ projectId: 'prj_01JD5K8Q2M7R4T9W3XAB6C0DE3' })).toEqual(['Scoped']);
      expect((await r.call('GET', '/events', { query: { 'start.lte': 'tomorrow' } })).status).toBe(422);

      // update keeps the rules; delete needs the plan:write group only and is a hard delete with an audit record
      expect((await r.call('PATCH', `/events/${freeze.id}`, { ifMatch: freeze.version, body: { finish: '2026-12-01' } })).body.errors[0].code).toBe('event.dates_invalid');
      expect((await r.call('PATCH', `/events/${freeze.id}`, { ifMatch: freeze.version, body: { finish: '2027-01-20' } })).body.data.finish).toBe('2027-01-20');
      const deleted = await r.call('DELETE', `/events/${scoped.id}`, { ifMatch: scoped.version, token: true, query: { reason: 'Window no longer applies.' } });
      expect(deleted.status).toBe(200);
      expect(deleted.body.data).toEqual({ id: scoped.id, deleted: true });
      expect((await r.call('GET', `/events/${scoped.id}`)).status).toBe(404);
      expect(await r.db.collection('auditLog').countDocuments({ entityType: 'events', entityId: scoped.id, action: 'delete' })).toBe(1);
    } finally {
      await r.close();
    }
  });
});

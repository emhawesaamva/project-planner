// OWN-D25 (2026-12-16): waits. A wait is a pause in a work project (name, start date, whole working days); its end date is calculated, never stored.
// These tests run the REST surface and the change-set core over it: CRUD, validation, versioning, undo and redo, the audit log, the changes feed,
// restricted projects, the roles, and the End-date effect shown by preview.
import { afterAll, describe, expect, it } from 'vitest';
import { PRODUCTION_OPERATIONS } from '../../src/registry/index.ts';
import { dropTestDbs } from '../support/testdb.ts';
import { AS_OTHER, asPlanner, etagOf, refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';
import { makeProject } from '../support/projects.ts';

afterAll(dropTestDbs);

const REASON = 'A wait for a test.';
const impact = (response: { body: { data: { impact: { finishChanges: { projectId: string; before: string | null; after: string | null }[] } } } }, projectId: string) => response.body.data.impact.finishChanges.find((row) => row.projectId === projectId);
const codes = (response: { body: { errors?: { code: string }[] } }): string[] => (response.body.errors ?? []).map((e) => e.code);

/** A scheduled work project: starts Mon 2027-01-04, 10 days of work, one person at 100% (so the effort finish is Fri 2027-01-15). */
async function scheduled(r: Ref, patch: Record<string, unknown> = {}) {
  const person = await r.call('POST', '/people', { body: { name: `Person ${Math.random().toString(36).slice(2, 8)}`, kind: 'team', capacity: [{ from: '2026-12-01', percent: 100 }] } });
  expect(person.status, JSON.stringify(person.body)).toBe(201);
  const p = await makeProject(r, { type: 'work', startDate: '2027-01-04', sizeDays: 10, ...patch });
  const assigned = await r.call('POST', `/projects/${p.key}/assignments`, { body: { personId: person.body.data.id, allocationPercent: 100 } });
  expect(assigned.status, JSON.stringify(assigned.body)).toBe(201);
  return { ...p, personId: person.body.data.id as string };
}
const create = (r: Ref, key: string, body: Record<string, unknown>, options: { token?: boolean } = {}) =>
  r.call('POST', `/projects/${key}/waits`, { ...options, body: { name: 'Vendor approval', startDate: '2027-01-11', days: 5, ...body } });
const finishOf = async (r: Ref, key: string): Promise<string | null> => (await r.call('GET', `/plan/sizing/${key}`)).body.data.schedule.finish;

describe('waits (OWN-D25)', () => {
  it('OWN-D25 [api] a wait is created, listed, read, updated and deleted; the end date is calculated and never stored', async () => {
    const r = await refApp({ label: 'own25crud' });
    try {
      const p = await scheduled(r);
      const created = await create(r, p.key, { description: 'Waiting for the sandbox.' });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      const wait = created.body.data;
      expect(wait).toMatchObject({ projectId: p.id, name: 'Vendor approval', startDate: '2027-01-11', days: 5, version: 1, firstDay: '2027-01-11', endDate: '2027-01-15' });
      expect(wait.id).toMatch(/^wat_[0-9A-HJKMNP-TV-Z]{26}$/);
      const stored = (await r.db.collection('waits').findOne({ _id: wait.id as never })) as Record<string, unknown>;
      expect(stored).not.toHaveProperty('endDate');
      expect(stored).not.toHaveProperty('firstDay');

      // a weekend start begins on the next working day, and the end date counts working days only
      const weekend = await create(r, p.key, { name: 'Weekend start', startDate: '2027-02-06', days: 3 });
      expect(weekend.body.data).toMatchObject({ firstDay: '2027-02-08', endDate: '2027-02-10' });

      const listed = await r.call('GET', `/projects/${p.key}/waits`);
      expect(listed.status).toBe(200);
      expect(listed.body.data.map((row: { name: string }) => row.name)).toEqual(['Vendor approval', 'Weekend start']);
      const all = await r.call('GET', '/waits', { query: { 'startDate.gte': '2027-02-01', 'startDate.lte': '2027-02-28' } });
      expect(all.body.data.map((row: { name: string }) => row.name)).toEqual(['Weekend start']);
      const byProject = await r.call('GET', '/waits', { query: { projectId: p.id } });
      expect(byProject.body.data).toHaveLength(2);
      const got = await r.call('GET', `/waits/${wait.id}`);
      expect(got.status).toBe(200);
      expect(got.body.data.endDate).toBe('2027-01-15');
      const expanded = await r.call('GET', `/projects/${p.key}`, { query: { expand: 'waits,counts' } });
      expect(expanded.body.data.waits).toHaveLength(2);
      expect(expanded.body.data.counts.waits).toBe(2);

      const updated = await r.call('PATCH', `/waits/${wait.id}`, { ifMatch: etagOf(got.headers), body: { days: 10 } });
      expect(updated.status, JSON.stringify(updated.body)).toBe(200);
      expect(updated.body.data).toMatchObject({ version: 2, days: 10, endDate: '2027-01-25' }); // over the holiday 01-18 (OWN-D99)
      expect((await r.call('PATCH', `/waits/${wait.id}`, { ifMatch: 1, body: { days: 3 } })).status).toBe(409); // a stale version
      expect((await r.call('PATCH', `/waits/${wait.id}`, { body: { days: 3 } })).status).toBe(428); // no If-Match

      const deleted = await r.call('DELETE', `/waits/${wait.id}`, { ifMatch: 2 });
      expect(deleted.status, JSON.stringify(deleted.body)).toBe(200);
      expect((await r.call('GET', `/waits/${wait.id}`)).status).toBe(404);
      expect(await r.db.collection('waits').countDocuments({ _id: wait.id as never })).toBe(0);
    } finally {
      await r.close();
    }
  });

  it('OWN-D25 [api] validation: days below 1 or not whole, a bad date, a missing name or project, an event project, an end beyond 2099, a project that cannot become an event', async () => {
    const r = await refApp({ label: 'own25val' });
    try {
      const p = await scheduled(r);
      const refused = async (body: Record<string, unknown>, code: string) => {
        const response = await create(r, p.key, body);
        expect(response.status, `${code}: ${JSON.stringify(response.body)}`).toBe(422);
        expect(codes(response), code).toContain(code);
      };
      await refused({ days: 0 }, 'wait.days_invalid');
      await refused({ days: -3 }, 'wait.days_invalid');
      await refused({ days: 2.5 }, 'wait.days_invalid');
      await refused({ days: 1306 }, 'wait.days_invalid');
      await refused({ startDate: '2027-02-30' }, 'invalid_format'); // the REST schema check; a change set reports wait.date_invalid
      await refused({ name: '   ' }, 'wait.name_required');
      await refused({ startDate: '2099-12-30', days: 20 }, 'wait.end_out_of_range');
      expect((await r.call('POST', '/projects/no-such-project/waits', { body: { name: 'X', startDate: '2027-01-11', days: 1 } })).status).toBe(404);
      const missing = await r.call('POST', '/changes', { body: { reason: REASON, operations: [{ op: 'create', entity: 'waits', data: { name: 'No project', startDate: '2027-01-11', days: 1 } }] } });
      expect(missing.status, JSON.stringify(missing.body)).toBe(422);

      const event = await makeProject(r, { type: 'event', startDate: '2027-03-01', finishDate: '2027-03-02' });
      const onEvent = await create(r, event.key, {});
      expect(onEvent.status, JSON.stringify(onEvent.body)).toBe(422);
      expect(codes(onEvent)).toContain('wait.on_event_project');

      // a project that holds a wait cannot become an event
      await create(r, p.key, {});
      const current = (await r.call('GET', `/projects/${p.key}`)).body.data;
      const flip = await r.call('PATCH', `/projects/${p.id}`, { ifMatch: current.version, body: { type: 'event', startDate: '2027-01-04', finishDate: '2027-01-08' } });
      expect(flip.status, JSON.stringify(flip.body)).toBe(422);
      expect(codes(flip)).toContain('wait.on_event_project');
    } finally {
      await r.close();
    }
  });

  it('OWN-D25 [api] a wait is in a change set: audit, the changes feed, undo and redo restore it with its version rules', async () => {
    const r = await refApp({ label: 'own25undo' });
    try {
      const p = await scheduled(r);
      const created = await create(r, p.key, {}, { token: true });
      expect(created.status).toBe(422); // a token write states a reason (API-045)
      const withReason = await r.call('POST', `/projects/${p.key}/waits`, { token: true, body: { name: 'Vendor approval', startDate: '2027-01-11', days: 5, reason: REASON } });
      expect(withReason.status, JSON.stringify(withReason.body)).toBe(201);
      const waitId = withReason.body.data.id as string;
      const changeSetId = withReason.body.changeSetId as string;
      expect(await r.db.collection('auditLog').findOne({ entityType: 'waits', entityId: waitId as never })).toMatchObject({ action: 'create', changeSetId, reason: REASON, channel: 'api' });

      const feed = await r.call('GET', '/changes', { token: true });
      expect(JSON.stringify(feed.body)).toContain(changeSetId);

      const undone = await r.call('POST', `/changes/${changeSetId}/undo`, { token: true, body: { reason: 'Not needed.' } });
      expect(undone.status, JSON.stringify(undone.body)).toBe(201);
      expect(await r.db.collection('waits').countDocuments({})).toBe(0);
      const redone = await r.call('POST', `/changes/${changeSetId}/redo`, { token: true, body: { reason: 'It is needed.' } });
      expect(redone.status, JSON.stringify(redone.body)).toBe(201);
      // a redo re-creates the wait (under a new id, as for every created record)
      const again = (await r.db.collection('waits').find({ projectId: p.id as never }).toArray()) as unknown as { _id: string; version: number }[];
      expect(again).toHaveLength(1);
      expect(again[0]).toMatchObject({ name: 'Vendor approval', days: 5, startDate: '2027-01-11', version: 1 });

      // a delete is undone too, with the stored values back
      const gone = await r.call('DELETE', `/waits/${again[0]?._id}`, { token: true, ifMatch: 1, query: { reason: 'Approved early.' } });
      expect(gone.status, JSON.stringify(gone.body)).toBe(200);
      expect(await r.db.collection('waits').countDocuments({})).toBe(0);
      expect(await r.db.collection('auditLog').findOne({ entityType: 'waits', action: 'delete', changeSetId: gone.body.changeSetId })).toMatchObject({ reason: 'Approved early.' });
      const back = await r.call('POST', `/changes/${gone.body.changeSetId}/undo`, { token: true, body: { reason: 'Mistake.' } });
      expect(back.status, JSON.stringify(back.body)).toBe(201);
      expect(await r.db.collection('waits').findOne({ projectId: p.id as never })).toMatchObject({ name: 'Vendor approval', days: 5 });
    } finally {
      await r.close();
    }
  });

  it('OWN-D25 [api] preview and dry run show the End-date effect of creating, changing and deleting a wait; the wait holds the End date after the work', async () => {
    const r = await refApp({ label: 'own25prev' });
    try {
      const p = await scheduled(r);
      expect(await finishOf(r, p.key)).toBe('2027-01-15');
      const preview = (operations: unknown[]) => r.call('POST', '/changes/preview', { token: true, body: { reason: REASON, operations } });

      // create: 5 working days in the middle of the work move the End date out by 5 working days
      const create5 = await preview([{ op: 'create', entity: 'waits', data: { projectId: p.id, name: 'Vendor approval', startDate: '2027-01-11', days: 5 } }]);
      expect(create5.status, JSON.stringify(create5.body)).toBe(200);
      const change = impact(create5, p.id);
      expect(change).toMatchObject({ before: '2027-01-15', after: '2027-01-25' }); // 01-18 is a holiday (OWN-D99)
      expect(await r.db.collection('waits').countDocuments({})).toBe(0); // a preview writes nothing

      const applied = await r.call('POST', `/projects/${p.key}/waits`, { body: { name: 'Vendor approval', startDate: '2027-01-11', days: 5 } });
      expect(await finishOf(r, p.key)).toBe('2027-01-25');
      const sizing = (await r.call('GET', `/plan/sizing/${p.key}`)).body.data;
      expect(sizing.schedule).toMatchObject({ driver: 'effort', lastWaitEnd: '2027-01-15', waitDays: 5 });
      expect(sizing.waits).toHaveLength(1);

      // change: a longer wait moves it further; a wait that starts after the work ends holds the End date (driver wait)
      const longer = await preview([{ op: 'update', entity: 'waits', id: applied.body.data.id, expectedVersion: 1, data: { days: 10 } }]);
      expect(impact(longer, p.id)).toMatchObject({ before: '2027-01-25', after: '2027-02-01' });
      const late = await r.call('PATCH', `/waits/${applied.body.data.id}`, { ifMatch: 1, body: { startDate: '2027-02-01', days: 5 } });
      expect(late.status, JSON.stringify(late.body)).toBe(200);
      expect(await finishOf(r, p.key)).toBe('2027-02-05');
      expect((await r.call('GET', `/plan/sizing/${p.key}`)).body.data.schedule).toMatchObject({ driver: 'wait', lastWaitEnd: '2027-02-05', effortFinish: '2027-01-15' });

      // delete: the End date comes back
      const removed = await preview([{ op: 'delete', entity: 'waits', id: applied.body.data.id, expectedVersion: 2 }]);
      expect(impact(removed, p.id)).toMatchObject({ before: '2027-02-05', after: '2027-01-15' });
    } finally {
      await r.close();
    }
  });

  it('OWN-D25 [api] the Load pauses a project on the days of its waits; plan.load lists the paused days and a fully paused month still counts as assigned', async () => {
    const r = await refApp({ label: 'own25load' });
    try {
      const p = await scheduled(r, { sizeDays: 60 });
      const person = (await r.call('GET', '/people')).body.data.find((row: { id: string }) => row.id === p.personId);
      const before = (await r.call('GET', '/plan/load', { query: { from: '2027-01', to: '2027-03', detail: 'cells' } })).body.data;
      const rowBefore = before.rows.find((row: { personId: string }) => row.personId === p.personId);
      expect(person).toBeDefined();
      expect(before.pauses ?? []).toEqual([]);

      // a wait of 10 working days from Mon 2027-02-01 to Fri 2027-02-12 takes 10 of February's 19 working days
      await create(r, p.key, { startDate: '2027-02-01', days: 10 });
      const after = (await r.call('GET', '/plan/load', { query: { from: '2027-01', to: '2027-03', detail: 'cells' } })).body.data;
      const rowAfter = after.rows.find((row: { personId: string }) => row.personId === p.personId);
      const feb = after.months.findIndex((month: { ym: string }) => month.ym === '2027-02');
      expect(after.pauses).toEqual([expect.objectContaining({ rowKey: p.personId, ym: '2027-02', projectId: p.id, pausedDays: 10 })]);
      expect(rowAfter.workDays[feb]).toBeLessThan(rowBefore.workDays[feb]);
      expect(rowAfter.workDays[feb]).toBeCloseTo((rowBefore.workDays[feb] * 9) / 19, 5);
      const matrix = (await r.call('GET', '/plan/load', { query: { from: '2027-01', to: '2027-03', detail: 'matrix' } })).body.data;
      expect(matrix.pauses).toBeUndefined();
    } finally {
      await r.close();
    }
  });

  it('OWN-D25 [api] every load consumer reads the pause: the Load, the over-allocation note, the health load check, the Quarters team total and the preview of the change', async () => {
    const r = await refApp({ label: 'own25cons' });
    try {
      // one person at 100% on A and 60% on B for the whole of February 2027: 160% allocated, over; a wait on A for all of February takes A's part away
      const a = await scheduled(r, { sizeDays: 60, startDate: '2027-02-01' });
      const b = await makeProject(r, { type: 'work', startDate: '2027-02-01', sizeDays: 60 });
      expect((await r.call('POST', `/projects/${b.key}/assignments`, { body: { personId: a.personId, allocationPercent: 60 } })).status).toBe(201);
      const read = async () => ({
        load: (await r.call('GET', '/plan/load', { query: { from: '2027-02', to: '2027-02', detail: 'cells' } })).body.data,
        notes: (await r.call('GET', '/plan/schedule-notes')).body.data,
        health: (await r.call('GET', '/plan/health')).body.data,
        quarters: (await r.call('GET', '/plan/quarters')).body.data,
      });
      const before = await read();
      const rowBefore = before.load.rows.find((row: { personId: string }) => row.personId === a.personId);
      expect(rowBefore.over[0]).toBe(true);
      expect(JSON.stringify(before.notes)).toContain('person.over_allocated');
      const loadCheck = (data: { checks: { id: string; findings?: unknown[]; count?: number }[] }) => JSON.stringify(data.checks.find((check) => check.id === 'load'));
      const healthBefore = loadCheck(before.health);

      // the preview of the wait shows the allocation effect (the load impact lists the cell and the person leaves the over-allocated list)
      const preview = await r.call('POST', '/changes/preview', { token: true, body: { reason: REASON, operations: [{ op: 'create', entity: 'waits', data: { projectId: a.id, name: 'Whole month', startDate: '2027-02-01', days: 20 } }] } });
      expect(preview.status, JSON.stringify(preview.body)).toBe(200);
      expect(preview.body.data.impact.load.overAllocatedBefore.length).toBeGreaterThan(0);
      expect(JSON.stringify(preview.body.data.impact.load.changedCells)).toContain('2027-02'); // the work after February is still over-allocated, February is not

      await create(r, a.key, { name: 'Whole month', startDate: '2027-02-01', days: 20 });
      const after = await read();
      const rowAfter = after.load.rows.find((row: { personId: string }) => row.personId === a.personId);
      expect(rowAfter.over[0]).toBe(false);
      expect(rowAfter.allocated[0]).toBeCloseTo(60, 1);
      expect(rowAfter.assigned[0]).toBe(true); // a fully paused month is still an assigned month
      expect(after.load.pauses).toEqual([expect.objectContaining({ projectId: a.id, ym: '2027-02', pausedDays: 19 })]); // February has 19 working days
      expect(JSON.stringify(after.notes)).not.toBe(JSON.stringify(before.notes)); // the over-allocation note no longer lists February
      expect(loadCheck(after.health)).not.toBe(healthBefore);
      expect(JSON.stringify(after.quarters)).not.toBe(JSON.stringify(before.quarters)); // the team total of the quarter moved with the load
    } finally {
      await r.close();
    }
  });

  it('OWN-D25 [api] roles and restricted projects: another user is refused, writes need the planner role and plan:write, a restricted project hides its waits', async () => {
    const r = await refApp({ label: 'own25role' });
    try {
      const p = await scheduled(r);
      const made = await create(r, p.key, {});
      const id = made.body.data.id as string;
      // simple access mode: anyone but the owner is refused on every read and write of a wait (REL-117)
      expect((await r.call('GET', `/waits/${id}`, { headers: AS_OTHER })).status).toBe(403);
      expect((await r.call('GET', '/waits', { headers: AS_OTHER })).status).toBe(403);
      for (const [method, url, body, ifMatch] of [['POST', `/projects/${p.key}/waits`, { name: 'X', startDate: '2027-03-01', days: 1 }, undefined], ['PATCH', `/waits/${id}`, { days: 2 }, 1], ['DELETE', `/waits/${id}`, undefined, 1]] as const) {
        const refusal = await r.call(method, url, { headers: AS_OTHER, ...(body ? { body } : {}), ...(ifMatch ? { ifMatch } : {}) });
        expect(refusal.status, `${method} ${url}`).toBe(403);
      }
      // the contributor token (status scope) is not enough: every write of a wait needs plan:write and the planner role
      for (const name of ['waits.create', 'waits.update', 'waits.delete']) {
        const operation = PRODUCTION_OPERATIONS.find((candidate) => candidate.name === name);
        expect(operation?.authz, name).toMatchObject({ minRole: 'planner', scopes: ['plan:write'] });
      }
      expect(await r.db.collection('waits').countDocuments({})).toBe(1);

      // restricted project: the plan read models leave a wait out for a caller who may not see the project, as they do for its tasks
      const restricted = await r.call('PATCH', `/projects/${p.id}`, { ifMatch: (await r.call('GET', `/projects/${p.key}`)).body.data.version, body: { visibility: 'restricted', restrictedTo: [] } });
      expect(restricted.status, JSON.stringify(restricted.body)).toBe(200);
      const secret = await create(r, p.key, { name: 'SecretWaitName', startDate: '2027-02-01', days: 2 });
      expect(secret.status).toBe(201);
      const range = { from: '2027-01', to: '2027-04' };
      expect(JSON.stringify((await r.call('GET', '/plan/roadmap', { query: range })).body)).toContain('SecretWaitName');
      const hidden = await r.call('GET', '/plan/roadmap', { headers: asPlanner([]), query: range });
      expect(hidden.status).toBe(200);
      expect(JSON.stringify(hidden.body)).not.toContain('SecretWaitName');
      expect((await r.call('GET', `/plan/sizing/${p.key}`, { headers: asPlanner([]) })).status).toBe(404);
      expect(JSON.stringify((await r.call('GET', `/plan/sizing/${p.key}`, { headers: asPlanner([p.id]) })).body)).toContain('SecretWaitName');
    } finally {
      await r.close();
    }
  });
});

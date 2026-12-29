// End-to-end logic test fixes of 2026-12-20 through the API: OWN-D50 (an entered size next to sized tasks is cleared and then refused) and finding F-14
// (an undo is no longer blocked by later changes that were themselves undone).
import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { refApp } from '../support/ref.ts';
import { makeProject } from '../support/projects.ts';

afterAll(dropTestDbs);

const codes = (body: { errors?: { code: string }[] }): string[] => (body.errors ?? []).map((error) => error.code);

describe('OWN-D50 the size comes from the tasks', () => {
  it('OWN-D50 [api] a task with days clears the project\'s entered size and remaining days in the same change set (side effects, audited); an entered size is then 422 project.size_from_tasks; null is allowed; with no sized task a size can be entered again', async () => {
    const r = await refApp({ label: 'owd50size' });
    try {
      const p = await makeProject(r, { startDate: '2027-02-01', sizeDays: 20, remainingDays: 15 });
      expect(p.data).toMatchObject({ sizeDays: 20, remainingDays: 15 });
      // a task without days changes nothing
      const unsized = await r.call('POST', `/projects/${p.key}/tasks`, { body: { name: 'Plan' } });
      expect(unsized.status, JSON.stringify(unsized.body)).toBe(201);
      expect((await r.call('GET', `/projects/${p.key}`)).body.data).toMatchObject({ sizeDays: 20, remainingDays: 15 });
      // the first task with days clears the project's own size, remaining days and their date, reported as side effects of the same change set
      const sized = await r.call('POST', `/projects/${p.key}/tasks`, { body: { name: 'Build', effortDays: 3 } });
      expect(sized.status, JSON.stringify(sized.body)).toBe(201);
      const effects = (sized.body.meta?.sideEffects ?? []) as { entity: string; field: string; before: unknown; after: unknown }[];
      expect(effects.filter((effect) => effect.entity === 'projects').map((effect) => [effect.field, effect.before, effect.after])).toEqual(expect.arrayContaining([['sizeDays', 20, null], ['remainingDays', 15, null]]));
      const project = (await r.call('GET', `/projects/${p.key}`)).body.data;
      expect(project).toMatchObject({ sizeDays: null, remainingDays: null, remainingAsOf: null });
      const audit = await r.db.collection('auditLog').findOne({ changeSetId: sized.body.changeSetId, entityType: 'projects' });
      expect(audit?.cascade).toBe(true);
      // an entered size or remaining days is refused, with the task total in the message; null is allowed
      for (const body of [{ sizeDays: 30 }, { remainingDays: 2 }]) {
        const refused = await r.call('PATCH', `/projects/${p.key}`, { ifMatch: project.version, body });
        expect(refused.status, JSON.stringify(refused.body)).toBe(422);
        expect(codes(refused.body)).toContain('project.size_from_tasks');
        expect(JSON.stringify(refused.body)).toContain('The size comes from the task days (3 days); remove the days from every task to enter a size.');
      }
      const cleared = await r.call('PATCH', `/projects/${p.key}`, { ifMatch: project.version, body: { sizeDays: null } });
      expect(cleared.status, JSON.stringify(cleared.body)).toBe(200);
      // one change set that sets a size and adds a sized task to another project is refused at the project, never silently cleared
      const q = await makeProject(r, { startDate: '2027-02-01' });
      const both = await r.call('POST', '/changes', { body: { operations: [
        { op: 'update', entity: 'projects', id: q.id, expectedVersion: q.version, data: { sizeDays: 8 } },
        { op: 'create', entity: 'tasks', data: { projectId: q.id, name: 'Sized', effortDays: 2 } },
      ] } });
      expect(both.status, JSON.stringify(both.body)).toBe(422);
      expect(JSON.stringify(both.body)).toContain('project.size_from_tasks');
      // when no task carries days any more the size can be entered again
      const task = sized.body.data;
      const emptied = await r.call('PATCH', `/tasks/${task.id}`, { ifMatch: task.version, body: { effortDays: null } });
      expect(emptied.status, JSON.stringify(emptied.body)).toBe(200);
      const now = (await r.call('GET', `/projects/${p.key}`)).body.data;
      const entered = await r.call('PATCH', `/projects/${p.key}`, { ifMatch: now.version, body: { sizeDays: 12 } });
      expect(entered.status, JSON.stringify(entered.body)).toBe(200);
      expect(entered.body.data.sizeDays).toBe(12);
    } finally {
      await r.close();
    }
  });
});

describe('F-14 an undo after two edits of the same record', () => {
  it('F-14 [api] allocation 50 -> null (w3), null -> 0 (w3b): undo w3b, then undo w3 restores 50; a redo in between still blocks', async () => {
    const r = await refApp({ label: 'f14undo' });
    try {
      const person = await r.call('POST', '/people', { body: { name: 'Ana Undo', kind: 'team' } });
      expect(person.status, JSON.stringify(person.body)).toBe(201);
      const p = await makeProject(r, { startDate: '2027-01-04', sizeDays: 10 });
      const made = await r.call('POST', `/projects/${p.key}/assignments`, { body: { personId: person.body.data.id, allocationPercent: 50 } });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      const id = made.body.data.id as string;
      const w3 = await r.call('PATCH', `/assignments/${id}`, { ifMatch: made.body.data.version, body: { allocationPercent: null } });
      expect(w3.status, JSON.stringify(w3.body)).toBe(200);
      const w3b = await r.call('PATCH', `/assignments/${id}`, { ifMatch: w3.body.data.version, body: { allocationPercent: 0 } });
      expect(w3b.status, JSON.stringify(w3b.body)).toBe(200);
      // undo w3b: back to what w3 produced (null), version one higher
      expect((await r.call('POST', `/changes/${w3b.body.changeSetId}/undo`, { body: {} })).status).toBe(201);
      expect((await r.call('GET', `/assignments/${id}`)).body.data.allocationPercent).toBeNull();
      // the undo of w3 is no longer blocked by the version: every later change to the record came with its undo
      const undoW3 = await r.call('POST', `/changes/${w3.body.changeSetId}/undo`, { body: {} });
      expect(undoW3.status, JSON.stringify(undoW3.body)).toBe(201);
      expect((await r.call('GET', `/assignments/${id}`)).body.data.allocationPercent).toBe(50);

      // a redo in between is a real later change: it still blocks
      const x1 = await r.call('PATCH', `/assignments/${id}`, { ifMatch: (await r.call('GET', `/assignments/${id}`)).body.data.version, body: { allocationPercent: 40 } });
      const x2 = await r.call('PATCH', `/assignments/${id}`, { ifMatch: x1.body.data.version, body: { allocationPercent: 30 } });
      expect((await r.call('POST', `/changes/${x2.body.changeSetId}/undo`, { body: {} })).status).toBe(201);
      expect((await r.call('POST', `/changes/${x2.body.changeSetId}/redo`, { body: {} })).status).toBe(201);
      const blocked = await r.call('POST', `/changes/${x1.body.changeSetId}/undo`, { body: {} });
      expect(blocked.status, JSON.stringify(blocked.body)).toBe(409);
      expect(JSON.stringify(blocked.body)).toContain('undo_blocked');
    } finally {
      await r.close();
    }
  });
});

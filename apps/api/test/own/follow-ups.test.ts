// R3-FLUENT (OWN-D138, UI-706): what the change set of "mark done with follow-ups" relies on. Today is Mon 2026-12-21. Synthetic data only.
import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { refApp } from '../support/ref.ts';
import { makeProject } from '../support/projects.ts';
import { fixedClock } from '../../src/services/clock.ts';

afterAll(dropTestDbs);
const CLOCK = fixedClock(new Date('2026-12-21T12:00:00Z'));
const ok = (response: { status: number; body: unknown }, status = 201) => expect(response.status, JSON.stringify(response.body)).toBe(status);
interface Doc { id: string; version: number; date: string | null; status: string; resolvedOn: string | null; actualFinish: string | null }

describe('R3-FLUENT follow-ups in one change set', () => {
  it('OWN-D140 [api] a project cancelled together with the dependency that waits on it does not warn that it waits; without it the warning stays', async () => {
    const r = await refApp({ label: 'fluw', clock: CLOCK });
    try {
      const a = await makeProject(r, { type: 'work', lifecycle: 'active', startDate: '2027-01-04', title: 'Alpha Wait' });
      const b = await makeProject(r, { type: 'work', lifecycle: 'active', startDate: '2026-12-21', title: 'Beta Give' });
      const made = await r.call('POST', `/projects/${a.key}/dependencies`, { body: { type: 'project', title: 'Beta delivers', target: { projectId: b.id } } });
      ok(made);
      const dependency = made.body.data as Doc;
      const close = { op: 'update', entity: 'projects', id: b.id, expectedVersion: b.version, data: { lifecycle: 'cancelled', closure: { date: '2026-12-21' } } };
      const resolve = { op: 'update', entity: 'dependencies', id: dependency.id, expectedVersion: dependency.version, data: { status: 'resolved' } };
      const alone = await r.call('POST', '/changes/preview', { body: { operations: [close] } });
      ok(alone, 200);
      expect(JSON.stringify(alone.body)).toContain('project.has_dependents');
      const both = await r.call('POST', '/changes', { body: { operations: [close, resolve], reason: 'Closed with its follow-up.' } });
      ok(both);
      expect(JSON.stringify(both.body)).not.toContain('project.has_dependents');
      expect((await r.call('GET', `/dependencies/${dependency.id}`)).body.data).toMatchObject({ status: 'resolved', resolvedOn: '2026-12-21' });
    } finally { await r.close(); }
  });

  it('OWN-D140 [api] a calculated milestone marked done together with its task keeps the day it showed when that day is sent; the task, the last open one, finished today; one undo restores all', async () => {
    const r = await refApp({ label: 'flud', clock: CLOCK });
    try {
      const p = await makeProject(r, { type: 'work', lifecycle: 'active', startDate: '2026-12-21' });
      const person = await r.call('POST', '/people', { body: { name: 'Synthetic Sam', kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }], reason: 'Set up.' } });
      ok(person);
      ok(await r.call('POST', `/projects/${p.key}/assignments`, { body: { personId: (person.body.data as Doc).id, allocationPercent: 100, reason: 'Set up.' } }));
      const milestone = await r.call('POST', `/projects/${p.key}/milestones`, { body: { name: 'Built', reason: 'Set up.' } });
      ok(milestone);
      const m = milestone.body.data as Doc;
      const task = await r.call('POST', `/projects/${p.key}/tasks`, { body: { name: 'Build', milestoneId: m.id, effortDays: 3, reason: 'Set up.' } });
      ok(task);
      const t = task.body.data as Doc;
      const planned = ((await r.call('GET', `/plan/projects/${p.key}`)).body.data as { milestones: { id: string; plannedDate: string }[] }).milestones.find((one) => one.id === m.id)?.plannedDate;
      expect(planned).toBe('2026-12-23'); // Mon, Tue, Wed
      const operations = (date?: string) => [
        { op: 'update', entity: 'milestones', id: m.id, expectedVersion: m.version, data: { status: 'done', ...(date ? { date } : {}) } },
        { op: 'update', entity: 'tasks', id: t.id, expectedVersion: t.version, data: { status: 'done' } },
      ];
      // left to the server the day would be worked out with the task already done: another day than the one on screen
      const left = await r.call('POST', '/changes/preview', { body: { operations: operations() } });
      ok(left, 200);
      expect(JSON.stringify((left.body.data as { sideEffects: unknown }).sideEffects)).not.toContain('2026-12-23');
      const written = await r.call('POST', '/changes', { body: { operations: operations(planned), reason: 'Done with its task.' } });
      ok(written);
      const now = async (path: string) => (await r.call('GET', path)).body.data as Doc;
      expect(await now(`/milestones/${m.id}`)).toMatchObject({ status: 'done', date: '2026-12-23' });
      expect(await now(`/tasks/${t.id}`)).toMatchObject({ status: 'done', actualFinish: '2026-12-21' }); // owner 2026-12-30
      ok(await r.call('POST', `/changes/${(written.body as unknown as { changeSetId: string }).changeSetId}/undo`, { body: { reason: 'Not yet.' } }));
      expect(await now(`/milestones/${m.id}`)).toMatchObject({ status: 'upcoming', date: null });
      expect(await now(`/tasks/${t.id}`)).toMatchObject({ status: 'not-started' });
    } finally { await r.close(); }
  });
});

// OWN-D177: `wait.in_past` ("it changes nothing in the plan from today") is said only when that is so. Today is Mon 2026-12-07; synthetic data only.
import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';
import { makeProject } from '../support/projects.ts';
import { fixedClock } from '../../src/services/clock.ts';

afterAll(dropTestDbs);

const CLOCK = fixedClock(new Date('2026-12-07T15:00:00Z'));
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- answers are asserted structurally
const codes = (rows: Row[] | undefined): string[] => (rows ?? []).map((row) => String(row.code));

/** A work project with one person at 100% (synthetic). */
async function project(r: Ref, patch: Row): Promise<{ id: string; key: string; version: number }> {
  const person = await r.call('POST', '/people', { body: { name: `Person ${Math.random().toString(36).slice(2, 8)}`, kind: 'team', capacity: [{ from: '2026-01-05', percent: 100 }] } });
  expect(person.status, JSON.stringify(person.body)).toBe(201);
  const made = await makeProject(r, { type: 'work', ...patch });
  const on = await r.call('POST', `/projects/${made.key}/assignments`, { body: { personId: person.body.data.id, allocationPercent: 100 } });
  expect(on.status, JSON.stringify(on.body)).toBe(201);
  return (await r.call('GET', `/projects/${made.key}`)).body.data as { id: string; key: string; version: number };
}
async function wait(r: Ref, key: string, startDate: string, days: number): Promise<Row> {
  const made = await r.call('POST', `/projects/${key}/waits`, { body: { name: 'Vendor approval', startDate, days } });
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  return made.body as Row;
}
/** The dry run of the operations: the codes of its warnings, and the End date move of the project (null: it does not move). */
async function dry(r: Ref, id: string, operations: Row[]): Promise<{ codes: string[]; move: [string, string] | null }> {
  const answer = await r.call('POST', '/changes/preview', { body: { operations } });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  expect(answer.body.data.valid, JSON.stringify(answer.body.data.errors)).toBe(true);
  const change = (answer.body.data.impact.finishChanges as Row[]).find((row) => row.projectId === id);
  return { codes: codes(answer.body.data.warnings), move: change === undefined || change.before === change.after ? null : [change.before, change.after] };
}
const update = (doc: Row, data: Row): Row => ({ op: 'update', entity: 'waits', id: doc.id, expectedVersion: doc.version, data });

describe('OWN-D177 a wait that ended', () => {
  it('OWN-D177-AC-01 [api] a wait that reached today or later and is ended early moves the End date, so neither the dry run nor the write says that it changes nothing', async () => {
    const r = await refApp({ label: 'own177early', clock: CLOCK });
    try {
      const p = await project(r, { startDate: '2026-11-02', sizeDays: 20 });
      const held = (await wait(r, p.key, '2026-12-03', 10)).data as Row;
      const shorter = await dry(r, p.id, [update(held, { days: 2 })]);
      expect(shorter.move?.[1] !== undefined && shorter.move[1] < shorter.move[0]).toBe(true);
      expect(shorter.codes).toEqual([]);
      const moved = await dry(r, p.id, [update(held, { startDate: '2026-11-09' })]); // moved into the past whole
      expect(moved.move).not.toBeNull();
      expect(moved.codes).toEqual([]);
      const written = await r.call('PATCH', `/waits/${String(held.id)}`, { ifMatch: 1, body: { days: 2 } });
      expect(written.status, JSON.stringify(written.body)).toBe(200);
      expect(codes(written.body.warnings)).toEqual([]);
      // it had ended by now: the same edit again moves nothing, and that is said
      const past = await dry(r, p.id, [update(written.body.data as Row, { days: 1 })]);
      expect(past).toEqual({ codes: ['wait.in_past'], move: null });
      expect(await dry(r, p.id, [{ op: 'create', entity: 'waits', data: { projectId: p.id, name: 'Old', startDate: '2026-11-09', days: 5 } }])).toEqual({ codes: ['wait.in_past'], move: null });
    } finally { await r.close(); }
  });

  it('OWN-D177-AC-02 [api] while no work is left the End date is counted from the start, past waits included: adding or changing one there moves it, and the sentence is not said; with the work open again it is', async () => {
    const r = await refApp({ label: 'own177done', clock: CLOCK });
    try {
      const add = (id: string): Row => ({ op: 'create', entity: 'waits', data: { projectId: id, name: 'Old', startDate: '2026-11-09', days: 5 } });
      // an entered size with nothing remaining: the planned finish
      const entered = await project(r, { startDate: '2026-11-02', sizeDays: 10, remainingDays: 0, lifecycle: 'active' });
      const planned = await dry(r, entered.id, [add(entered.id)]);
      expect(planned.move).not.toBeNull();
      expect(planned.codes).toEqual([]);
      const old = (await wait(r, entered.key, '2026-11-09', 5)).data as Row;
      const longer = await dry(r, entered.id, [update(old, { days: 6 })]);
      expect(longer.move).not.toBeNull();
      expect(longer.codes).toEqual([]);

      // tasks that are done, with the day they were finished: a wait that ended after it holds the End date
      const tasked = await project(r, { startDate: '2026-11-02' });
      const task = await r.call('POST', `/projects/${tasked.key}/tasks`, { body: { name: 'Build', effortDays: 3, status: 'done', actualFinish: '2026-11-06' } });
      expect(task.status, JSON.stringify(task.body)).toBe(201);
      const held = await dry(r, tasked.id, [add(tasked.id)]);
      expect(held).toEqual({ codes: [], move: ['2026-11-06', '2026-11-16'] }); // five working days from 11/9 over Veterans Day
      // judged as the change set leaves the tasks: opened again in the same request, the work is counted from today and the past wait changes nothing
      const reopened = await dry(r, tasked.id, [{ op: 'update', entity: 'tasks', id: task.body.data.id, expectedVersion: task.body.data.version, data: { status: 'in-progress' } }, add(tasked.id)]);
      expect(reopened.codes).toContain('wait.in_past');
    } finally { await r.close(); }
  });

  it('OWN-D177-AC-07 [api] it is said where a past wait truly changes nothing: a completed, a cancelled and a deferred project, and finished work whose recorded finish is not before the wait ended', async () => {
    const r = await refApp({ label: 'own177closed', clock: CLOCK });
    try {
      for (const lifecycle of ['complete', 'cancelled', 'deferred']) {
        const p = await project(r, { startDate: '2026-11-02', sizeDays: 10, remainingDays: 0, lifecycle: 'active' });
        const held = (await wait(r, p.key, '2026-12-03', 10)).data as Row; // reaches past today
        const now = (await r.call('GET', `/projects/${p.key}`)).body.data as Row;
        const closed = await r.call('PATCH', `/projects/${p.key}`, { ifMatch: now.version, body: { lifecycle, closure: { date: '2026-12-04', outcome: 'Closed for a test.' } } });
        expect(closed.status, JSON.stringify(closed.body)).toBe(200);
        expect(await dry(r, p.id, [update(held, { days: 2 })]), lifecycle).toEqual({ codes: ['wait.in_past'], move: null });
        expect(await dry(r, p.id, [{ op: 'create', entity: 'waits', data: { projectId: p.id, name: 'Old', startDate: '2026-11-09', days: 5 } }]), lifecycle).toEqual({ codes: ['wait.in_past'], move: null });
      }
      const p = await project(r, { startDate: '2026-11-02' });
      const task = await r.call('POST', `/projects/${p.key}/tasks`, { body: { name: 'Build', effortDays: 3, status: 'done', actualFinish: '2026-11-20' } });
      expect(task.status, JSON.stringify(task.body)).toBe(201);
      const add = (startDate: string, days: number): Row => ({ op: 'create', entity: 'waits', data: { projectId: p.id, name: 'Old', startDate, days } });
      expect(await dry(r, p.id, [add('2026-11-09', 5)])).toEqual({ codes: ['wait.in_past'], move: null });
      expect(await dry(r, p.id, [add('2026-11-20', 1)])).toEqual({ codes: ['wait.in_past'], move: null }); // it ends on that very day
      const late = (await wait(r, p.key, '2026-11-23', 1)).data as Row;
      const back = await dry(r, p.id, [update(late, { startDate: '2026-11-09' })]); // it held the End date before
      expect(back).toEqual({ codes: [], move: ['2026-11-23', '2026-11-20'] });
    } finally { await r.close(); }
  });

  it('OWN-D177-AC-03 [api] a start move that carries a wait into the past, and the delete of a wait, never say it', async () => {
    const r = await refApp({ label: 'own177carry', clock: CLOCK });
    try {
      const p = await project(r, { startDate: '2026-12-01', sizeDays: 20 });
      const held = (await wait(r, p.key, '2026-12-03', 5)).data as Row;
      const now = (await r.call('GET', `/projects/${p.key}`)).body.data as Row;
      const earlier: Row = { op: 'update', entity: 'projects', id: p.id, expectedVersion: now.version, data: { startDate: '2026-11-02' } };
      const carried = await dry(r, p.id, [earlier]);
      expect(carried.move).not.toBeNull(); // the wait ends in November now
      expect(carried.codes).not.toContain('wait.in_past');
      // the same with the wait's new start in the request: then the wait itself is judged
      const both = await dry(r, p.id, [earlier, update(held, { startDate: '2026-11-04' })]);
      expect(both.move).not.toBeNull();
      expect(both.codes).not.toContain('wait.in_past');
      const removed = await dry(r, p.id, [{ op: 'delete', entity: 'waits', id: held.id, expectedVersion: held.version }]);
      expect(removed.move).not.toBeNull();
      expect(removed.codes).not.toContain('wait.in_past');
    } finally { await r.close(); }
  });
});

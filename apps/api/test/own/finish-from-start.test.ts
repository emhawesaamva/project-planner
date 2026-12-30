// OWN-D87: over the REST surface, a project whose tasks are all done with no finish date has the same End date on every day it is read: its planned
// finish, counted from the start. An entered finish date takes over, and clearing it brings the planned finish back. Synthetic data only.
import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { refApp } from '../support/ref.ts';
import { makeProject } from '../support/projects.ts';

afterAll(dropTestDbs);

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- response members are read by path
const REASON = 'OWN-D87 test.';

describe('OWN-D87 the End date of a project whose work is done', () => {
  it('OWN-D87 [api] every task done and no finish date: the same End date weeks apart; an entered finish date takes over', async () => {
    const at = { day: '2026-12-04' };
    const r = await refApp({ label: 'own87', clock: { now: () => new Date(`${at.day}T15:00:00Z`) } });
    try {
      const ok = async (answer: Promise<{ status: number; body: Row }>, status: number): Promise<Row> => { const got = await answer; expect(got.status, JSON.stringify(got.body)).toBe(status); return got.body.data as Row; };
      const person = await ok(r.call('POST', '/people', { body: { name: 'Avery Own87', kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }] } }), 201);
      const p = await makeProject(r, { type: 'work', lifecycle: 'active', startDate: '2026-11-23' });
      await ok(r.call('POST', `/projects/${p.key}/assignments`, { body: { personId: person.id, allocationPercent: 100 } }), 201);
      const tasks = [];
      for (const [name, effortDays] of [['Design', 3], ['Build', 4]] as const) tasks.push(await ok(r.call('POST', `/projects/${p.key}/tasks`, { body: { name, effortDays, reason: REASON } }), 201));
      const end = async (): Promise<Row> => (await ok(r.call('GET', `/plan/projects/${p.key}`), 200)).schedule as Row;
      expect((await end()).finish).toBe('2026-12-14'); // open: 7 days from Fri 12/4
      for (const task of tasks) await ok(r.call('POST', `/tasks/${task.id}/status`, { ifMatch: task.version, body: { status: 'done' } }), 200);
      const last = tasks[1] as Row;
      expect((await end()).finish).toBe('2026-12-04'); // owner 2026-12-30: the last open task finished today; cleared, no finish day is left
      await ok(r.call('PATCH', `/tasks/${last.id}`, { ifMatch: (await ok(r.call('GET', `/tasks/${last.id}`), 200)).version, body: { actualFinish: null, reason: REASON } }), 200);

      for (const day of ['2026-12-04', '2026-12-05', '2027-01-20']) { // 7 days at 100% from Mon 11/23 = Thu 12/3 (11/26 and 11/27 are holidays, OWN-D99)
        at.day = day;
        expect(await end(), day).toMatchObject({ remainingDays: 0, effortFinish: '2026-12-03', finish: '2026-12-03', driver: 'effort' });
      }
      const build = tasks[1] as Row;
      const patch = async (actualFinish: string | null) => ok(r.call('PATCH', `/tasks/${build.id}`, { ifMatch: (await ok(r.call('GET', `/tasks/${build.id}`), 200)).version, body: { actualFinish, reason: REASON } }), 200);
      await patch('2026-12-10');
      expect((await end()).finish).toBe('2026-12-10');
      await patch(null);
      expect((await end()).finish).toBe('2026-12-03');
    } finally { await r.close(); }
  });
});

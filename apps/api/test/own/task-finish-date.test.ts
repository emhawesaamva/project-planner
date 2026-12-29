// OWN-D86: marking a task done records no finish date, on any channel; `actualFinish` is written only when it is sent. The other rules of the date
// stay: it needs status done, it is not after today, and leaving done clears it. Milestones keep OWN-D80 (`calculated-milestones.test.ts`).
import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { refApp } from '../support/ref.ts';
import { makeProject } from '../support/projects.ts';
import { fixedClock } from '../../src/services/clock.ts';
import { startHarness } from '../p12/harness.ts';

afterAll(dropTestDbs);

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const REASON = 'OWN-D86 test.';

describe('OWN-D86 the finish date of a task', () => {
  it('OWN-D86 [api] done without a date records none and defaults nothing; a sent date is stored, kept, corrected and cleared; leaving done clears it; a future date and a date without done are refused', async () => {
    const r = await refApp({ label: 'own86', clock: fixedClock(new Date('2026-12-04T15:00:00Z')) });
    try {
      const p = await makeProject(r, { type: 'work' });
      const made = await r.call('POST', `/projects/${p.key}/tasks`, { body: { name: 'Build', effortDays: 2, reason: REASON } });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      const id = made.body.data.id as string;
      const task = async (): Promise<Row> => (await r.call('GET', `/tasks/${id}`)).body.data as Row;
      const setStatus = async (body: Row) => r.call('POST', `/tasks/${id}/status`, { ifMatch: (await task()).version, body });
      const patch = async (body: Row) => r.call('PATCH', `/tasks/${id}`, { ifMatch: (await task()).version, body: { reason: REASON, ...body } });

      const plain = await setStatus({ status: 'done' });
      expect(plain.status, JSON.stringify(plain.body)).toBe(200);
      expect(plain.body.data).toMatchObject({ status: 'done', actualFinish: null });
      expect(plain.body.meta?.defaulted).toBeUndefined();
      expect(await task()).toMatchObject({ status: 'done', actualFinish: null });

      expect((await patch({ actualFinish: '2026-12-02' })).body.data).toMatchObject({ status: 'done', actualFinish: '2026-12-02' });
      expect((await patch({ name: 'Build it' })).body.data.actualFinish).toBe('2026-12-02');
      expect((await patch({ actualFinish: null })).body.data).toMatchObject({ status: 'done', actualFinish: null });

      expect((await patch({ status: 'in-progress' })).body.data).toMatchObject({ status: 'in-progress', actualFinish: null });
      expect((await patch({ status: 'done' })).body.data).toMatchObject({ status: 'done', actualFinish: null }); // PATCH stamps nothing either
      expect((await setStatus({ status: 'not-started' })).body.data.actualFinish).toBeNull();

      const refused = async (answer: Promise<{ status: number; body: Row }>, code: string) => {
        const got = await answer;
        expect(got.status, JSON.stringify(got.body)).toBe(422);
        expect((got.body.errors as Row[]).map((error) => error.code)).toContain(code);
      };
      await refused(patch({ actualFinish: '2026-12-02' }), 'task.actual_finish_requires_done');
      await refused(setStatus({ status: 'done', actualFinish: '2026-12-05' }), 'task.actual_finish_future');
      expect((await task()).status).toBe('not-started');

      expect((await setStatus({ status: 'done', actualFinish: '2026-12-01' })).body.data).toMatchObject({ status: 'done', actualFinish: '2026-12-01' });
      expect((await setStatus({ status: 'done' })).body.data.actualFinish).toBe('2026-12-01'); // already done: the date stays
      await refused(patch({ actualFinish: '2026-12-05' }), 'task.actual_finish_future');
      expect((await setStatus({ status: 'in-progress' })).body.data).toMatchObject({ status: 'in-progress', actualFinish: null });
      expect((await task()).actualFinish).toBeNull();

      const operations = [{ op: 'update', entity: 'tasks', id, expectedVersion: (await task()).version, data: { status: 'done' } }];
      const applied = await r.call('POST', '/changes', { body: { operations, reason: REASON } });
      expect(applied.status, JSON.stringify(applied.body)).toBe(201);
      expect(await task()).toMatchObject({ status: 'done', actualFinish: null });
    } finally { await r.close(); }
  });

  it('OWN-D86 [mcp] update_task_status: the dry run and the write show no finish date when none is sent, and the sent one when it is', async () => {
    const h = await startHarness('own86mcp');
    try {
      const client = await h.connect();
      const call = async (name: string, args: Row): Promise<Row> => { const result = await client.callTool({ name, arguments: args }); expect(result.isError === true, JSON.stringify(result.structuredContent).slice(0, 400)).toBe(false); return result.structuredContent as Row; };
      const open = (await h.db.collection('tasks').findOne({ status: 'not-started' })) as unknown as Row;
      const args = { taskId: open._id, status: 'done', expectedVersion: open.version };
      const changes = (dry: Row): Row[] => (dry.data.records as Row[]).flatMap((record) => record.changes as Row[]);

      const dry = await call('update_task_status', { ...args, dryRun: true });
      expect(changes(dry).map((change) => change.path)).toContain('/status');
      expect(changes(dry).filter((change) => change.path === '/actualFinish' && change.after !== null)).toEqual([]);
      const dated = await call('update_task_status', { ...args, actualFinish: '2026-01-15', dryRun: true });
      expect(changes(dated)).toEqual(expect.arrayContaining([expect.objectContaining({ path: '/actualFinish', after: '2026-01-15' })]));

      const written = await call('update_task_status', args);
      expect(written.data).toMatchObject({ status: 'done' });
      expect(written.data.actualFinish ?? null).toBeNull();
      expect(written.meta?.defaulted).toBeUndefined();
      expect(await h.db.collection('tasks').findOne({ _id: open._id as never })).toMatchObject({ status: 'done', actualFinish: null });
    } finally { await h.close(); }
  });
});

// OWN-D86: marking a task done records no finish date, on any channel; `actualFinish` is written only when it is sent. Owner 2026-12-30: but for the last open
// task of a project, which gets today, so the End date does not move later. The other rules of the date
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

describe('owner 2026-12-30: the last open task of a project done with no finish day', () => {
  /** Today is Fri 2026-12-04. Two tasks of 5 days from Mon 11/30 at 50%: the planned finish of the 10 days is far later than today. */
  async function early(label: string) {
    const r = await refApp({ label, clock: fixedClock(new Date('2026-12-04T15:00:00Z')) });
    const ok = async (answer: Promise<{ status: number; body: Row }>): Promise<Row> => { const got = await answer; expect(got.status, JSON.stringify(got.body)).toBeLessThan(300); return got.body; };
    const person = (await ok(r.call('POST', '/people', { body: { name: 'Avery Last', kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }] } }))).data;
    const p = await makeProject(r, { type: 'work', lifecycle: 'active', startDate: '2026-11-30' });
    await ok(r.call('POST', `/projects/${p.key}/assignments`, { body: { personId: person.id, allocationPercent: 50 } }));
    const ids: string[] = [];
    for (const name of ['Design', 'Build']) ids.push((await ok(r.call('POST', `/projects/${p.key}/tasks`, { body: { name, effortDays: 5, reason: REASON } }))).data.id);
    const [design, build] = ids as [string, string];
    const task = async (id: string): Promise<Row> => (await ok(r.call('GET', `/tasks/${id}`))).data;
    const finish = async (): Promise<string> => (await ok(r.call('GET', `/plan/projects/${p.key}`))).data.schedule.finish;
    const done = async (id: string, more: Row = {}) => ok(r.call('POST', `/tasks/${id}/status`, { ifMatch: (await task(id)).version, body: { status: 'done', ...more } }));
    const op = async (id: string, data: Row): Promise<Row> => ({ op: 'update', entity: 'tasks', id, expectedVersion: (await task(id)).version, data });
    const preview = async (operations: Row[]): Promise<Row> => (await ok(r.call('POST', '/changes/preview', { body: { operations, reason: REASON } }))).data;
    return { r, ok, p, design, build, task, finish, done, op, preview };
  }

  it('[api] it finished today: the End date is today and not the later planned finish; the preview says the same before; one undo takes the day away', async () => {
    const { r, ok, p, design, build, task, finish, done, op, preview } = await early('last1');
    try {
      await done(design);
      expect((await task(design)).actualFinish).toBeNull(); // another task is open
      const before = await finish();
      expect(before > '2026-12-04').toBe(true);

      const dry = await preview([await op(build, { status: 'done' })]);
      expect(dry.impact.finishChanges).toMatchObject([{ projectId: p.id, before, after: '2026-12-04' }]);
      expect(await task(build)).toMatchObject({ status: 'not-started', actualFinish: null });
      const written = await done(build);
      expect(written.data).toMatchObject({ status: 'done', actualFinish: '2026-12-04' });
      expect(await finish()).toBe('2026-12-04');

      // what it was before the rule: with no finish day the End date is the planned finish, ten days at 50% from 11/30, which is later than it was with work open
      const cleared = await preview([await op(build, { actualFinish: null })]);
      expect(cleared.impact.finishChanges[0].after > before).toBe(true);

      await ok(r.call('POST', `/changes/${written.changeSetId as string}/undo`, { body: { reason: REASON } }));
      expect(await task(build)).toMatchObject({ status: 'not-started', actualFinish: null });
      expect(await finish()).toBe(before);
    } finally { await r.close(); }
  });

  it('[api] a sent day stands; a cleared day stays cleared; an undo that makes a task done again invents no day; a task added as done gets none', async () => {
    const { r, ok, p, design, build, task, done, op } = await early('last2');
    try {
      await done(design, { actualFinish: '2026-12-01' });
      expect((await done(build, { actualFinish: '2026-12-02' })).data.actualFinish).toBe('2026-12-02');
      await ok(r.call('PATCH', `/tasks/${build}`, { ifMatch: (await task(build)).version, body: { actualFinish: null, reason: REASON } }));
      expect((await task(build)).actualFinish).toBeNull();
      const opened = await ok(r.call('POST', '/changes', { body: { operations: [await op(build, { status: 'in-progress' })], reason: REASON } }));
      await ok(r.call('POST', `/changes/${(opened.changeSetId ?? opened.data.changeSetId) as string}/undo`, { body: { reason: REASON } }));
      expect(await task(build)).toMatchObject({ status: 'done', actualFinish: null });
      const added = await ok(r.call('POST', `/projects/${p.key}/tasks`, { body: { name: 'Copied', effortDays: 1, status: 'done', reason: REASON } }));
      expect(added.data.actualFinish).toBeNull();
    } finally { await r.close(); }
  });

  it('[api] several done in one change set: the last of them gets the day; one still open, or opened in the same set, and none does; a project closed in the same set keeps its closure date', async () => {
    const { r, ok, p, design, build, task, finish, op, preview } = await early('last3');
    try {
      const days = async (operations: Row[]): Promise<unknown[]> => ((await preview(operations)).records as Row[]).flatMap((record) => (record.changes as Row[]).filter((change) => change.path === '/actualFinish').map((change) => [record.id ?? record.entityId, change.after]));
      const both = [await op(design, { status: 'done' }), await op(build, { status: 'done' })];
      expect(await days(both)).toEqual([[build, '2026-12-04']]);
      expect(await days([both[0] as Row])).toEqual([]);
      expect(await days([...both, { op: 'create', entity: 'tasks', data: { projectId: p.id, name: 'One more', effortDays: 1 } }])).toEqual([]);
      const project = (await ok(r.call('GET', `/projects/${p.key}`))).data;
      const close = { op: 'update', entity: 'projects', id: p.id, expectedVersion: project.version, data: { lifecycle: 'complete', closure: { date: '2026-12-02' } } };
      await ok(r.call('POST', '/changes', { body: { operations: [close, ...both], reason: REASON } }));
      expect((await task(build)).actualFinish).toBeNull();
      expect(await finish()).toBe('2026-12-02');
    } finally { await r.close(); }
  });
});

describe('OWN-D86 the finish date of a task', () => {
  it('OWN-D86 [api] done without a date records none and defaults nothing; a sent date is stored, kept, corrected and cleared; leaving done clears it; a future date and a date without done are refused', async () => {
    const r = await refApp({ label: 'own86', clock: fixedClock(new Date('2026-12-04T15:00:00Z')) });
    try {
      const p = await makeProject(r, { type: 'work' });
      const made = await r.call('POST', `/projects/${p.key}/tasks`, { body: { name: 'Build', effortDays: 2, reason: REASON } });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      const id = made.body.data.id as string;
      expect((await r.call('POST', `/projects/${p.key}/tasks`, { body: { name: 'Still open', effortDays: 1, reason: REASON } })).status).toBe(201); // so Build is never the last open task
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

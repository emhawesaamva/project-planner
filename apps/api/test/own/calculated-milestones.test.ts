// OWN-D80 (C4-1, C4-2, C4-5): calculated milestone dates over the REST surface and MCP: the planned date in every read model, "Back to
// calculated" (`date` null) with its dry run, and the date an undated milestone gets when it is marked done. Synthetic data only.
import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';
import { makeProject } from '../support/projects.ts';
import { startHarness } from '../p12/harness.ts';

afterAll(dropTestDbs);

const REASON = 'Asked by the owner.';
const ok = (response: { status: number; body: unknown }, status = 201) => expect(response.status, JSON.stringify(response.body)).toBe(status);
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- response members are read by path
/** A server clock the test can move to another day. */
const movable = (day: string) => { const at = { day }; return { at, clock: { now: () => new Date(`${at.day}T15:00:00Z`) } }; };

/**
 * A work project that started Mon 2026-11-23, one person at 100%: Kickoff (dated 11/25, done; 3 days, done), then two undated: Build (5 days,
 * not done) and Accept (no task). Planned (OWN-D95: the work left, from the later of the start and today) on Fri 12/4: Build 5 days = Thu 12/10; Accept the
 * same as Build. Kickoff, all done with no finish day, reads 12/4 behind its own date.
 */
async function started(r: Ref) {
  const person = await r.call('POST', '/people', { body: { name: `Person ${Math.random().toString(36).slice(2, 8)}`, kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }] } });
  ok(person);
  const p = await makeProject(r, { type: 'work', lifecycle: 'active', startDate: '2026-11-23' });
  const assignment = await r.call('POST', `/projects/${p.key}/assignments`, { body: { personId: person.body.data.id, allocationPercent: 100 } });
  ok(assignment);
  const milestone = async (body: Row) => { const made = await r.call('POST', `/projects/${p.key}/milestones`, { body: { reason: REASON, ...body } }); ok(made); return made.body.data as Row; };
  const kickoff = await milestone({ name: 'Kickoff', date: '2026-11-25', status: 'done' });
  const build = await milestone({ name: 'Build' });
  const accept = await milestone({ name: 'Accept' });
  const task = async (name: string, milestoneId: string, effortDays: number, status = 'not-started') => { const made = await r.call('POST', `/projects/${p.key}/tasks`, { body: { name, milestoneId, effortDays, status, reason: REASON } }); ok(made); return made.body.data as Row; };
  await task('k1', kickoff.id, 3, 'done');
  const b1 = await task('b1', build.id, 5);
  return { p, kickoff, build, accept, b1, assignment: assignment.body.data as Row };
}
const view = async (r: Ref, key: string): Promise<Row> => { const got = await r.call('GET', `/plan/projects/${key}`); ok(got, 200); return got.body.data; };
const record = async (r: Ref, id: string): Promise<Row> => (await r.call('GET', `/milestones/${id}`)).body.data;
const preview = async (r: Ref, operations: Row[]): Promise<Row> => { const got = await r.call('POST', '/changes/preview', { body: { operations } }); ok(got, 200); return got.body.data; };

describe('OWN-D80 calculated milestone dates in the read models', () => {
  it('OWN-D80 [api] the planned date is in plan.project, sizing, roadmap, projects, goals, events, quarters and notes, marked calculated; it moves with the End date, and stands on the finish day once its tasks are done (OWN-D95)', async () => {
    const { at, clock } = movable('2026-12-04');
    const r = await refApp({ label: 'own80read', clock });
    try {
      const goal = await r.call('POST', '/goals', { body: { name: 'Goal 80', color: '#336699' } });
      ok(goal);
      const j = await started(r);
      const doc = (await r.call('GET', `/projects/${j.p.key}`)).body.data;
      ok(await r.call('PATCH', `/projects/${j.p.key}`, { ifMatch: doc.version, body: { goalIds: [goal.body.data.id], reason: REASON } }), 200);

      let plan = await view(r, j.p.key);
      const of = (rows: Row[], id: string) => rows.find((m) => (m.id ?? m.milestoneId) === id) as Row;
      expect([of(plan.milestones, j.kickoff.id), of(plan.milestones, j.build.id), of(plan.milestones, j.accept.id)].map((m) => [m.date, m.plannedDate, m.taskEnd])).toEqual([
        ['2026-11-25', '2026-12-04', null], [null, '2026-12-10', '2026-12-10'], [null, '2026-12-10', null], // 5 days from Fri 12/4
      ]);
      expect(plan.schedule).toMatchObject({ finish: '2026-12-10', driver: 'effort', lastMilestoneDate: '2026-11-25' }); // a calculated date holds no End date: it lands on it
      expect(plan.scheduleNotes.filter((n: Row) => n.code === 'milestone.past_not_done')).toEqual([]);
      at.day = '2026-12-09';
      plan = await view(r, j.p.key);
      expect(of(plan.milestones, j.build.id)).toMatchObject({ plannedDate: '2026-12-15', taskEnd: '2026-12-15' });
      expect(plan.schedule.finish).toBe('2026-12-15');
      at.day = '2026-12-04';

      // its task finished on Wed 12/2 and it is not marked done: it stands there, in the past, in every read model
      ok(await r.call('POST', `/tasks/${j.b1.id}/status`, { ifMatch: j.b1.version, body: { status: 'done', actualFinish: '2026-12-02' } }), 200);
      plan = await view(r, j.p.key);
      expect(plan.datedItems.filter((e: Row) => e.type === 'milestone').map((e: Row) => [e.refId, e.date, e.calculated ?? false])).toEqual([[j.kickoff.id, '2026-11-25', false], [j.build.id, '2026-12-02', true], [j.accept.id, '2026-12-02', true]]);
      expect(plan.scheduleNotes.filter((n: Row) => n.code === 'milestone.past_not_done').map((n: Row) => n.milestoneId)).toEqual([j.build.id, j.accept.id]);
      expect(plan.schedule).toMatchObject({ finish: '2026-12-02', driver: 'effort', lastMilestoneDate: '2026-11-25' });

      const sizing = (await r.call('GET', `/plan/sizing/${j.p.key}`)).body.data;
      expect(of(sizing.milestones, j.build.id)).toMatchObject({ number: 2, date: null, plannedDate: '2026-12-02', taskEnd: null });
      const roadmap = (await r.call('GET', '/plan/roadmap', { query: { from: '2026-11', to: '2027-04' } })).body.data;
      const row = roadmap.rows.find((x: Row) => x.type === 'project').project;
      expect(of(row.milestones, j.build.id)).toMatchObject({ date: null, plannedDate: '2026-12-02', state: 'late' });
      expect(of(row.milestones, j.build.id).x).toBeGreaterThan(0);
      const narrow = (await r.call('GET', '/plan/roadmap', { query: { from: '2027-01', to: '2027-04' } })).body.data;
      expect(narrow.rows.find((x: Row) => x.type === 'project').project.milestonesOutsideRange).toBe(3);

      const next = { id: j.build.id, date: '2026-12-02', calculated: true };
      expect((await r.call('GET', '/plan/projects')).body.data[0].nextMilestone).toMatchObject(next);
      expect((await r.call('GET', '/plan/goals')).body.data.goals[0].nextMilestone).toMatchObject({ milestoneId: j.build.id, date: '2026-12-02', calculated: true });
      const events = (await r.call('GET', '/plan/events', { query: { from: '2026-11', to: '2027-04', types: 'milestone' } })).body.data;
      expect(of(events.map((e: Row) => ({ ...e, id: e.refId })), j.build.id)).toMatchObject({ date: '2026-12-02', calculated: true, label: expect.stringContaining('milestone 2: Build') });
      const quarters = (await r.call('GET', '/plan/quarters')).body.data;
      expect(quarters.quarters[0].projects[0].items.map((i: Row) => i.refId)).toContain(j.build.id);
      const notes = (await r.call('GET', '/plan/schedule-notes', { query: { code: 'milestone.past_not_done' } })).body.data.notes;
      expect(notes[0]).toMatchObject({ milestoneId: j.build.id, date: '2026-12-02', calculated: true });
      expect((await r.call('GET', '/plan/summary')).body.data).toMatchObject({ overdueMilestones: 2, counts: { milestones: { withoutDate: 2 } } });
      // the record itself has no date: nothing is stored
      expect((await record(r, j.build.id)).date).toBeNull();
    } finally { await r.close(); }
  });

  it('OWN-D80 [api] a dry run lists the planned dates that move, marked calculated: task days, a new and a deleted task, an allocation, a capacity, the start and a wait', async () => {
    const { clock } = movable('2026-12-04');
    const r = await refApp({ label: 'own80dry', clock });
    try {
      const j = await started(r);
      const doc = (await r.call('GET', `/projects/${j.p.key}`)).body.data;
      const person = (await r.call('GET', `/people/${j.assignment.personId}`)).body.data;
      const moves = async (operation: Row) => {
        const data = await preview(r, [operation]);
        expect(data.valid, JSON.stringify(data.errors)).toBe(true);
        return (data.impact.milestoneChanges as Row[]).filter((c) => c.plannedDateBefore !== c.plannedDateAfter).map((c) => [c.name, c.plannedDateBefore, c.plannedDateAfter, c.calculated, c.beforeTaskEnd]);
      };
      const both = (after: string) => [['Build', '2026-12-10', after, true, false], ['Accept', '2026-12-10', after, true, false]];
      expect(await moves({ op: 'update', entity: 'tasks', id: j.b1.id, expectedVersion: j.b1.version, data: { effortDays: 7 } })).toEqual(both('2026-12-14')); // 7 days from Fri 12/4
      expect(await moves({ op: 'create', entity: 'tasks', data: { projectId: j.p.id, name: 'b2', milestoneId: j.build.id, effortDays: 1 } })).toEqual(both('2026-12-11'));
      expect(await moves({ op: 'delete', entity: 'tasks', id: j.b1.id, expectedVersion: j.b1.version })).toEqual(both('2026-11-25')); // no task left: the date of Kickoff
      expect(await moves({ op: 'update', entity: 'assignments', id: j.assignment.id, expectedVersion: j.assignment.version, data: { allocationPercent: 50 } })).toEqual(both('2026-12-17')); // 10 working days
      expect(await moves({ op: 'update', entity: 'people', id: person.id, expectedVersion: person.version, data: { capacity: [{ from: '2026-01-01', percent: 50, note: null }] } })).toEqual(both('2026-12-17'));
      expect(await moves({ op: 'create', entity: 'waits', data: { projectId: j.p.id, name: 'Vendor', startDate: '2026-12-07', days: 2 } })).toEqual(both('2026-12-14'));
      expect(await moves({ op: 'update', entity: 'projects', id: doc.id, expectedVersion: doc.version, data: { startDate: '2026-12-07' } })).toEqual(both('2026-12-11'));
      expect(await moves({ op: 'update', entity: 'projects', id: doc.id, expectedVersion: doc.version, data: { startDate: '2026-11-30' } })).toEqual([]); // still before today
      // marking the task done: the finish day entered with it, else today
      expect(await moves({ op: 'update', entity: 'tasks', id: j.b1.id, expectedVersion: j.b1.version, data: { status: 'done', actualFinish: '2026-12-02' } })).toEqual(both('2026-12-02'));
      expect(await moves({ op: 'update', entity: 'tasks', id: j.b1.id, expectedVersion: j.b1.version, data: { status: 'done' } })).toEqual(both('2026-12-04'));
    } finally { await r.close(); }
  });
});

describe('OWN-D80 pin and back to calculated', () => {
  it('OWN-D80 [api] clearing a date shows the date it will read and the End date it lets go; the write is one undoable change; a deadline is refused', async () => {
    const { clock } = movable('2026-12-04');
    const r = await refApp({ label: 'own80unpin', clock });
    try {
      const j = await started(r);
      // Build pinned at 1/15 holds the End date; it stands before Accept
      const pinned = await r.call('PATCH', `/milestones/${j.build.id}`, { ifMatch: j.build.version, body: { date: '2027-01-15', reason: REASON } });
      ok(pinned, 200);
      expect((await view(r, j.p.key)).schedule).toMatchObject({ finish: '2027-01-15', driver: 'milestone' });
      const clear = { op: 'update', entity: 'milestones', id: j.build.id, expectedVersion: pinned.body.data.version, data: { date: null } };
      const dry = await preview(r, [clear]);
      expect(dry.impact.finishChanges).toEqual([expect.objectContaining({ before: '2027-01-15', after: '2026-12-10' })]);
      const change = dry.impact.milestoneChanges.find((c: Row) => c.milestoneId === j.build.id);
      expect(change).toMatchObject({ dateBefore: '2027-01-15', dateAfter: null, plannedDateAfter: '2026-12-10', calculated: true, beforeTaskEnd: false });
      const cleared = await r.call('PATCH', `/milestones/${j.build.id}`, { ifMatch: pinned.body.data.version, body: { date: null, reason: REASON } });
      ok(cleared, 200);
      const read = (await view(r, j.p.key)).milestones.find((m: Row) => m.id === j.build.id);
      expect(read).toMatchObject({ date: null, plannedDate: change.plannedDateAfter });
      ok(await r.call('POST', `/changes/${cleared.body.changeSetId}/undo`, { body: { reason: REASON } }));
      expect((await record(r, j.build.id)).date).toBe('2027-01-15');

      const deadline = await r.call('POST', `/projects/${j.p.key}/milestones`, { body: { name: 'Contract', kind: 'deadline', deadlineType: 'hard', date: '2027-02-26', reason: REASON } });
      ok(deadline);
      const refused = await r.call('PATCH', `/milestones/${deadline.body.data.id}`, { ifMatch: deadline.body.data.version, body: { date: null, reason: REASON } });
      expect(refused.status).toBe(422);
      expect(refused.body.errors[0].code).toBe('milestone.date_required');
    } finally { await r.close(); }
  });

  it('OWN-D80 [api] a milestone cleared in the middle of the order keeps its place (OWN-D85): it gets the date the dry run said, the planned date it had while pinned', async () => {
    const { clock } = movable('2026-12-04');
    const r = await refApp({ label: 'own80middle', clock });
    try {
      const j = await started(r);
      const last = await r.call('POST', `/projects/${j.p.key}/milestones`, { body: { name: 'Last', date: '2027-02-01', reason: REASON } });
      ok(last);
      ok(await r.call('POST', `/projects/${j.p.key}/tasks`, { body: { name: 'l1', milestoneId: last.body.data.id, effortDays: 4, reason: REASON } }));
      const pinned = await r.call('PATCH', `/milestones/${j.build.id}`, { ifMatch: j.build.version, body: { date: '2027-01-15', reason: REASON } });
      ok(pinned, 200);
      const before = (await view(r, j.p.key)).milestones.find((m: Row) => m.id === j.build.id).plannedDate;
      expect(before).toBe('2026-12-10'); // Build 5 days from Fri 12/4
      const dry = await preview(r, [{ op: 'update', entity: 'milestones', id: j.build.id, expectedVersion: pinned.body.data.version, data: { date: null } }]);
      const said = dry.impact.milestoneChanges.find((c: Row) => c.milestoneId === j.build.id).plannedDateAfter;
      expect(said).toBe(before); // still number 2, before Last
      ok(await r.call('PATCH', `/milestones/${j.build.id}`, { ifMatch: pinned.body.data.version, body: { date: null, reason: REASON } }), 200);
      expect((await view(r, j.p.key)).milestones.find((m: Row) => m.id === j.build.id).plannedDate).toBe(said);
    } finally { await r.close(); }
  });
});

describe('OWN-D80 marking an undated milestone done dates it at its calculated date', () => {
  it('OWN-D80 [api] status route, update and changes.apply agree; the date is a side effect; undo restores both; reopening keeps it; clearing then works', async () => {
    const { at, clock } = movable('2026-12-04');
    const r = await refApp({ label: 'own80done', clock });
    try {
      const j = await started(r);
      const done = await r.call('POST', `/milestones/${j.build.id}/status`, { ifMatch: j.build.version, body: { status: 'done' } });
      ok(done, 200);
      expect(done.body.data).toMatchObject({ status: 'done', date: '2026-12-10' });
      expect(done.body.meta.sideEffects).toEqual([{ entity: 'milestones', id: j.build.id, field: 'date', before: null, after: '2026-12-10' }]);
      const undone = await r.call('POST', `/changes/${done.body.changeSetId}/undo`, { body: { reason: REASON } });
      ok(undone);
      expect(await record(r, j.build.id)).toMatchObject({ status: 'upcoming', date: null });
      ok(await r.call('POST', `/changes/${done.body.changeSetId}/redo`, { body: { reason: REASON } }));
      expect(await record(r, j.build.id)).toMatchObject({ status: 'done', date: '2026-12-10' });

      // reopened on another day: the date stays; done again: it has a date, so nothing is set; cleared while open: calculated
      at.day = '2026-12-08';
      let doc = await record(r, j.build.id);
      const reopened = await r.call('POST', `/milestones/${j.build.id}/status`, { ifMatch: doc.version, body: { status: 'upcoming' } });
      expect(reopened.body.data).toMatchObject({ status: 'upcoming', date: '2026-12-10' });
      const again = await r.call('PATCH', `/milestones/${j.build.id}`, { ifMatch: reopened.body.data.version, body: { status: 'done' } });
      ok(again, 200);
      expect(again.body.data).toMatchObject({ status: 'done', date: '2026-12-10' });
      expect(again.body.meta?.sideEffects ?? []).toEqual([]);
      doc = await record(r, j.build.id);
      // a done milestone keeps its date, on every route; reopening it in the same operation lets it go
      const kept = await r.call('PATCH', `/milestones/${j.build.id}`, { ifMatch: doc.version, body: { date: null, reason: REASON } });
      expect([kept.status, kept.body.errors?.[0]?.code, kept.body.errors?.[0]?.path]).toEqual([422, 'milestone.date_required', '/operations/0/data/date']);
      const applied = await r.call('POST', '/changes', { body: { reason: REASON, operations: [{ op: 'update', entity: 'milestones', id: j.build.id, expectedVersion: doc.version, data: { date: null } }] } });
      expect([applied.status, applied.body.errors?.[0]?.code]).toEqual([422, 'milestone.date_required']);
      expect(await record(r, j.build.id)).toMatchObject({ status: 'done', date: '2026-12-10' });
      ok(await r.call('POST', '/changes', { body: { reason: REASON, operations: [{ op: 'update', entity: 'milestones', id: j.build.id, expectedVersion: doc.version, data: { status: 'upcoming', date: null } }] } }));
      expect(await record(r, j.build.id)).toMatchObject({ status: 'upcoming', date: null });

      // milestones.update and changes.apply stamp it too; a date sent with the status wins, in one operation or two
      doc = await record(r, j.build.id);
      const patched = await r.call('PATCH', `/milestones/${j.build.id}`, { ifMatch: doc.version, body: { status: 'done' } });
      expect(patched.body.data).toMatchObject({ status: 'done', date: '2026-12-14' }); // 5 days from Tue 12/8
      const accept = await record(r, j.accept.id);
      ok(await r.call('POST', '/changes', { body: { reason: REASON, operations: [
        { op: 'update', entity: 'milestones', id: j.accept.id, expectedVersion: accept.version, data: { status: 'done' } }, { op: 'update', entity: 'milestones', id: j.accept.id, data: { date: '2026-12-07' } },
      ] } }));
      expect(await record(r, j.accept.id)).toMatchObject({ status: 'done', date: '2026-12-07' });
      const born = await r.call('POST', `/projects/${j.p.key}/milestones`, { body: { name: 'Born done', status: 'done', reason: REASON } });
      ok(born);
      expect(born.body.data.date).toBe('2026-12-07');
    } finally { await r.close(); }
  });

  it('OWN-D80 [api] a Saturday is kept as it is; the dry run shows the date and the End date it holds; done-and-undated rows from before the rule stay as they are', async () => {
    const { clock } = movable('2026-12-05'); // a Saturday
    const r = await refApp({ label: 'own80weekend', clock });
    try {
      const j = await started(r);
      const b1 = (await r.call('GET', `/tasks/${j.b1.id}`)).body.data;
      ok(await r.call('POST', `/tasks/${j.b1.id}/status`, { ifMatch: b1.version, body: { status: 'done', actualFinish: '2026-12-02' } }), 200);
      const operation = { op: 'update', entity: 'milestones', id: j.build.id, expectedVersion: j.build.version, data: { status: 'done' } };
      const dry = await preview(r, [operation]);
      expect(dry.valid).toBe(true);
      expect(dry.sideEffects).toEqual([{ entity: 'milestones', id: j.build.id, field: 'date', before: null, after: '2026-12-02' }]);
      expect(dry.records[0].changes).toEqual(expect.arrayContaining([{ path: '/date', before: null, after: '2026-12-02' }]));
      expect(dry.impact.finishChanges).toEqual([]); // owner 2026-12-22: the milestone takes its calculated date, the day the work ended, so the End date stays
      expect((await record(r, j.build.id)).date).toBeNull(); // a dry run writes nothing
      const done = await r.call('POST', `/milestones/${j.build.id}/status`, { ifMatch: j.build.version, body: { status: 'done' } });
      ok(done, 200);
      expect(done.body.data.date).toBe('2026-12-02');

      // one row done and undated before the rule: it keeps no date through a rename and a repeated "done", and reads its planned date
      await r.db.collection('milestones').updateOne({ _id: j.accept.id as never }, { $set: { status: 'done' } });
      const old = await record(r, j.accept.id);
      const renamed = await r.call('PATCH', `/milestones/${j.accept.id}`, { ifMatch: old.version, body: { name: 'Accepted', status: 'done', reason: REASON } });
      ok(renamed, 200);
      expect(renamed.body.data).toMatchObject({ name: 'Accepted', status: 'done', date: null });
      expect((await view(r, j.p.key)).milestones.find((m: Row) => m.id === j.accept.id)).toMatchObject({ date: null, plannedDate: '2026-12-02' });

      // an event's milestone still needs a date: nothing is made up for it
      const event = await makeProject(r, { type: 'event', startDate: '2027-03-01', finishDate: '2027-03-05' });
      const refused = await r.call('POST', `/projects/${event.key}/milestones`, { body: { name: 'E', status: 'done', reason: REASON } });
      expect(refused.status).toBe(422);
      expect(refused.body.errors[0].code).toBe('milestone.date_required');
    } finally { await r.close(); }
  });
});

describe('OWN-D95 marking a milestone done whose tasks are all done', () => {
  it('OWN-D95 [api] with no finish day entered it is dated the first open day from today, which the End date then follows; the dry run says both', async () => {
    const { clock } = movable('2026-12-05'); // a Saturday
    const r = await refApp({ label: 'own95done', clock });
    try {
      const j = await started(r);
      ok(await r.call('POST', `/tasks/${j.b1.id}/status`, { ifMatch: j.b1.version, body: { status: 'done' } }), 200);
      // owner 2026-12-30: the last open task gets today, and what is planned stands on it; the rule below is for a day that was taken out again
      const b1 = (await r.call('GET', `/tasks/${j.b1.id}`)).body.data as Row;
      expect(b1.actualFinish).toBe('2026-12-05');
      const dated = await view(r, j.p.key);
      expect(dated.milestones.find((m: Row) => m.id === j.build.id)).toMatchObject({ date: null, plannedDate: '2026-12-05' });
      expect(dated.schedule.finish).toBe('2026-12-05');
      ok(await r.call('PATCH', `/tasks/${j.b1.id}`, { ifMatch: b1.version, body: { actualFinish: null } }), 200);
      const plan = await view(r, j.p.key);
      expect(plan.milestones.find((m: Row) => m.id === j.build.id)).toMatchObject({ date: null, plannedDate: '2026-12-07', taskEnd: null });
      expect(plan.schedule.finish).toBe('2026-12-04'); // OWN-D87: 8 days from the start, over the holidays 11/26 and 11/27 (OWN-D99); the two counts differ here only
      const dry = await preview(r, [{ op: 'update', entity: 'milestones', id: j.build.id, expectedVersion: j.build.version, data: { status: 'done' } }]);
      expect(dry.sideEffects).toEqual([{ entity: 'milestones', id: j.build.id, field: 'date', before: null, after: '2026-12-07' }]);
      expect(dry.impact.finishChanges).toEqual([expect.objectContaining({ before: '2026-12-04', after: '2026-12-07' })]);
      const done = await r.call('POST', `/milestones/${j.build.id}/status`, { ifMatch: j.build.version, body: { status: 'done' } });
      ok(done, 200);
      expect(done.body.data.date).toBe('2026-12-07');
    } finally { await r.close(); }
  });
});

describe('OWN-D80 over MCP', () => {
  it('OWN-D80 [mcp] size_project gives plannedDate beside taskEnd; update_milestone_status dates an undated milestone in the dry run and in the write; date null makes it calculated', async () => {
    const h = await startHarness('own80mcp');
    try {
      const client = await h.connect();
      const ok_ = async (name: string, args: Row): Promise<Row> => { const result = await client.callTool({ name, arguments: args }); expect(result.isError === true, JSON.stringify(result.structuredContent).slice(0, 400)).toBe(false); return result.structuredContent as Row; };
      let found: { project: Row; milestone: Row } | null = null;
      for (const project of (await ok_('list_projects', { limit: 50 })).data as Row[]) {
        if (project.type !== 'work') continue;
        const sizing = (await ok_('size_project', { projectRef: project.id })).data as Row;
        const milestone = ((sizing.milestones ?? []) as Row[]).find((m) => m.plannedDate && m.status !== 'done');
        if (milestone) { found = { project, milestone }; break; }
      }
      if (found === null) throw new Error('the fixture has no work project with a planned milestone');
      const { milestoneId } = found.milestone;
      const undated = await ok_('update_milestone', { milestoneId, date: null, expectedVersion: found.milestone.milestoneVersion, reason: REASON });
      const today = (await ok_('plan_summary', {})).meta.today as string;
      const args = { milestoneId, status: 'done', expectedVersion: undated.data.version };
      const dry = await ok_('update_milestone_status', { ...args, dryRun: true });
      const planned = found.milestone.plannedDate as string; // owner 2026-12-22: the calculated date, not today
      expect(planned).not.toBe(today);
      expect(dry.data.sideEffects).toEqual([expect.objectContaining({ id: milestoneId, field: 'date', after: planned })]);
      expect((await ok_('update_milestone_status', args)).data).toMatchObject({ status: 'done', date: planned });
    } finally { await h.close(); }
  });
});

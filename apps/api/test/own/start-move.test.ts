// OWN-D62 (2026-12-21): the planner moves a project. Journeys over the REST surface: a start-date move carries the open milestones and
// the waits by the same number of working days, in one change set that one undo puts back; deadlines and done milestones stay; the
// project view offers each milestone's task end date, and writing it puts the last milestone on the End date.
import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';
import { makeProject } from '../support/projects.ts';
import { fixedClock } from '../../src/services/clock.ts';

afterAll(dropTestDbs);

const CLOCK = fixedClock(new Date('2026-12-21T12:00:00Z'));
const REASON = 'The team starts later.';
const ok = (response: { status: number; body: unknown }, status = 201) => expect(response.status, JSON.stringify(response.body)).toBe(status);

/** A work project starting Mon 2027-01-04 with one person at 50%: milestones A (Fri 01-15), B (Fri 01-29), C done (Wed 01-06), D undated; a hard deadline Fri 02-26; a wait of 3 days from Mon 01-18 (a holiday, so its days are 01-19 to 01-21, OWN-D99). */
async function journey(r: Ref) {
  const person = await r.call('POST', '/people', { body: { name: `Person ${Math.random().toString(36).slice(2, 8)}`, kind: 'team', capacity: [{ from: '2026-12-01', percent: 100 }] } });
  ok(person);
  const p = await makeProject(r, { type: 'work', startDate: '2027-01-04' });
  ok(await r.call('POST', `/projects/${p.key}/assignments`, { body: { personId: person.body.data.id, allocationPercent: 50 } }));
  const milestone = async (body: Record<string, unknown>) => { const made = await r.call('POST', `/projects/${p.key}/milestones`, { body: { reason: 'Set up.', ...body } }); ok(made); return made.body.data as { id: string; version: number }; };
  const a = await milestone({ name: 'A', date: '2027-01-15' });
  const b = await milestone({ name: 'B', date: '2027-01-29' });
  const c = await milestone({ name: 'C', date: '2027-01-06', status: 'done' });
  const d = await milestone({ name: 'D' });
  const deadline = await milestone({ name: 'Contract', kind: 'deadline', deadlineType: 'hard', date: '2027-02-26' });
  const wait = await r.call('POST', `/projects/${p.key}/waits`, { body: { name: 'Vendor', startDate: '2027-01-18', days: 3 } });
  ok(wait);
  const task = async (name: string, milestoneId: string, effortDays: number, status = 'not-started') => ok(await r.call('POST', `/projects/${p.key}/tasks`, { body: { name, milestoneId, effortDays, status, reason: 'Set up.' } }));
  await task('a1', a.id, 2);
  await task('a2', a.id, 1, 'done');
  await task('b1', b.id, 3);
  return { p, a, b, c, d, deadline, waitId: wait.body.data.id as string };
}
const dateOf = async (r: Ref, id: string): Promise<string | null> => (await r.call('GET', `/milestones/${id}`)).body.data.date;
const waitStart = async (r: Ref, id: string): Promise<string> => (await r.call('GET', `/waits/${id}`)).body.data.startDate;
const projectOf = async (r: Ref, key: string) => (await r.call('GET', `/projects/${key}`)).body.data as { id: string; version: number; startDate: string };

describe('OWN-D62 moving a project start date', () => {
  it('OWN-D62-AC-08 [api] a start moved two weeks later carries the open milestones and the wait; deadline, done and undated milestones stay; one undo puts all back', async () => {
    const r = await refApp({ label: 'own62move' });
    try {
      const j = await journey(r);
      const before = await projectOf(r, j.p.key);
      const moved = await r.call('PATCH', `/projects/${j.p.key}`, { ifMatch: before.version, body: { startDate: '2027-01-18', reason: REASON } });
      ok(moved, 200);
      expect(moved.body.data.startDate).toBe('2027-01-18');
      expect(await dateOf(r, j.a.id)).toBe('2027-02-01'); // the start moves by 10 working days (01-04 to 01-19, the day after the holiday); Fri 01-15 + 10
      expect(await dateOf(r, j.b.id)).toBe('2027-02-12');
      expect(await dateOf(r, j.c.id)).toBe('2027-01-06'); // done: stays
      expect(await dateOf(r, j.d.id)).toBeNull();
      expect(await dateOf(r, j.deadline.id)).toBe('2027-02-26'); // a deadline never moves
      expect(await waitStart(r, j.waitId)).toBe('2027-02-02');

      const undone = await r.call('POST', `/changes/${moved.body.changeSetId}/undo`, { body: { reason: 'Not after all.' } });
      ok(undone);
      expect((await projectOf(r, j.p.key)).startDate).toBe('2027-01-04');
      expect(await dateOf(r, j.a.id)).toBe('2027-01-15');
      expect(await dateOf(r, j.b.id)).toBe('2027-01-29');
      expect(await waitStart(r, j.waitId)).toBe('2027-01-18');
    } finally { await r.close(); }
  });

  it('OWN-D62-AC-14 [api] an undo puts back only what the move wrote: a wait added after the move stays where it was entered', async () => {
    const r = await refApp({ label: 'own62undo' });
    try {
      const j = await journey(r);
      const before = await projectOf(r, j.p.key);
      const moved = await r.call('PATCH', `/projects/${j.p.key}`, { ifMatch: before.version, body: { startDate: '2027-01-18', reason: REASON } });
      ok(moved, 200);
      const later = await r.call('POST', `/projects/${j.p.key}/waits`, { body: { name: 'Added later', startDate: '2027-03-01', days: 2 } });
      ok(later);
      const undone = await r.call('POST', `/changes/${moved.body.changeSetId}/undo`, { body: { reason: 'Not after all.' } });
      if (undone.status === 201) {
        expect(await waitStart(r, later.body.data.id)).toBe('2027-03-01');
        expect(await waitStart(r, j.waitId)).toBe('2027-01-18');
      } else {
        expect(undone.status, JSON.stringify(undone.body)).toBe(409); // refused whole: nothing moved
        expect(await waitStart(r, later.body.data.id)).toBe('2027-03-01');
        expect(await waitStart(r, j.waitId)).toBe('2027-02-02');
      }
    } finally { await r.close(); }
  });

  it('OWN-D62-AC-09 [api] an earlier start carries them earlier; a preview lists every moved item before anything is written', async () => {
    const r = await refApp({ label: 'own62early' });
    try {
      const j = await journey(r);
      const before = await projectOf(r, j.p.key);
      const preview = await r.call('POST', '/changes/preview', { body: { operations: [{ op: 'update', entity: 'projects', id: before.id, expectedVersion: before.version, data: { startDate: '2026-12-28' } }] } });
      ok(preview, 200);
      const effects = (preview.body.data.sideEffects as { entity: string; id: string; field: string; before: unknown; after: unknown }[]).filter((e) => e.field === 'date' || e.field === 'startDate');
      expect(effects).toEqual(expect.arrayContaining([
        { entity: 'milestones', id: j.a.id, field: 'date', before: '2027-01-15', after: '2027-01-11' },
        { entity: 'milestones', id: j.b.id, field: 'date', before: '2027-01-29', after: '2027-01-25' },
        { entity: 'waits', id: j.waitId, field: 'startDate', before: '2027-01-18', after: '2027-01-12' },
      ]));
      expect(effects).toHaveLength(3);
      expect(await dateOf(r, j.a.id)).toBe('2027-01-15'); // a preview writes nothing
    } finally { await r.close(); }
  });

  it('OWN-D62-AC-10 [api] a milestone the same change set dates keeps the caller\'s date; a first start date and an unchanged one move nothing', async () => {
    const r = await refApp({ label: 'own62named' });
    try {
      const j = await journey(r);
      const before = await projectOf(r, j.p.key);
      const a = (await r.call('GET', `/milestones/${j.a.id}`)).body.data as { version: number };
      const applied = await r.call('POST', '/changes', { body: { reason: REASON, operations: [
        { op: 'update', entity: 'projects', id: before.id, expectedVersion: before.version, data: { startDate: '2027-01-11' } },
        { op: 'update', entity: 'milestones', id: j.a.id, expectedVersion: a.version, data: { date: '2027-03-01' } },
      ] } });
      ok(applied);
      expect(await dateOf(r, j.a.id)).toBe('2027-03-01'); // named: not shifted on top
      expect(await dateOf(r, j.b.id)).toBe('2027-02-05'); // carried 5 working days

      const fresh = await makeProject(r, { type: 'work' });
      const made = await r.call('POST', `/projects/${fresh.key}/milestones`, { body: { name: 'First', date: '2027-04-02', reason: 'Set up.' } });
      ok(made);
      const doc = await projectOf(r, fresh.key);
      ok(await r.call('PATCH', `/projects/${fresh.key}`, { ifMatch: doc.version, body: { startDate: '2027-03-01', reason: REASON } }), 200);
      expect(await dateOf(r, made.body.data.id)).toBe('2027-04-02'); // there was no start to move from
    } finally { await r.close(); }
  });

  it('OWN-D62-AC-11 [api] the project view gives each milestone its task end date; writing them puts the last milestone on the effort finish', async () => {
    const r = await refApp({ label: 'own62taskend', clock: CLOCK });
    try {
      const j = await journey(r);
      const view = (await r.call('GET', `/plan/projects/${j.p.key}`)).body.data as { milestones: { id: string; version: number; taskEnd: string | null }[]; schedule: { effortFinish: string } };
      const end = (id: string) => view.milestones.find((m) => m.id === id)?.taskEnd;
      // 50% of one person = 0.5 days a day from Mon 01-04; the wait covers Mon 01-18 to Wed 01-20.
      // C is done and first by date but has no open task. A: 2 days left = 4 working days = Thu 01-07. B: 2 + 3 = 5 days = 10 working days = Fri 01-15.
      expect(end(j.a.id)).toBe('2027-01-07');
      expect(end(j.b.id)).toBe('2027-01-15');
      expect(end(j.c.id)).toBeNull();
      expect(end(j.d.id)).toBeNull();
      expect(end(j.deadline.id)).toBeNull();
      expect(view.schedule.effortFinish).toBe('2027-01-15');
      const operations = view.milestones.filter((m) => m.taskEnd).map((m) => ({ op: 'update', entity: 'milestones', id: m.id, expectedVersion: m.version, data: { date: m.taskEnd } }));
      ok(await r.call('POST', '/changes', { body: { reason: 'Milestones moved to their task end dates.', operations } }));
      expect(await dateOf(r, j.a.id)).toBe('2027-01-07');
      expect(await dateOf(r, j.b.id)).toBe('2027-01-15');
      const after = (await r.call('GET', `/plan/projects/${j.p.key}`)).body.data as { milestones: { id: string; date: string | null; taskEnd: string | null }[] };
      for (const m of after.milestones) if (m.taskEnd) expect(m.taskEnd).toBe(m.date); // stable: nothing left to move
    } finally { await r.close(); }
  });
});

describe('P5 (OWN-D76) a start date saved alone', () => {
  it('OWN-D76 [api] `carry: false` moves the start and nothing else; the preview lists no side effect, names the wait left before the start and the milestones outside; the choice is not stored; undo and redo keep it', async () => {
    const r = await refApp({ label: 'own76alone', clock: CLOCK });
    try {
      const j = await journey(r);
      const before = await projectOf(r, j.p.key);
      const operations = [{ op: 'update', entity: 'projects', id: before.id, expectedVersion: before.version, data: { startDate: '2027-01-25', carry: false } }];
      const preview = await r.call('POST', '/changes/preview', { body: { operations, reason: REASON } });
      ok(preview, 200);
      expect(preview.body.data).toMatchObject({ valid: true, sideEffects: [] });
      expect(preview.body.data.records[0].changes.map((change: { path: string }) => change.path)).toEqual(['/startDate']); // `carry` is no field
      expect(preview.body.data.warnings.filter((w: { code: string }) => w.code === 'wait.before_start').map((w: { message: string }) => w.message)).toEqual(['The wait "Vendor" ends on 2027-01-21, before the project starts on 2027-01-25; it pauses nothing.']);
      const outside = (preview.body.data.impact.scheduleNotes.added as { code: string; milestoneId: string }[]).filter((note) => note.code === 'milestone.outside_project_dates').map((note) => note.milestoneId);
      expect(outside).toEqual([j.a.id]);

      // the hash of a preview with the choice belongs to the request with the choice
      const wrong = await r.call('POST', '/changes', { body: { operations: [{ ...operations[0], data: { startDate: '2027-01-25' } }], reason: REASON, previewHash: preview.body.data.previewHash } });
      expect(wrong.status).toBe(409);
      const applied = await r.call('POST', '/changes', { body: { operations, reason: REASON, previewHash: preview.body.data.previewHash } });
      ok(applied);
      expect(applied.body.data.sideEffects).toEqual([]);
      const unmoved = async () => {
        expect(await dateOf(r, j.a.id)).toBe('2027-01-15');
        expect(await dateOf(r, j.b.id)).toBe('2027-01-29');
        expect(await dateOf(r, j.c.id)).toBe('2027-01-06');
        expect(await waitStart(r, j.waitId)).toBe('2027-01-18');
      };
      await unmoved();
      const stored = await r.db.collection('projects').findOne({ _id: before.id as never });
      expect(stored).toMatchObject({ startDate: '2027-01-25' });
      expect(stored).not.toHaveProperty('carry');

      const undone = await r.call('POST', `/changes/${applied.body.data.changeSetId}/undo`, { body: { reason: 'Not after all.' } });
      ok(undone);
      expect((await projectOf(r, j.p.key)).startDate).toBe('2027-01-04');
      await unmoved();
      ok(await r.call('POST', `/changes/${applied.body.data.changeSetId}/redo`, { body: { reason: 'Yes, again.' } }));
      expect((await projectOf(r, j.p.key)).startDate).toBe('2027-01-25');
      await unmoved(); // the repeated write is the one that was made
    } finally { await r.close(); }
  });

  it('OWN-D76 [api] PATCH: absent and `carry: true` carry as before; `carry: false` does not; it needs no start date and is refused on a create and as another type', async () => {
    const r = await refApp({ label: 'own76patch', clock: CLOCK });
    try {
      const j = await journey(r);
      const patch = async (body: Record<string, unknown>) => r.call('PATCH', `/projects/${j.p.key}`, { ifMatch: (await projectOf(r, j.p.key)).version, body: { reason: REASON, ...body } });
      const on = await patch({ startDate: '2027-01-11', carry: true });
      ok(on, 200);
      expect(on.body.data).not.toHaveProperty('carry');
      expect(on.body.meta.sideEffects).toHaveLength(3);
      expect(await dateOf(r, j.a.id)).toBe('2027-01-25');
      const off = await patch({ startDate: '2027-01-18', carry: false });
      ok(off, 200);
      expect(off.body.meta?.sideEffects).toBeUndefined();
      expect(await dateOf(r, j.a.id)).toBe('2027-01-25');
      const nothing = await patch({ carry: false });
      ok(nothing, 200);
      expect(nothing.body.changeSetId).toBeNull();
      ok(await patch({ startDate: '2027-01-19', carry: 'no' }), 422);
      ok(await r.call('POST', '/projects', { body: { key: 'carry-create', title: 'Carry Create', carry: false, reason: REASON } }), 422);
    } finally { await r.close(); }
  });

  it('OWN-D76 [api] an event: `carry: false` leaves its finish and milestones; past its finish it is refused (the start is after the end date)', async () => {
    const r = await refApp({ label: 'own76event', clock: CLOCK });
    try {
      const e = await makeProject(r, { type: 'event', lifecycle: 'active', startDate: '2027-03-01', finishDate: '2027-03-05' });
      const made = await r.call('POST', `/projects/${e.key}/milestones`, { body: { name: 'Keynote', date: '2027-03-03', reason: 'Set up.' } });
      ok(made);
      const patch = async (startDate: string) => r.call('PATCH', `/projects/${e.key}`, { ifMatch: (await projectOf(r, e.key)).version, body: { startDate, carry: false, reason: REASON } });
      const moved = await patch('2027-03-02');
      ok(moved, 200);
      expect(moved.body.data).toMatchObject({ startDate: '2027-03-02', finishDate: '2027-03-05' });
      expect(await dateOf(r, made.body.data.id)).toBe('2027-03-03');
      const refused = await patch('2027-03-08');
      ok(refused, 422);
      expect(refused.body.errors.map((error: { code: string }) => error.code)).toContain('project.dates_inverted');
    } finally { await r.close(); }
  });
});

describe('C3 (OWN-D114) the preview of a start-date move', () => {
  it('OWN-D114-AC-01 [api] lists each milestone and each wait that moves, by name, with old and new dates (a wait with its last day too); one added or lengthened is listed, one not moved, renamed or deleted is not', async () => {
    const r = await refApp({ label: 'own114list', clock: CLOCK });
    try {
      const j = await journey(r);
      const before = await projectOf(r, j.p.key);
      const preview = async (operations: Record<string, unknown>[]) => {
        const answer = await r.call('POST', '/changes/preview', { body: { reason: REASON, operations } });
        ok(answer, 200);
        return answer.body.data.impact as { milestoneChanges: { name: string; dateBefore: string | null; dateAfter: string | null }[]; waitChanges: Record<string, unknown>[] };
      };
      const start = (data: Record<string, unknown>) => preview([{ op: 'update', entity: 'projects', id: before.id, expectedVersion: before.version, data }]);
      const moved = await start({ startDate: '2027-01-11' });
      expect(moved.milestoneChanges.filter((m) => m.dateBefore !== m.dateAfter).map((m) => [m.name, m.dateBefore, m.dateAfter])).toEqual([['A', '2027-01-15', '2027-01-25'], ['B', '2027-01-29', '2027-02-05']]);
      const row = { projectId: before.id, projectKey: j.p.key, waitId: j.waitId, name: 'Vendor' };
      // entered on the holiday Mon 01-18, so its days are 01-19 to 01-21; carried from the day after the holiday by 5 working days
      expect(moved.waitChanges).toEqual([{ ...row, startBefore: '2027-01-18', startAfter: '2027-01-26', endBefore: '2027-01-21', endAfter: '2027-01-28' }]);
      expect((await start({ startDate: '2027-01-11', carry: false })).waitChanges).toEqual([]);

      const wait = (data: Record<string, unknown>) => preview([{ op: 'update', entity: 'waits', id: j.waitId, expectedVersion: 1, data }]);
      expect((await wait({ days: 4 })).waitChanges).toEqual([{ ...row, startBefore: '2027-01-18', startAfter: '2027-01-18', endBefore: '2027-01-21', endAfter: '2027-01-22' }]);
      expect((await wait({ name: 'Vendor reply' })).waitChanges).toEqual([]);
      expect((await preview([{ op: 'delete', entity: 'waits', id: j.waitId, expectedVersion: 1 }])).waitChanges).toEqual([]);
      const added = await preview([{ op: 'create', entity: 'waits', data: { projectId: before.id, name: 'Legal', startDate: '2027-02-01', days: 2 } }]);
      expect(added.waitChanges).toEqual([expect.objectContaining({ projectKey: j.p.key, name: 'Legal', startBefore: null, startAfter: '2027-02-01', endBefore: null, endAfter: '2027-02-02' })]);
      expect(await waitStart(r, j.waitId)).toBe('2027-01-18'); // nothing was written
    } finally { await r.close(); }
  });

  it('OWN-D150-AC-02 [api] names the projects that wait on what moves: each open dependency on the project or on one of its milestones that gets it later, with the old and new day and its needed-by date; one that is resolved, or gets it no later, is not listed', async () => {
    const r = await refApp({ label: 'own150wait', clock: CLOCK });
    try {
      const j = await journey(r);
      const before = await projectOf(r, j.p.key);
      const waiting = await makeProject(r, { type: 'work', startDate: '2027-01-04', title: 'Beta Migration' });
      const dependency = async (body: Record<string, unknown>) => { const made = await r.call('POST', `/projects/${waiting.key}/dependencies`, { body }); ok(made); return made.body.data as { id: string; version: number }; };
      const onMilestone = await dependency({ type: 'project', title: 'Needs the design', target: { projectId: before.id, milestoneId: j.a.id }, needBy: '2027-01-20' });
      const onProject = await dependency({ type: 'project', title: 'Needs it all', target: { projectId: before.id } });
      const resolved = await dependency({ type: 'project', title: 'Was needed', target: { projectId: before.id, milestoneId: j.b.id } });
      ok(await r.call('PATCH', `/dependencies/${resolved.id}`, { ifMatch: resolved.version, body: { status: 'resolved' } }), 200);
      await dependency({ type: 'vendor', title: 'A vendor' }); // waits on no project

      const preview = async (data: Record<string, unknown>) => {
        const answer = await r.call('POST', '/changes/preview', { body: { reason: REASON, operations: [{ op: 'update', entity: 'projects', id: before.id, expectedVersion: before.version, data }] } });
        ok(answer, 200);
        return answer.body.data.impact as { waitingChanges: Record<string, unknown>[]; finishChanges: { projectId: string; before: string; after: string }[] };
      };
      const name = `Title ${j.p.key}`;
      const later = await preview({ startDate: '2027-01-11' });
      const end = later.finishChanges.find((change) => change.projectId === before.id) ?? { before: '', after: '' };
      expect(end.before).not.toBe('');
      expect(end.after > end.before).toBe(true);
      const row = { projectId: waiting.id, projectKey: waiting.key, projectName: 'Beta Migration' };
      expect(later.waitingChanges).toEqual([
        { ...row, dependencyId: onMilestone.id, title: 'Needs the design', waitsOn: `${name} milestone 1`, dateBefore: '2027-01-15', dateAfter: '2027-01-25', needBy: '2027-01-20' },
        { ...row, dependencyId: onProject.id, title: 'Needs it all', waitsOn: name, dateBefore: end.before, dateAfter: end.after, needBy: null },
      ]);
      // an earlier start delivers nothing later; the start alone leaves the milestones where they are, and the last of them holds the End date
      expect((await preview({ startDate: '2026-12-28' })).waitingChanges).toEqual([]);
      expect((await preview({ startDate: '2027-01-11', carry: false })).waitingChanges).toEqual([]);
      expect(await dateOf(r, j.a.id)).toBe('2027-01-15'); // nothing was written
    } finally { await r.close(); }
  });

  it('OWN-D114-AC-02 [api] a start move changes no task days, no wait length and no size', async () => {
    const r = await refApp({ label: 'own114size', clock: CLOCK });
    try {
      const j = await journey(r);
      const sizes = async () => ({
        tasks: ((await r.call('GET', `/projects/${j.p.key}/tasks`)).body.data as { name: string; effortDays: number }[]).map((t) => [t.name, t.effortDays]),
        wait: (await r.call('GET', `/waits/${j.waitId}`)).body.data.days as number,
        size: (await r.call('GET', `/plan/projects/${j.p.key}`)).body.data.schedule.sizeDays as number,
      });
      const before = await sizes();
      expect(before).toMatchObject({ wait: 3, size: 6 });
      ok(await r.call('PATCH', `/projects/${j.p.key}`, { ifMatch: (await projectOf(r, j.p.key)).version, body: { startDate: '2027-01-18', reason: REASON } }), 200);
      expect(await waitStart(r, j.waitId)).toBe('2027-02-02');
      expect(await sizes()).toEqual(before);
    } finally { await r.close(); }
  });
});

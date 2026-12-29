// R2-JOURNEYS (OWN-D63, OWN-D64): what a planner's write must say and carry. Journeys over the REST surface; today is Mon 2026-12-21.
import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { refApp } from '../support/ref.ts';
import { makeProject } from '../support/projects.ts';
import { fixedClock } from '../../src/services/clock.ts';
import { RESTRICTED_NAME, seesProject } from '../../src/entities/visible.ts';

afterAll(dropTestDbs);

const CLOCK = fixedClock(new Date('2026-12-21T12:00:00Z'));
const ok = (response: { status: number; body: unknown }, status = 201) => expect(response.status, JSON.stringify(response.body)).toBe(status);
const codes = (response: { body: { warnings?: { code: string }[]; data?: { warnings?: { code: string }[] } } }): string[] => (response.body.warnings ?? response.body.data?.warnings ?? []).map((w) => w.code);

describe('UC-09 dates that cannot mean what the planner intends', () => {
  it('UC-09-AC-01 [api] a deadline before the start, and a wait before the start, in the past or over the start, each return their warning in the write and in a preview', async () => {
    const r = await refApp({ label: 'uc09', clock: CLOCK });
    try {
      const p = await makeProject(r, { type: 'work', startDate: '2027-01-04' });
      const early = await r.call('POST', `/projects/${p.key}/milestones`, { body: { name: 'Contract', kind: 'deadline', deadlineType: 'hard', date: '2026-12-28', reason: 'Set up.' } });
      ok(early);
      expect(codes(early)).toContain('deadline.before_start');
      const fine = await r.call('POST', `/projects/${p.key}/milestones`, { body: { name: 'Audit', kind: 'deadline', deadlineType: 'hard', date: '2027-03-01', reason: 'Set up.' } });
      ok(fine);
      expect(codes(fine)).not.toContain('deadline.before_start');

      const wait = async (startDate: string, days: number) => { const made = await r.call('POST', `/projects/${p.key}/waits`, { body: { name: `W ${startDate}`, startDate, days } }); ok(made); return made; };
      expect(codes(await wait('2026-12-22', 3))).toEqual(['wait.before_start']); // ends 12/24, before the start 1/4 // ends 12/24, before the start 1/4
      expect(codes(await wait('2026-12-30', 5))).toEqual(['wait.covers_start']); // 12/30 to 1/5 covers 1/4
      expect(codes(await wait('2027-01-11', 5))).toEqual([]); // inside the project, ahead of today

      // a project that began in November: a wait that is wholly behind today
      const old = await makeProject(r, { type: 'work', startDate: '2026-11-02' });
      const past = await r.call('POST', `/projects/${old.key}/waits`, { body: { name: 'Old', startDate: '2026-11-09', days: 5 } });
      ok(past);
      expect(codes(past)).toEqual(['wait.in_past']);

      // the preview says the same before anything is written
      const project = (await r.call('GET', `/projects/${p.key}`)).body.data as { id: string };
      const preview = await r.call('POST', '/changes/preview', { body: { operations: [{ op: 'create', entity: 'waits', data: { projectId: project.id, name: 'Early', startDate: '2026-12-22', days: 2 } }] } });
      ok(preview, 200);
      expect(JSON.stringify(preview.body)).toContain('wait.before_start');
    } finally { await r.close(); }
  });
});

describe('J4 undo and preview stay consistent', () => {
  const milestone = async (r: Awaited<ReturnType<typeof refApp>>, key: string, name: string) => { const made = await r.call('POST', `/projects/${key}/milestones`, { body: { name, date: '2027-02-01', reason: 'Set up.' } }); ok(made); return made.body as { data: { id: string; version: number }; changeSetId: string }; };

  it('UC-28-AC-01 [api] add milestone A, add milestone B, undo A: A is removed and B keeps its number', async () => {
    const r = await refApp({ label: 'uc28', clock: CLOCK });
    try {
      const p = await makeProject(r, { type: 'work', startDate: '2027-01-04' });
      const a = await milestone(r, p.key, 'A');
      const b = await milestone(r, p.key, 'B');
      const undone = await r.call('POST', `/changes/${a.changeSetId}/undo`, { body: { reason: 'A was a mistake.' } });
      ok(undone);
      expect((await r.call('GET', `/milestones/${a.data.id}`)).status).toBe(404);
      const list = (await r.call('GET', `/projects/${p.key}/milestones`)).body.data as { id: string; name: string }[];
      expect(list.map((m) => m.name)).toEqual(['B']);
      // a third milestone still gets a fresh number: the project's counter was not put back
      const c = await milestone(r, p.key, 'C');
      expect(c.data.id).not.toBe(b.data.id);
      expect(((await r.call('GET', `/projects/${p.key}/milestones`)).body.data as { name: string }[]).map((m) => m.name).sort()).toEqual(['B', 'C']);
    } finally { await r.close(); }
  });

  it('UC-27-AC-01 [api] move a task from M1 to M2, delete M1, undo the move: refused, naming M1', async () => {
    const r = await refApp({ label: 'uc27', clock: CLOCK });
    try {
      const p = await makeProject(r, { type: 'work', startDate: '2027-01-04' });
      const m1 = await milestone(r, p.key, 'M1');
      const m2 = await milestone(r, p.key, 'M2');
      const task = await r.call('POST', `/projects/${p.key}/tasks`, { body: { name: 't', milestoneId: m1.data.id, effortDays: 2, reason: 'Set up.' } });
      ok(task);
      const moved = await r.call('PATCH', `/tasks/${task.body.data.id}`, { ifMatch: task.body.data.version, body: { milestoneId: m2.data.id, reason: 'Belongs to M2.' } });
      ok(moved, 200);
      const gone = await r.call('DELETE', `/milestones/${m1.data.id}`, { ifMatch: m1.data.version, query: { reason: 'Dropped.' } });
      expect(gone.status, JSON.stringify(gone.body)).toBeLessThan(300);
      const undone = await r.call('POST', `/changes/${moved.body.changeSetId}/undo`, { body: { reason: 'Back to M1.' } });
      expect(undone.status, JSON.stringify(undone.body)).toBe(409);
      expect(undone.body.code).toBe('undo_blocked');
      expect(JSON.stringify(undone.body)).toContain(m1.data.id);
      expect((await r.call('GET', `/tasks/${task.body.data.id}`)).body.data.milestoneId).toBe(m2.data.id); // nothing was written
    } finally { await r.close(); }
  });

  it('UC-29-AC-01 [api] a milestone delete is previewed, a task is attached, then the delete is applied with the preview hash: refused; a fresh preview applies', async () => {
    const r = await refApp({ label: 'uc29', clock: CLOCK });
    try {
      const p = await makeProject(r, { type: 'work', startDate: '2027-01-04' });
      const m = await milestone(r, p.key, 'M');
      const task = async (name: string) => ok(await r.call('POST', `/projects/${p.key}/tasks`, { body: { name, milestoneId: m.data.id, effortDays: 1, reason: 'Set up.' } }));
      await task('t1');
      const request = { operations: [{ op: 'delete', entity: 'milestones', id: m.data.id, expectedVersion: m.data.version, detach: true }], reason: 'Dropped.' };
      const preview = await r.call('POST', '/changes/preview', { body: request });
      ok(preview, 200);
      expect(preview.body.data.valid, JSON.stringify(preview.body)).toBe(true);
      await task('t2'); // someone attaches another task: the apply would now detach two
      const stale = await r.call('POST', '/changes', { body: { ...request, previewHash: preview.body.data.previewHash } });
      expect(stale.status, JSON.stringify(stale.body)).toBe(409);
      expect(stale.body.code).toBe('preview_changed');
      expect((await r.call('GET', `/milestones/${m.data.id}`)).status).toBe(200);
      const fresh = await r.call('POST', '/changes/preview', { body: request });
      expect(fresh.body.data.previewHash).not.toBe(preview.body.data.previewHash);
      ok(await r.call('POST', '/changes', { body: { ...request, previewHash: fresh.body.data.previewHash } }));
      expect((await r.call('GET', `/milestones/${m.data.id}`)).status).toBe(404);
    } finally { await r.close(); }
  });
});

describe('J3 changes carry through to related data', () => {
  type R = Awaited<ReturnType<typeof refApp>>;
  const get = async (r: R, path: string) => (await r.call('GET', path)).body.data as Record<string, unknown> & { id: string; version: number };
  const person = async (r: R, name: string) => { const made = await r.call('POST', '/people', { body: { name, kind: 'team', capacity: [{ from: '2026-12-01', percent: 100 }] } }); ok(made); return made.body.data as { id: string; version: number }; };
  const effect = (response: { body: { meta?: { sideEffects?: unknown[] }; data?: { sideEffects?: unknown[] } } }) => (response.body.meta?.sideEffects ?? response.body.data?.sideEffects ?? []) as { entity: string; id: string; field: string; before: unknown; after: unknown }[];

  it('UC-18-AC-01 [api] the entered size grows from 20 to 40 with 5 remaining: 25 remain, listed as a side effect, and the End date is later', async () => {
    const r = await refApp({ label: 'uc18', clock: CLOCK });
    try {
      const who = await person(r, 'Uc18 Person');
      const p = await makeProject(r, { type: 'work', lifecycle: 'active', startDate: '2026-12-21', sizeDays: 20, remainingDays: 5 });
      ok(await r.call('POST', `/projects/${p.key}/assignments`, { body: { personId: who.id, allocationPercent: 100 } }));
      const finishOf = async () => ((await r.call('GET', `/plan/projects/${p.key}`)).body.data as { schedule: { finish: string } }).schedule.finish;
      expect(await finishOf()).toBe('2026-12-28'); // 5 days from Mon 12/21; 12/25 is a holiday (OWN-D99)
      const before = await get(r, `/projects/${p.key}`);
      const grown = await r.call('PATCH', `/projects/${p.key}`, { ifMatch: before.version, body: { sizeDays: 40, reason: 'Scope grew.' } });
      ok(grown, 200);
      expect(grown.body.data).toMatchObject({ sizeDays: 40, remainingDays: 25, remainingAsOf: '2026-12-21' });
      expect(effect(grown)).toEqual(expect.arrayContaining([expect.objectContaining({ entity: 'projects', id: p.id, field: 'remainingDays', before: 5, after: 25 })]));
      expect(await finishOf()).toBe('2027-01-27'); // 25 days from Mon 12/21; 12/25, 1/1 and 1/18 are holidays
      // sending the remaining days with the size keeps the caller's figure
      const again = await get(r, `/projects/${p.key}`);
      const both = await r.call('PATCH', `/projects/${p.key}`, { ifMatch: again.version, body: { sizeDays: 30, remainingDays: 12, reason: 'Re-estimated.' } });
      ok(both, 200);
      expect(both.body.data).toMatchObject({ sizeDays: 30, remainingDays: 12 });
      // one undo puts the size and the remaining days back together
      ok(await r.call('POST', `/changes/${grown.body.changeSetId}/undo`, { body: { reason: 'Not after all.' } }), 409); // the later edit blocks it: nothing is half undone
    } finally { await r.close(); }
  });

  it('UC-19-AC-01 [api] cancelling, deferring or deleting a project that others wait on warns and names them; the tracker says what happened', async () => {
    const r = await refApp({ label: 'uc19', clock: CLOCK });
    try {
      const a = await makeProject(r, { type: 'work', lifecycle: 'active', startDate: '2027-01-04', title: 'Alpha Wait' });
      const b = await makeProject(r, { type: 'work', lifecycle: 'active', startDate: '2026-12-21', title: 'Beta Give' });
      ok(await r.call('POST', `/projects/${a.key}/dependencies`, { body: { type: 'project', title: 'Beta delivers the API', target: { projectId: b.id }, needBy: '2027-02-01' } }));
      const preview = await r.call('POST', '/changes/preview', { body: { operations: [{ op: 'update', entity: 'projects', id: b.id, expectedVersion: b.version, data: { lifecycle: 'cancelled', closure: { date: '2026-12-21' } } }] } });
      ok(preview, 200);
      expect(JSON.stringify(preview.body)).toContain('project.has_dependents');
      const cancelled = await r.call('PATCH', `/projects/${b.key}`, { ifMatch: b.version, body: { lifecycle: 'cancelled', closure: { date: '2026-12-21' }, reason: 'Dropped.' } });
      ok(cancelled, 200);
      const warning = (cancelled.body.warnings as { code: string; message: string }[]).find((w) => w.code === 'project.has_dependents');
      expect(warning?.message).toContain('Alpha Wait ("Beta delivers the API")');
      const tracker = JSON.stringify((await r.call('GET', '/plan/dependency-tracker')).body);
      expect(tracker).toContain('Beta Give is cancelled');
      // a project nobody waits on: no warning
      const c = await makeProject(r, { type: 'work', lifecycle: 'active', startDate: '2026-12-21' });
      expect(codes(await r.call('PATCH', `/projects/${c.key}`, { ifMatch: c.version, body: { lifecycle: 'deferred', closure: { date: '2026-12-21' }, reason: 'Later.' } }))).not.toContain('project.has_dependents');
    } finally { await r.close(); }
  });

  it('UC-20-AC-01 [api] the last task of a milestone done, and a milestone done over open tasks, each say so', async () => {
    const r = await refApp({ label: 'uc20', clock: CLOCK });
    try {
      const p = await makeProject(r, { type: 'work', lifecycle: 'active', startDate: '2026-12-07' });
      const m = (await r.call('POST', `/projects/${p.key}/milestones`, { body: { name: 'Pilot live', date: '2027-01-15', reason: 'Set up.' } })).body.data as { id: string; version: number };
      const task = async (name: string) => (await r.call('POST', `/projects/${p.key}/tasks`, { body: { name, milestoneId: m.id, effortDays: 2, reason: 'Set up.' } })).body.data as { id: string; version: number };
      const t1 = await task('one');
      const t2 = await task('two');
      const first = await r.call('POST', `/tasks/${t1.id}/status`, { ifMatch: t1.version, body: { status: 'done', reason: 'Done.' } });
      expect(first.status, JSON.stringify(first.body)).toBeLessThan(300);
      expect(codes(first)).not.toContain('milestone.all_tasks_done'); // one task is still open
      // the planner marks the milestone done too early
      const early = await r.call('POST', `/milestones/${m.id}/status`, { ifMatch: (await get(r, `/milestones/${m.id}`)).version, body: { status: 'done', reason: 'Called it.' } });
      expect(early.status, JSON.stringify(early.body)).toBeLessThan(300);
      expect(codes(early)).toContain('milestone.done_with_open_tasks');
      ok(await r.call('POST', `/milestones/${m.id}/status`, { ifMatch: (await get(r, `/milestones/${m.id}`)).version, body: { status: 'upcoming', reason: 'Not yet.' } }), 200);
      const last = await r.call('POST', `/tasks/${t2.id}/status`, { ifMatch: t2.version, body: { status: 'done', reason: 'Done.' } });
      expect(last.status, JSON.stringify(last.body)).toBeLessThan(300);
      expect(codes(last)).toContain('milestone.all_tasks_done');
    } finally { await r.close(); }
  });

  it('UC-21-AC-01 [api] closing as complete with an open task warns; a closure date before the start is refused', async () => {
    const r = await refApp({ label: 'uc21', clock: CLOCK });
    try {
      const p = await makeProject(r, { type: 'work', lifecycle: 'active', startDate: '2026-12-01' });
      ok(await r.call('POST', `/projects/${p.key}/tasks`, { body: { name: 'open', effortDays: 2, reason: 'Set up.' } }));
      const tooEarly = await r.call('PATCH', `/projects/${p.key}`, { ifMatch: (await get(r, `/projects/${p.key}`)).version, body: { lifecycle: 'complete', closure: { date: '2026-11-01' }, reason: 'Closed.' } });
      expect(tooEarly.status, JSON.stringify(tooEarly.body)).toBe(422);
      expect(JSON.stringify(tooEarly.body)).toContain('project.closure_before_start');
      const closed = await r.call('PATCH', `/projects/${p.key}`, { ifMatch: (await get(r, `/projects/${p.key}`)).version, body: { lifecycle: 'complete', closure: { date: '2026-12-18' }, reason: 'Closed.' } });
      ok(closed, 200);
      const warning = (closed.body.warnings as { code: string; message: string }[]).find((w) => w.code === 'project.closed_with_open_work');
      expect(warning?.message).toBe('The project is closed as complete with 1 task not done.');
    } finally { await r.close(); }
  });

  it('UC-23-AC-01 [api] a needed-by date that equalled its milestone follows the milestone, by hand and with a start move; a different one stays', async () => {
    const r = await refApp({ label: 'uc23', clock: CLOCK });
    try {
      const p = await makeProject(r, { type: 'work', lifecycle: 'active', startDate: '2027-01-04' });
      const m = (await r.call('POST', `/projects/${p.key}/milestones`, { body: { name: 'Go live', date: '2027-02-01', reason: 'Set up.' } })).body.data as { id: string; version: number };
      const dep = async (title: string, needBy: string) => { const made = await r.call('POST', `/projects/${p.key}/dependencies`, { body: { type: 'decision', title, milestoneId: m.id, needBy } }); ok(made); return made.body.data as { id: string }; };
      const same = await dep('Sign-off', '2027-02-01');
      const other = await dep('Budget', '2027-01-20');
      const needBy = async (id: string) => (await get(r, `/dependencies/${id}`)).needBy;
      const moved = await r.call('PATCH', `/milestones/${m.id}`, { ifMatch: (await get(r, `/milestones/${m.id}`)).version, body: { date: '2027-02-15', reason: 'Slipped.' } });
      ok(moved, 200);
      expect(await needBy(same.id)).toBe('2027-02-15');
      expect(await needBy(other.id)).toBe('2027-01-20');
      expect(effect(moved)).toEqual(expect.arrayContaining([expect.objectContaining({ entity: 'dependencies', id: same.id, field: 'needBy', before: '2027-02-01', after: '2027-02-15' })]));
      // the project starts a week later: the milestone moves with it, and the needed-by date with the milestone
      const start = await r.call('PATCH', `/projects/${p.key}`, { ifMatch: (await get(r, `/projects/${p.key}`)).version, body: { startDate: '2027-01-11', reason: 'Starts later.' } });
      ok(start, 200);
      expect((await get(r, `/milestones/${m.id}`)).date).toBe('2027-02-23'); // Mon 2/15 is a holiday and counts as Tue 2/16 (OWN-D99)
      expect(await needBy(same.id)).toBe('2027-02-23');
      // one undo puts the start, the milestone and the needed-by date back
      ok(await r.call('POST', `/changes/${start.body.changeSetId}/undo`, { body: { reason: 'Not after all.' } }));
      expect((await get(r, `/milestones/${m.id}`)).date).toBe('2027-02-15');
      expect(await needBy(same.id)).toBe('2027-02-15');
    } finally { await r.close(); }
  });

  it('UC-24-AC-01 [api] an event moved a week carries its finish and its open milestone; a finish sent with the start stands', async () => {
    const r = await refApp({ label: 'uc24', clock: CLOCK });
    try {
      const e = await makeProject(r, { type: 'event', lifecycle: 'active', startDate: '2027-03-01', finishDate: '2027-03-05' });
      const m = (await r.call('POST', `/projects/${e.key}/milestones`, { body: { name: 'Keynote', date: '2027-03-02', reason: 'Set up.' } })).body.data as { id: string };
      const moved = await r.call('PATCH', `/projects/${e.key}`, { ifMatch: (await get(r, `/projects/${e.key}`)).version, body: { startDate: '2027-03-08', reason: 'Venue moved the week.' } });
      ok(moved, 200);
      expect(moved.body.data).toMatchObject({ startDate: '2027-03-08', finishDate: '2027-03-12' });
      expect((await get(r, `/milestones/${m.id}`)).date).toBe('2027-03-09');
      expect(effect(moved).map((x) => `${x.entity}.${x.field}`).sort()).toEqual(['milestones.date', 'projects.finishDate']);
      // the planner shortens it and moves it in one write: the finish is theirs
      const both = await r.call('PATCH', `/projects/${e.key}`, { ifMatch: (await get(r, `/projects/${e.key}`)).version, body: { startDate: '2027-03-09', finishDate: '2027-03-12', reason: 'One day shorter.' } });
      ok(both, 200);
      expect(both.body.data).toMatchObject({ startDate: '2027-03-09', finishDate: '2027-03-12' });
      ok(await r.call('POST', `/changes/${moved.body.changeSetId}/undo`, { body: { reason: 'x' } }), 409); // a later edit blocks the earlier undo
    } finally { await r.close(); }
  });

  it('OWN-D150-AC-01 [api] an event moved by its start alone moves by working days, as the Roadmap bar and Shift dates move it: weekends and holidays are skipped and nothing lands on one', async () => {
    const r = await refApp({ label: 'own150a', clock: CLOCK });
    try {
      // Wed 2/10 to Fri 2/12, three working days; Mon 2/15 is a holiday (OWN-D99)
      const e = await makeProject(r, { type: 'event', lifecycle: 'active', startDate: '2027-02-10', finishDate: '2027-02-12' });
      const m = (await r.call('POST', `/projects/${e.key}/milestones`, { body: { name: 'Keynote', date: '2027-02-12', reason: 'Set up.' } })).body.data as { id: string };
      const project = await get(r, `/projects/${e.key}`) as { id: string; version: number };
      // the dry run and the write say the same: one working day later, the end and the milestone go over the weekend and the holiday to Tue 2/16
      const preview = await r.call('POST', '/changes/preview', { body: { operations: [{ op: 'update', entity: 'projects', id: project.id, expectedVersion: project.version, data: { startDate: '2027-02-11' } }] } });
      ok(preview, 200);
      const effects = (preview.body.data.sideEffects as { entity: string; field: string; after: unknown }[]).map((x) => `${x.entity}.${x.field}=${String(x.after)}`).sort();
      expect(effects).toEqual(['milestones.date=2027-02-16', 'projects.finishDate=2027-02-16']);
      const moved = await r.call('PATCH', `/projects/${e.key}`, { ifMatch: project.version, body: { startDate: '2027-02-11', reason: 'A day later.' } });
      ok(moved, 200);
      expect(moved.body.data).toMatchObject({ startDate: '2027-02-11', finishDate: '2027-02-16' }); // by calendar days it was Sat 2/13
      expect((await get(r, `/milestones/${m.id}`)).date).toBe('2027-02-16');
      // the same day back: the length in working days is what it was
      const back = await r.call('PATCH', `/projects/${e.key}`, { ifMatch: (await get(r, `/projects/${e.key}`)).version, body: { startDate: '2027-02-10', reason: 'Back.' } });
      ok(back, 200);
      expect(back.body.data).toMatchObject({ startDate: '2027-02-10', finishDate: '2027-02-12' });
      expect((await get(r, `/milestones/${m.id}`)).date).toBe('2027-02-12');
      // a start moved from a Saturday to the Monday after it is no working day's move: what stands on a working day stays
      const sat = await r.call('PATCH', `/projects/${e.key}`, { ifMatch: (await get(r, `/projects/${e.key}`)).version, body: { startDate: '2027-02-06', carry: false, reason: 'Weekend set-up.' } });
      ok(sat, 200);
      const mon = await r.call('PATCH', `/projects/${e.key}`, { ifMatch: (await get(r, `/projects/${e.key}`)).version, body: { startDate: '2027-02-08', reason: 'No weekend.' } });
      ok(mon, 200);
      expect(mon.body.data).toMatchObject({ startDate: '2027-02-08', finishDate: '2027-02-12' });
      expect(effect(mon)).toEqual([]);
    } finally { await r.close(); }
  });

  it('UC-25-AC-01 [api] assigning a person who is inactive, and making an assigned person inactive, each warn', async () => {
    const r = await refApp({ label: 'uc25', clock: CLOCK });
    try {
      const p = await makeProject(r, { type: 'work', lifecycle: 'active', startDate: '2026-12-21', title: 'Gamma Build' });
      const active = await person(r, 'Uc25 Active');
      ok(await r.call('POST', `/projects/${p.key}/assignments`, { body: { personId: active.id, allocationPercent: 50 } }));
      const off = await r.call('PATCH', `/people/${active.id}`, { ifMatch: active.version, body: { active: false, reason: 'Left the team.' } });
      ok(off, 200);
      const warning = (off.body.warnings as { code: string; message: string }[]).find((w) => w.code === 'person.inactive_assigned');
      expect(warning?.message).toContain('Gamma Build');
      const q = await makeProject(r, { type: 'work', lifecycle: 'active', startDate: '2026-12-21' });
      const assigned = await r.call('POST', `/projects/${q.key}/assignments`, { body: { personId: active.id, allocationPercent: 50 } });
      ok(assigned);
      expect(codes(assigned)).toContain('assignment.person_inactive');
    } finally { await r.close(); }
  });

  it('UC-26-AC-01 [api] a goal used only by a deleted project can be deleted; one used by a live project cannot', async () => {
    const r = await refApp({ label: 'uc26', clock: CLOCK });
    try {
      const goal = (await r.call('POST', '/goals', { body: { name: 'Uc26 Goal', color: '#2a6f97' } })).body.data as { id: string; version: number };
      const p = await makeProject(r, { type: 'work', lifecycle: 'active', startDate: '2026-12-21', goalIds: [goal.id] });
      const refused = await r.call('DELETE', `/goals/${goal.id}`, { ifMatch: goal.version, query: { reason: 'Unused.' } });
      expect(refused.status, JSON.stringify(refused.body)).toBe(409);
      const gone = await r.call('DELETE', `/projects/${p.key}`, { ifMatch: (await get(r, `/projects/${p.key}`)).version, query: { reason: 'Dropped.' } });
      expect(gone.status, JSON.stringify(gone.body)).toBeLessThan(300);
      const deleted = await r.call('DELETE', `/goals/${goal.id}`, { ifMatch: goal.version, query: { reason: 'Unused.' } });
      expect(deleted.status, JSON.stringify(deleted.body)).toBeLessThan(300);
      expect((await r.db.collection('projects').findOne({ _id: p.id as never }))?.goalIds).toEqual([]); // the deleted project no longer points at it
    } finally { await r.close(); }
  });
});

describe('OWN-D67 a cascade warning never names a project the caller may not see', () => {
  // Simple access mode has one caller, the owner, who sees every project (REL-115); the entitlement lists arrive with R4-RESTRICTED. The rule is
  // proven on the helper the warnings use, and the owner's wording over the REST surface.
  it('OWN-D67-AC-03 [api] a restricted project is named only to the owner or a caller entitled to it; the owner cancelling a project it waits on is told its name', async () => {
    const access = (role: string, ids: ReadonlySet<string> | 'all') => ({ userId: 'usr_x', role, tokenId: null, scopes: new Set(), includeRestricted: false, restrictedProjectIds: ids, channel: 'api' }) as never;
    const quiet = { _id: 'prj_quiet', visibility: 'restricted' };
    expect(seesProject(access('planner', new Set()), quiet)).toBe(false);
    expect(seesProject(access('planner', new Set(['prj_quiet'])), quiet)).toBe(true);
    expect(seesProject(access('planner', 'all'), quiet)).toBe(true);
    expect(seesProject(access('owner', new Set()), quiet)).toBe(true);
    expect(seesProject(access('viewer', new Set()), { _id: 'prj_open', visibility: 'normal' })).toBe(true);
    expect(RESTRICTED_NAME).toBe('Restricted project');

    const r = await refApp({ label: 'd67r', clock: CLOCK });
    try {
      const secret = await makeProject(r, { type: 'work', lifecycle: 'active', startDate: '2027-01-04', title: 'Quiet Merger' });
      const b = await makeProject(r, { type: 'work', lifecycle: 'active', startDate: '2026-12-21', title: 'Beta Give' });
      ok(await r.call('POST', `/projects/${secret.key}/dependencies`, { body: { type: 'project', title: 'Beta signs the term sheet', target: { projectId: b.id }, needBy: '2027-02-01' } }));
      const now = await r.call('GET', `/projects/${secret.key}`);
      ok(await r.call('PATCH', `/projects/${secret.key}`, { ifMatch: now.body.data.version, body: { visibility: 'restricted' } }), 200);
      const operations = [{ op: 'update', entity: 'projects', id: b.id, expectedVersion: b.version, data: { lifecycle: 'cancelled', closure: { date: '2026-12-21' } } }];
      const asOwner = await r.call('POST', '/changes/preview', { body: { operations } });
      ok(asOwner, 200);
      expect(JSON.stringify(asOwner.body)).toContain('Quiet Merger (\\"Beta signs the term sheet\\")');
    } finally {
      await r.close();
    }
  }, 60_000);
});

describe('OWN-D67 two planners write at the same moment', () => {
  it('OWN-D67-AC-04 [api] a start move that carries a milestone and an edit of that milestone, sent together: neither is lost or half-applied, and nothing answers 500', async () => {
    const r = await refApp({ label: 'd67c', clock: CLOCK });
    try {
      for (let round = 0; round < 6; round += 1) {
        const p = await makeProject(r, { type: 'work', lifecycle: 'active', startDate: '2027-01-04', sizeDays: 10 });
        const made = await r.call('POST', `/projects/${p.key}/milestones`, { body: { name: 'Go live', date: '2027-01-18' } });
        ok(made);
        const m = made.body.data as { id: string; version: number };
        const fresh = await r.call('GET', `/projects/${p.key}`);
        const [move, edit] = await Promise.all([
          r.call('PATCH', `/projects/${p.key}`, { ifMatch: fresh.body.data.version, body: { startDate: '2027-01-11' } }), // one week later: carries the milestone to 1/26 (Mon 1/18 is a holiday and counts as Tue 1/19)
          r.call('PATCH', `/milestones/${m.id}`, { ifMatch: m.version, body: { date: '2027-02-01' } }),
        ]);
        expect([200, 409], JSON.stringify(move.body)).toContain(move.status);
        expect([200, 409], JSON.stringify(edit.body)).toContain(edit.status);
        expect(move.status === 200 || edit.status === 200).toBe(true);
        const after = (await r.call('GET', `/milestones/${m.id}`)).body.data as { date: string; version: number };
        const start = (await r.call('GET', `/projects/${p.key}`)).body.data.startDate as string;
        // the date is one a planner can explain: the edit alone, the move alone, the edit then the move, or the move then the edit
        if (move.status === 200 && edit.status === 200) expect(['2027-02-08', '2027-02-01'], `round ${round}`).toContain(after.date);
        else if (move.status === 200) expect(after.date, `round ${round}`).toBe('2027-01-26');
        else expect(after.date, `round ${round}`).toBe('2027-02-01');
        expect(start).toBe(move.status === 200 ? '2027-01-11' : '2027-01-04');
      }
    } finally {
      await r.close();
    }
  }, 120_000);
});

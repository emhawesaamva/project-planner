// OWN-D164: undo and redo in sequence. Several changes of the same records are undone newest first and redone oldest first, over every kind of change set
// the screens make; an undo out of order either leaves later changes alone or is refused, naming the record in the way. Synthetic data only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeProject } from '../support/projects.ts';
import type { Made } from '../support/projects.ts';
import { refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';
import { dropTestDbs } from '../support/testdb.ts';

let r: Ref;
beforeAll(async () => { r = await refApp({ label: 'p9seq', env: { PP_RATE_LIMIT_ENABLED: 'false', PP_RATE_GLOBAL_PER_MIN: '6000' } }); });
afterAll(async () => { await r.close(); await dropTestDbs(); });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Answer = { status: number; body: any };
type Op = Record<string, unknown>;
interface Blocker { entityType: string; entityId: string; producedVersion: number | null; currentVersion: number | null }

const ok = (answer: Answer): Answer => { expect(answer.status, JSON.stringify(answer.body)).toBeLessThan(300); return answer; };
const undo = (id: string): Promise<Answer> => r.call('POST', `/changes/${id}/undo`, { body: {} });
const redo = (id: string): Promise<Answer> => r.call('POST', `/changes/${id}/redo`, { body: {} });
const undone = async (id: string): Promise<string> => ok(await undo(id)).body.changeSetId as string;
const redone = async (id: string): Promise<string> => ok(await redo(id)).body.changeSetId as string;
const stored = async (collection: string, id: string): Promise<Record<string, unknown> | null> => (await r.db.collection(collection).findOne({ _id: id as never })) as Record<string, unknown> | null;
const versionOf = async (collection: string, id: string): Promise<number> => Number((await stored(collection, id))?.version);
const historySize = async (): Promise<number[]> => Promise.all(['changeSets', 'auditLog', 'changeFeed'].map((name) => r.db.collection(name).countDocuments({})));

/** One change set of `changes.apply`, as the screens send it: the current version is stamped on every update and delete. */
async function apply(operations: Op[]): Promise<{ id: string; ids: Record<string, string> }> {
  const sent = await Promise.all(operations.map(async (op) => (op.op === 'create' ? op : { ...op, expectedVersion: await versionOf(String(op.entity), String(op.id)) })));
  const answer = ok(await r.call('POST', '/changes', { body: { operations: sent } }));
  expect(answer.body.changeSetId).not.toBeNull();
  return { id: answer.body.changeSetId, ids: answer.body.data.idMap };
}
const change = async (operations: Op[]): Promise<string> => (await apply(operations)).id;
const edit = (entity: string, id: string, data: Op): Promise<string> => change([{ op: 'update', entity, id, data }]);
const add = async (entity: string, data: Op): Promise<string> => (await apply([{ op: 'create', entity, tempId: 'x', data }])).ids.x as string;
/** The living record of that name: a redone create has a new id. */
const named = async (entity: string, projectId: string, name: string): Promise<string> => String((await r.db.collection(entity).findOne({ projectId, name }))?._id);

const REFUSED = async (attempt: Promise<Answer>, code: 'undo_blocked' | 'redo_blocked', entityIds: string[]): Promise<void> => {
  const before = await historySize();
  const answer = await attempt;
  expect(answer.status, JSON.stringify(answer.body)).toBe(409);
  expect(answer.body.code).toBe(code);
  expect((answer.body.blockers as Blocker[]).map((one) => one.entityId).sort(), JSON.stringify(answer.body)).toEqual([...entityIds].sort());
  expect(await historySize()).toEqual(before);
};

/** The whole plan (what is in the trash left out) without what every write changes (versions, stamps); a reference reads as the name of what it names, since a redone create has a new id. */
async function plan(): Promise<unknown> {
  const names = new Map<string, string>();
  const rows: Record<string, Record<string, unknown>[]> = {};
  for (const collection of ['projects', 'milestones', 'tasks', 'people', 'assignments', 'dependencies', 'waits']) {
    rows[collection] = (await r.db.collection(collection).find({}).toArray()) as unknown as Record<string, unknown>[];
    for (const row of rows[collection] ?? []) names.set(String(row._id), `<${String(row.key ?? row.name ?? row.title ?? collection)}>`);
  }
  const read = (value: unknown): unknown => {
    if (value instanceof Date) return 'date';
    if (typeof value === 'string') return names.get(value) ?? value;
    if (Array.isArray(value)) return value.map(read);
    if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([key]) => !['version', 'createdAt', 'createdBy', 'updatedAt', 'updatedBy'].includes(key)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, inner]) => [key, read(inner)]));
    return value;
  };
  return Object.fromEntries(Object.entries(rows).map(([collection, list]) => [collection, list.filter((row) => row.deletedAt == null).map((row) => JSON.stringify(read(row))).sort()]));
}

/** Runs the steps, undoes them newest first and redoes them oldest first, twice over; the plan is compared at every stop. */
async function thereAndBack(steps: (() => Promise<string>)[]): Promise<void> {
  const states = [await plan()];
  let ids: string[] = [];
  for (const step of steps) { ids.push(await step()); states.push(await plan()); }
  for (let round = 1; round <= 2; round += 1) {
    for (let at = ids.length - 1; at >= 0; at -= 1) {
      const answer = await undo(ids[at] as string);
      expect(answer.status, `round ${round}, undo ${at + 1}: ${JSON.stringify(answer.body)}`).toBe(201);
      expect(await plan(), `round ${round}, after undo ${at + 1}`).toEqual(states[at]);
    }
    const again: string[] = [];
    for (const [at, id] of ids.entries()) {
      const answer = await redo(id);
      expect(answer.status, `round ${round}, redo ${at + 1}: ${JSON.stringify(answer.body)}`).toBe(201);
      expect(await plan(), `round ${round}, after redo ${at + 1}`).toEqual(states[at + 1]);
      again.push(answer.body.changeSetId as string);
    }
    ids = again; // a redo is a change of its own: it is what the next round undoes
  }
}

const work = (body: Op = {}): Promise<Made> => makeProject(r, { type: 'work', startDate: '2027-02-01', lifecycle: 'active', ...body });
const milestone = (p: Made, name: string, data: Op = {}): Promise<string> => add('milestones', { projectId: p.id, name, ...data });
const task = (p: Made, name: string, data: Op = {}): Promise<string> => add('tasks', { projectId: p.id, name, ...data });
let people = 0;
const person = async (): Promise<string> => ok(await r.call('POST', '/people', { body: { name: `Person ${(people += 1)}`, kind: 'team', capacity: [{ from: '2027-01-04', percent: 100 }] } })).body.data.id as string;

describe('two changes of one record (OWN-D164, defect 1)', () => {
  it('OWN-D164-AC-01 [api] two edits undone newest first are both redone oldest first', async () => {
    const id = await task(await work(), 'One');
    await thereAndBack([() => edit('tasks', id, { name: 'Two' }), () => edit('tasks', id, { name: 'Three' })]);
  });

  it('OWN-D164-AC-01 [api] a redo out of order is refused and names the record; an edit of another field since stays, and does not stand in the way', async () => {
    const id = await task(await work(), 'One');
    const first = await edit('tasks', id, { name: 'Two' });
    const second = await edit('tasks', id, { name: 'Three' });
    await undone(second);
    await undone(first);
    await REFUSED(redo(second), 'redo_blocked', [id]);
    await redone(first);
    await edit('tasks', id, { effortDays: 2 });
    await redone(second); // owner 2026-12-30
    expect(await stored('tasks', id)).toMatchObject({ name: 'Three', effortDays: 2 });
  });
});

describe('a renumbering by another milestone (OWN-D164, defect 2)', () => {
  it('OWN-D164-AC-02 [api] the edit of a milestone is undone and redone after another milestone moved its number; the number stays', async () => {
    const p = await work();
    const [a, b] = [await milestone(p, 'A'), await milestone(p, 'B')];
    const renamed = await edit('milestones', a, { name: 'A2' });
    await edit('milestones', b, { number: 1 });
    await undone(renamed);
    expect(await stored('milestones', a)).toMatchObject({ name: 'A', number: 2 });
    const first = await milestone(p, 'New', { number: 1 });
    await redone(renamed);
    expect(await stored('milestones', a)).toMatchObject({ name: 'A2', number: 3 });
    expect(await stored('milestones', first)).toMatchObject({ number: 1 });
  });

  it('OWN-D164-AC-02 [api] a number the change itself set still stands in the way; a move of the same milestone by hand does not hold back its older rename', async () => {
    const p = await work();
    const [a, b] = [await milestone(p, 'A'), await milestone(p, 'B')];
    await milestone(p, 'C');
    const moved = await edit('milestones', a, { number: 2 }); // B, A, C
    await edit('milestones', b, { number: 2 }); // A, B, C: A was shifted off the number this change gave it
    await REFUSED(undo(moved), 'undo_blocked', [a]);
    const renamed = await edit('milestones', a, { name: 'A2' });
    await edit('milestones', a, { number: 3 });
    await undone(renamed); // owner 2026-12-30: another field
    expect(await stored('milestones', a)).toMatchObject({ name: 'A', number: 3 });
  });

  it('OWN-D164-AC-02 [api] a project edit is undone and redone after milestones were added: only its counter moved', async () => {
    const p = await work({ title: 'Before' });
    const renamed = await edit('projects', p.id, { title: 'After' });
    await milestone(p, 'A');
    await undone(renamed);
    expect(await stored('projects', p.id)).toMatchObject({ title: 'Before', nextMilestoneNumber: 2 });
    await milestone(p, 'B');
    await redone(renamed);
    expect(await stored('projects', p.id)).toMatchObject({ title: 'After', nextMilestoneNumber: 3 });
  });

  it('OWN-D164-AC-02 [api] a milestone added and undone can be redone after the project was edited or another milestone added', async () => {
    const p = await work();
    const added = await change([{ op: 'create', entity: 'milestones', data: { projectId: p.id, name: 'A' } }]);
    await undone(added);
    await edit('projects', p.id, { title: 'Edited since' });
    await milestone(p, 'B');
    await redone(added);
    expect(await stored('projects', p.id)).toMatchObject({ title: 'Edited since', nextMilestoneNumber: 3 });
  });

  it('OWN-D164-AC-02 [api] a milestone added in front is undone after one it shifted was deleted, and undone after it was itself shifted', async () => {
    const p = await work();
    const b = await milestone(p, 'B');
    await milestone(p, 'C');
    const front = await change([{ op: 'create', entity: 'milestones', data: { projectId: p.id, name: 'Front', number: 1 } }]);
    await change([{ op: 'delete', entity: 'milestones', id: b }]);
    await milestone(p, 'Very front', { number: 1 });
    await undone(front);
    const rows = await r.db.collection('milestones').find({ projectId: p.id }).sort({ number: 1 }).toArray();
    expect(rows.map((row) => [row.name, row.number])).toEqual([['Very front', 1], ['C', 2]]);
  });
});

describe('three changes deep, newest first and back (OWN-D164)', () => {
  it('OWN-D164-AC-03 [api] edit, edit, delete of one record; add, edit, delete of one record', async () => {
    const p = await work();
    const id = await task(p, 'One');
    await thereAndBack([() => edit('tasks', id, { name: 'Two' }), () => edit('tasks', id, { name: 'Three' }), () => change([{ op: 'delete', entity: 'tasks', id }])]);
    await thereAndBack([
      () => change([{ op: 'create', entity: 'milestones', data: { projectId: p.id, name: 'M' } }]),
      async () => edit('milestones', await named('milestones', p.id, 'M'), { name: 'M2' }),
      async () => change([{ op: 'delete', entity: 'milestones', id: await named('milestones', p.id, 'M2') }]),
    ]);
  });

  it('OWN-D164-AC-03 [api] paste: tasks added in one change set, one of them edited, a new milestone given to them', async () => {
    const p = await work();
    await thereAndBack([
      () => change([
        { op: 'create', entity: 'milestones', tempId: 'm', data: { projectId: p.id, name: 'Pasted' } },
        ...['P1', 'P2', 'P3'].map((name) => ({ op: 'create', entity: 'tasks', data: { projectId: p.id, name, effortDays: 2, milestoneId: '@m' } })),
      ]),
      async () => edit('tasks', await named('tasks', p.id, 'P2'), { name: 'P2 edited' }),
      async () => change([{ op: 'create', entity: 'tasks', data: { projectId: p.id, name: 'P4', milestoneId: await named('milestones', p.id, 'Pasted') } }]),
    ]);
  });

  it('OWN-D164-AC-03 [api] hand-over: the row moves, is changed, and is merged into another', async () => {
    const [p, from, to, third] = [await work(), await person(), await person(), await person()];
    const mine = await add('assignments', { projectId: p.id, personId: from, allocationPercent: 50, role: 'Lead' });
    const theirs = await add('assignments', { projectId: p.id, personId: third, allocationPercent: 30 });
    const line = await add('dependencies', { projectId: p.id, type: 'decision', title: 'Contract', ownerId: from });
    await thereAndBack([
      () => change([{ op: 'update', entity: 'assignments', id: mine, data: { personId: to } }, { op: 'update', entity: 'dependencies', id: line, data: { ownerId: to } }]),
      () => edit('assignments', mine, { allocationPercent: 40 }),
      () => change([{ op: 'delete', entity: 'assignments', id: mine }, { op: 'update', entity: 'assignments', id: theirs, data: { allocationPercent: 70, role: 'Lead' } }, { op: 'update', entity: 'dependencies', id: line, data: { ownerId: third } }]),
    ]);
  });

  it('OWN-D164-AC-03 [api] shift: the start moves twice with its milestones, waits and needed-by dates, with an edit between', async () => {
    const p = await work();
    const m = await milestone(p, 'M', { date: '2027-03-01' });
    await add('waits', { projectId: p.id, name: 'W', startDate: '2027-02-15', days: 5 });
    await add('dependencies', { projectId: p.id, type: 'decision', title: 'Needed', milestoneId: m, needBy: '2027-03-01' });
    await thereAndBack([
      () => edit('projects', p.id, { startDate: '2027-02-08' }),
      () => edit('milestones', m, { name: 'M2' }),
      () => edit('projects', p.id, { startDate: '2027-02-22' }),
    ]);
    await thereAndBack([
      () => edit('milestones', m, { date: '2027-04-01' }),
      () => edit('projects', p.id, { startDate: '2027-03-01' }),
      () => edit('milestones', m, { date: '2027-05-03' }),
    ]);
  });

  it('OWN-D164-AC-03 [api] what-if applied: several kinds of record in one change set, then an edit of each', async () => {
    const [p, who] = [await work({ sizeDays: 20 }), await person()];
    const m = await milestone(p, 'M', { date: '2027-03-01' });
    const on = await add('assignments', { projectId: p.id, personId: who, allocationPercent: 50 });
    await thereAndBack([
      () => change([
        { op: 'update', entity: 'projects', id: p.id, data: { startDate: '2027-02-08' } }, { op: 'update', entity: 'assignments', id: on, data: { allocationPercent: 80 } },
        { op: 'update', entity: 'milestones', id: m, data: { date: '2027-04-01' } }, { op: 'create', entity: 'tasks', data: { projectId: p.id, name: 'T', effortDays: 3 } },
      ]),
      async () => change([{ op: 'update', entity: 'milestones', id: m, data: { status: 'done' } }, { op: 'update', entity: 'tasks', id: await named('tasks', p.id, 'T'), data: { effortDays: 5 } }]),
      () => edit('projects', p.id, { title: 'After the draft', startDate: '2027-02-15' }),
    ]);
  });

  it('OWN-D164-AC-03 [api] archive: an edit, the archive and the unarchive; edits, delete and restore of a project', async () => {
    const p = await work();
    const flag = (name: 'archive' | 'unarchive') => async (): Promise<string> => ok(await r.call('POST', `/projects/${p.id}/${name}`, { ifMatch: await versionOf('projects', p.id), body: {} })).body.changeSetId as string;
    await thereAndBack([() => edit('projects', p.id, { title: 'Edited' }), flag('archive'), flag('unarchive')]);
    const remove = async (): Promise<string> => ok(await r.call('DELETE', `/projects/${p.key}`, { ifMatch: await versionOf('projects', p.id) })).body.changeSetId as string;
    await thereAndBack([() => edit('projects', p.id, { title: 'Edited again' }), () => edit('projects', p.id, { title: 'And again' }), remove]);
    // the restore is undone first; its redo is refused, because a redo never writes into a deleted project (ruling Q5): it is restored again instead
    ok(await r.call('POST', `/projects/${p.id}/restore`, { body: {} }));
    const [renamed, gone] = [await edit('projects', p.id, { title: 'Last' }), await remove()];
    const back = ok(await r.call('POST', `/projects/${p.id}/restore`, { body: {} })).body.changeSetId as string;
    for (const id of [back, gone, renamed]) await undone(id);
    for (const id of [renamed, gone]) await redone(id);
    expect((await redo(back)).body).toMatchObject({ code: 'redo_blocked', blockers: [{ entityId: p.id, reason: 'project_deleted' }] });
  });

  it('OWN-D164-AC-03 [api] split: the undo brings everything back, and the redo splits again into the same project, with the key it had', async () => {
    const p = await work();
    const m = await milestone(p, 'Goes');
    const t = await task(p, 'Goes too', { milestoneId: m });
    const before = await plan();
    const renamed = await edit('tasks', t, { name: 'Goes along' });
    const split = await change([
      { op: 'create', entity: 'projects', tempId: 'new', data: { title: 'Part two', key: `${p.key}-b`, type: 'work', lifecycle: 'active', startDate: '2027-03-01' } },
      { op: 'create', entity: 'milestones', tempId: 'm1', data: { projectId: '@new', name: 'Goes' } }, { op: 'create', entity: 'tasks', data: { projectId: '@new', name: 'Goes along', milestoneId: '@m1' } },
      { op: 'delete', entity: 'tasks', id: t }, { op: 'delete', entity: 'milestones', id: m },
    ]);
    await undone(split);
    await undone(renamed);
    expect(await plan()).toEqual(before); // the new project is in the trash
    await redone(renamed);
    const made = await r.db.collection('projects').findOne({ key: `${p.key}-b` });
    const again = await redone(split); // owner 2026-12-30
    expect(await stored('projects', String(made?._id))).toMatchObject({ key: `${p.key}-b`, deletedAt: null, createdAt: made?.createdAt });
    expect(await r.db.collection('projects').countDocuments({ key: `${p.key}-b` })).toBe(1);
    expect((await r.db.collection('milestones').find({ projectId: String(made?._id) }).toArray()).map((row) => [row.name, row.number])).toEqual([['Goes', 1]]);
    await undone(again);
    await undone(await redone(again)); // and once more there and back
  });
});

describe('out of order (OWN-D164)', () => {
  it('OWN-D164-AC-04 [api] an older change is refused while a newer one of the same record stands, and goes once the newer one is undone', async () => {
    const p = await work();
    const m = await milestone(p, 'M', { date: '2027-03-01' });
    const other = await task(p, 'Other');
    const shift = await edit('projects', p.id, { startDate: '2027-02-08' }); // carries M
    const aside = await edit('tasks', other, { name: 'Aside' });
    const dated = await edit('milestones', m, { date: '2027-06-01' });
    await REFUSED(undo(shift), 'undo_blocked', [m]);
    await undone(aside); // no record in common: the order does not matter
    await undone(dated);
    await undone(shift);
    expect(await stored('milestones', m)).toMatchObject({ date: '2027-03-01' });
    await REFUSED(redo(dated), 'redo_blocked', [m]);
    await redone(shift);
    await redone(dated);
    await redone(aside);
    expect(await stored('milestones', m)).toMatchObject({ date: '2027-06-01' });
  });

  it('OWN-D164-AC-04 [api] a redone create that someone changed stands in the way of the redo of the next change, named by the id the change knows and by its new one', async () => {
    const p = await work();
    const pasted = await change([{ op: 'create', entity: 'tasks', data: { projectId: p.id, name: 'P' } }]);
    const renamed = await edit('tasks', await named('tasks', p.id, 'P'), { name: 'P2' });
    await undone(renamed);
    await undone(pasted);
    await redone(pasted);
    const [old, id] = [(await stored('changeSets', renamed) as unknown as { entities: { entityId: string }[] }).entities[0]?.entityId as string, await named('tasks', p.id, 'P')];
    expect(id).not.toBe(old);
    await edit('tasks', id, { name: 'P9' });
    await REFUSED(redo(renamed), 'redo_blocked', [old]);
    expect((await redo(renamed)).body.detail).toContain(id);
    expect(await stored('tasks', id)).toMatchObject({ name: 'P9' });
  });

  it('OWN-D164-AC-04 [api] a person added and given to a project, both undone and both redone: the same person comes back; a deleted record is named', async () => {
    const p = await work();
    const name = `Person ${(people += 1)}`;
    const before = await plan();
    const added = await apply([{ op: 'create', entity: 'people', tempId: 'x', data: { name, kind: 'team' } }]);
    const given = await change([{ op: 'create', entity: 'assignments', data: { projectId: p.id, personId: added.ids.x, allocationPercent: 20 } }]);
    await undone(given);
    await undone(added.id);
    expect(await plan()).toEqual(before);
    await redone(added.id); // owner 2026-12-30
    await redone(given);
    expect(await r.db.collection('people').countDocuments({ name })).toBe(1);
    expect(await r.db.collection('assignments').countDocuments({ projectId: p.id, personId: added.ids.x as string })).toBe(1);
    const id = await task(p, 'Gone');
    const renamed = await edit('tasks', id, { name: 'Gone soon' });
    await change([{ op: 'delete', entity: 'tasks', id }]);
    await REFUSED(undo(renamed), 'undo_blocked', [id]);
  });
});

describe('what was entered since stays as it is (OWN-D164, review of 2026-12-28)', () => {
  const dateOf = async (id: string): Promise<unknown> => (await stored('milestones', id))?.date;

  it.each(['before', 'after'] as const)('OWN-D164-AC-06 [api] redo of a start move is refused when a milestone was added %s its undo: the milestone would move too', async (when) => {
    const p = await work();
    const moved = await edit('projects', p.id, { startDate: '2027-02-08' });
    let since = when === 'before' ? await milestone(p, 'Since', { date: '2027-03-10' }) : '';
    await undone(moved);
    if (when === 'after') since = await milestone(p, 'Since', { date: '2027-03-10' });
    await REFUSED(redo(moved), 'redo_blocked', [since]);
    expect((await redo(moved)).body.detail).toContain('milestone "Since"');
    expect(await dateOf(since)).toBe('2027-03-10');
  });

  it('OWN-D164-AC-06 [api] so is it when a wait was added, or an undated milestone got a date', async () => {
    const p = await work();
    const m = await milestone(p, 'Undated');
    const moved = await edit('projects', p.id, { startDate: '2027-02-08' });
    await undone(moved);
    await edit('milestones', m, { date: '2027-03-10' });
    const wait = await add('waits', { projectId: p.id, name: 'W', startDate: '2027-02-15', days: 5 });
    await REFUSED(redo(moved), 'redo_blocked', [m, wait]);
    await change([{ op: 'delete', entity: 'waits', id: wait }]);
    await edit('milestones', m, { date: null });
    await redone(moved);
  });

  it('OWN-D164-AC-06 [api] a Scope entered since is not cleared: not by the redo of a task with days, nor by the undo of its delete', async () => {
    const p = await work();
    const sized = await change([{ op: 'create', entity: 'tasks', data: { projectId: p.id, name: 'T', effortDays: 3 } }]);
    await undone(sized);
    await edit('projects', p.id, { sizeDays: 30 });
    await REFUSED(redo(sized), 'redo_blocked', [p.id]);
    const q = await work();
    const id = await task(q, 'T', { effortDays: 3 });
    const gone = await change([{ op: 'delete', entity: 'tasks', id }]);
    await edit('projects', q.id, { sizeDays: 30 });
    await REFUSED(undo(gone), 'undo_blocked', [q.id]);
    for (const one of [p, q]) expect(await stored('projects', one.id)).toMatchObject({ sizeDays: 30 });
  });

  it('OWN-D164-AC-06 [api] redo of a milestone delete does not take a later task off the milestone', async () => {
    const p = await work();
    const m = await milestone(p, 'M');
    const early = await task(p, 'Early', { milestoneId: m });
    const gone = await change([{ op: 'delete', entity: 'milestones', id: m, detach: true }]);
    await undone(gone);
    const late = await task(p, 'Late', { milestoneId: m });
    await REFUSED(redo(gone), 'redo_blocked', [late]);
    expect(await stored('tasks', late)).toMatchObject({ milestoneId: m });
    await edit('tasks', late, { milestoneId: null });
    await redone(gone);
    expect(await stored('tasks', early)).toMatchObject({ milestoneId: null });
  });

  it('OWN-D164-AC-07 [api] the undo of the first task with days is refused while another task has days: the old Scope cannot stand beside it', async () => {
    const p = await work({ sizeDays: 20 });
    const first = await change([{ op: 'create', entity: 'tasks', data: { projectId: p.id, name: 'First', effortDays: 3 } }]);
    const second = await change([{ op: 'create', entity: 'tasks', data: { projectId: p.id, name: 'Second', effortDays: 2 } }]);
    await REFUSED(undo(first), 'undo_blocked', [p.id]);
    expect((await undo(first)).body.detail).toContain('The size comes from the task days');
    await undone(second);
    await undone(first);
    expect(await stored('projects', p.id)).toMatchObject({ sizeDays: 20 });
  });
});

describe('the order of milestones (OWN-D164, review of 2026-12-28)', () => {
  const order = async (p: Made): Promise<string> => {
    const rows = await r.db.collection('milestones').find({ projectId: p.id, kind: 'milestone' }).sort({ number: 1 }).toArray();
    expect(rows.map((row) => row.number)).toEqual(rows.map((_, index) => index + 1));
    return rows.map((row) => row.name).join('');
  };
  const four = async (): Promise<{ p: Made; id: (name: string) => Promise<string> }> => {
    const p = await work();
    for (const name of ['A', 'B', 'C', 'D']) await milestone(p, name);
    return { p, id: (name) => named('milestones', p.id, name) };
  };

  it('OWN-D164-AC-08 [api] a reorder is not undone, nor redone, while a later add, delete or move in the project stands', async () => {
    const { p, id } = await four();
    const moved = await edit('milestones', await id('D'), { number: 1 });
    const a = await id('A');
    const gone = await change([{ op: 'delete', entity: 'milestones', id: a }]);
    await REFUSED(undo(moved), 'undo_blocked', [a]);
    await undone(gone);
    await undone(moved);
    expect(await order(p)).toBe('ABCD');
    const extra = await change([{ op: 'create', entity: 'milestones', data: { projectId: p.id, name: 'E' } }]);
    await REFUSED(redo(moved), 'redo_blocked', [await id('E')]);
    await undone(extra);
    const again = await redone(moved);
    const other = await edit('milestones', await id('C'), { number: 2 }); // D C A B
    await REFUSED(undo(again), 'undo_blocked', [await id('C')]);
    await undone(other);
    await undone(again);
    expect(await order(p)).toBe('ABCD');
  });

  it('OWN-D164-AC-08 [api] two deletes undone in either order bring the first order back', async () => {
    for (const newestFirst of [true, false]) {
      const { p, id } = await four();
      const sets = [];
      for (const name of ['A', 'B']) sets.push(await change([{ op: 'delete', entity: 'milestones', id: await id(name) }]));
      for (const set of newestFirst ? sets.reverse() : sets) await undone(set);
      expect(await order(p)).toBe('ABCD');
    }
  });

  it('OWN-D164-AC-08 [api] a deleted milestone comes back between its old neighbours, whatever was added since; refused when they changed places', async () => {
    const { p, id } = await four();
    const gone = await change([{ op: 'delete', entity: 'milestones', id: await id('B') }]);
    await milestone(p, 'X', { number: 1 });
    await milestone(p, 'Y');
    await undone(gone);
    expect(await order(p)).toBe('XABCDY');
    const again = await redone(gone);
    await edit('milestones', await id('A'), { number: 5 }); // X C D Y A
    await REFUSED(undo(again), 'undo_blocked', [await id('C')]);
  });
});

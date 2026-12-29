// OWN-D175: the rules that an undo runs on what it puts back judge the plan as the undo leaves it, with the records the same undo restores or removes: the
// people order, a project's goals and group, and what still uses a goal, a group or a person. Synthetic data only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeProject } from '../support/projects.ts';
import type { Made } from '../support/projects.ts';
import { refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';
import { dropTestDbs } from '../support/testdb.ts';

let r: Ref;
beforeAll(async () => { r = await refApp({ label: 'p9refs', env: { PP_RATE_LIMIT_ENABLED: 'false', PP_RATE_GLOBAL_PER_MIN: '6000' } }); });
afterAll(async () => { await r.close(); await dropTestDbs(); });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Answer = { status: number; body: any };
type Op = Record<string, unknown>;
type Kind = 'goals' | 'groups';
const KINDS = ['goals', 'groups'] as const;

const ok = (answer: Answer): Answer => { expect(answer.status, JSON.stringify(answer.body)).toBeLessThan(300); return answer; };
const undo = (id: string): Promise<Answer> => r.call('POST', `/changes/${id}/undo`, { body: {} });
const redo = (id: string): Promise<Answer> => r.call('POST', `/changes/${id}/redo`, { body: {} });
const undone = async (id: string): Promise<string> => { const answer = await undo(id); expect(answer.status, JSON.stringify(answer.body)).toBe(201); return answer.body.changeSetId; };
const redone = async (id: string): Promise<string> => { const answer = await redo(id); expect(answer.status, JSON.stringify(answer.body)).toBe(201); return answer.body.changeSetId; };
const stored = async (collection: string, id: string): Promise<Record<string, unknown> | null> => (await r.db.collection(collection).findOne({ _id: id as never })) as Record<string, unknown> | null;
const versionOf = async (collection: string, id: string): Promise<number> => Number((await stored(collection, id))?.version);
const send = async (operations: Op[]): Promise<Answer> => r.call('POST', '/changes', { body: { operations: await Promise.all(operations.map(async (op) => (op.op === 'create' || String(op.id).startsWith('@') ? op : { ...op, expectedVersion: await versionOf(String(op.entity), String(op.id)) }))) } });
const change = async (operations: Op[]): Promise<{ id: string; ids: Record<string, string> }> => { const answer = ok(await send(operations)); return { id: answer.body.changeSetId, ids: answer.body.data.idMap }; };
const edit = async (entity: string, id: string, data: Op): Promise<string> => (await change([{ op: 'update', entity, id, data }])).id;
const remove = async (entity: string, id: string): Promise<string> => ok(await r.call('DELETE', `/${entity}/${id}`, { ifMatch: await versionOf(entity, id) })).body.changeSetId as string;
const restore = async (id: string): Promise<void> => { ok(await r.call('POST', `/projects/${id}/restore`, { ifMatch: await versionOf('projects', id), body: {} })); };
const historySize = async (): Promise<number[]> => Promise.all(['changeSets', 'auditLog', 'changeFeed'].map((name) => r.db.collection(name).countDocuments({})));
/** Refused, nothing written; the answer, for what it names. */
const refused = async (attempt: () => Promise<Answer>, code: string): Promise<Answer['body']> => {
  const before = await historySize();
  const answer = await attempt();
  expect(answer.body.code, JSON.stringify(answer.body)).toBe(code);
  expect(await historySize()).toEqual(before);
  return answer.body;
};

let serial = 0;
const label = (stem: string): string => `${stem} ${(serial += 1)}`;
const person = async (): Promise<string> => ok(await r.call('POST', '/people', { body: { name: label('Person'), kind: 'team' } })).body.data.id as string;
const made = async (kind: Kind): Promise<string> => ok(await r.call('POST', `/${kind}`, { body: { name: label(kind), ...(kind === 'goals' ? { color: '#336699' } : {}) } })).body.data.id as string;
const work = (body: Op = {}): Promise<Made> => makeProject(r, { type: 'work', startDate: '2027-02-01', lifecycle: 'active', ...body });
const link = (kind: Kind, id: string): Op => (kind === 'goals' ? { goalIds: [id] } : { groupId: id });
const unlink = (kind: Kind): Op => (kind === 'goals' ? { goalIds: [] } : { groupId: null });
const order = async (): Promise<string[]> => (await stored('settings', 'settings'))?.peopleOrder as string[];
/** Saves the order as the People page does: everybody who is not deleted, `first` in front. */
async function reorder(first: string[]): Promise<string> {
  const live = (await r.db.collection('people').find({ deletedAt: null }).sort({ _id: 1 }).toArray()).map((row) => String(row._id));
  return ok(await r.call('POST', '/people/reorder', { body: { personIds: [...first, ...live.filter((id) => !first.includes(id))] } })).body.changeSetId as string;
}

describe('a person in the saved people order (OWN-D175)', () => {
  it('OWN-D175-AC-01 [api] the undo of a delete brings the person back at their place, also after another setting changed, and it can be redone', async () => {
    const [a, b, c] = [await person(), await person(), await person()];
    await reorder([c, b, a]);
    const before = await order();
    const gone = await remove('people', b);
    expect(await order()).toEqual(before.filter((id) => id !== b));
    await undone(gone);
    expect(await order()).toEqual(before);
    expect(await stored('people', b)).toMatchObject({ deletedAt: null });
    const again = await redone(gone);
    expect(await order()).toEqual(before.filter((id) => id !== b));
    ok(await r.call('PATCH', '/settings', { ifMatch: await versionOf('settings', 'settings'), body: { staleDaysDefault: 21 } }));
    await undone(again);
    expect(await order()).toEqual(before);
    expect(await stored('settings', 'settings')).toMatchObject({ staleDaysDefault: 21 });
  });

  it('OWN-D175-AC-01 [api] the order still names living people only, and a later order still blocks', async () => {
    const [a, b, c] = [await person(), await person(), await person()];
    await reorder([a, b, c]);
    const first = await remove('people', a);
    const second = await remove('people', b);
    const settings = await versionOf('settings', 'settings');
    expect((await refused(() => undo(first), 'undo_blocked')).blockers).toEqual([expect.objectContaining({ entityType: 'settings', currentVersion: settings })]);
    expect((await refused(() => r.call('PATCH', '/settings', { ifMatch: settings, body: { peopleOrder: [a, c] } }), 'validation')).errors[0]).toMatchObject({ code: 'reference_unresolved' });
    await undone(second);
    await undone(first);
    expect((await order()).slice(0, 3)).toEqual([a, b, c]);
  });

  it('OWN-D175-AC-02 [api] an undo or a redo that would take a person out of an order saved since names it', async () => {
    const text = 'It would also change what was entered or changed since: the settings "Order of people".';
    const add = ok(await r.call('POST', '/people', { body: { name: label('Person'), kind: 'team' } }));
    const saved = await reorder([add.body.data.id]);
    const blockers = [expect.objectContaining({ entityType: 'settings', entityId: 'settings' })];
    expect(await refused(() => undo(add.body.changeSetId), 'undo_blocked')).toMatchObject({ detail: text, blockers });
    await undone(saved);
    await undone(add.body.changeSetId);
    const other = await person();
    const gone = await remove('people', other);
    await undone(gone);
    await reorder([other]);
    expect(await refused(() => redo(gone), 'redo_blocked')).toMatchObject({ detail: text, blockers });
  });
});

describe.each(KINDS)('%s and the projects that use them (OWN-D175)', (kind) => {
  it('OWN-D175-AC-03 [api] deleted while a project in the trash used it, it comes back on the project once that is restored', async () => {
    const id = await made(kind);
    const p = await work(link(kind, id));
    await remove('projects', p.id);
    const gone = await remove(kind, id);
    expect((await refused(() => undo(gone), 'undo_blocked')).detail).toBe('The project is deleted. Restore the project first.');
    await restore(p.id);
    expect(await stored('projects', p.id)).toMatchObject(unlink(kind));
    await undone(gone);
    expect(await stored(kind, id)).not.toBeNull();
    expect(await stored('projects', p.id)).toMatchObject(link(kind, id));
  });

  it('OWN-D175-AC-03 [api] so does one that was archived: an undo puts it back, it does not add it', async () => {
    const id = await made(kind);
    const p = await work(link(kind, id));
    await remove('projects', p.id);
    await edit(kind, id, { archived: true });
    const gone = await remove(kind, id);
    await restore(p.id);
    await undone(gone);
    expect(await stored(kind, id)).toMatchObject({ archived: true });
    expect(await stored('projects', p.id)).toMatchObject(link(kind, id));
    if (kind === 'goals') { // the rule for a change of the user's own stands
      await edit('projects', p.id, unlink(kind));
      await refused(() => send([{ op: 'update', entity: 'projects', id: p.id, data: link(kind, id) }]), 'validation');
    }
  });

  it('OWN-D175-AC-03 [api] an undo that would name one that is gone for good is still refused', async () => {
    const id = await made(kind);
    const p = await work(link(kind, id));
    const taken = await edit('projects', p.id, unlink(kind));
    await remove(kind, id);
    expect((await refused(() => undo(taken), 'undo_blocked')).blockers).toEqual([expect.objectContaining({ entityType: 'projects', entityId: p.id, code: kind === 'goals' ? 'project.goal_unknown' : 'project.group_unknown' })]);
  });

  it('OWN-D175-AC-04 [api] made and given to a project in one change set, it goes with one undo and comes with one redo', async () => {
    const p = await work();
    const { id, ids } = await change([{ op: 'create', entity: kind, tempId: 'x', data: { name: label(kind), ...(kind === 'goals' ? { color: '#336699' } : {}) } }, { op: 'update', entity: 'projects', id: p.id, data: link(kind, '@x') }]);
    expect(await stored('projects', p.id)).toMatchObject(link(kind, String(ids.x)));
    await undone(id);
    expect(await stored(kind, String(ids.x))).toBeNull();
    expect(await stored('projects', p.id)).toMatchObject(unlink(kind));
    await redone(id);
    expect(await stored('projects', p.id)).not.toMatchObject(unlink(kind));
  });

  it('OWN-D175-AC-04 [api] a delete is judged by what the change set leaves: taken off the project it goes, given to one it stays', async () => {
    const [id, other] = [await made(kind), await made(kind)];
    const [p, q] = [await work(link(kind, id)), await work()];
    expect((await refused(() => send([{ op: 'update', entity: 'projects', id: q.id, data: link(kind, other) }, { op: 'delete', entity: kind, id: other }]), 'validation')).errors[0]).toMatchObject({ code: kind === 'goals' ? 'project.goal_unknown' : 'project.group_unknown' });
    const gone = await change([{ op: 'update', entity: 'projects', id: p.id, data: unlink(kind) }, { op: 'delete', entity: kind, id }]);
    expect(await stored(kind, id)).toBeNull();
    await undone(gone.id);
    expect(await stored('projects', p.id)).toMatchObject(link(kind, id));
  });

  it('OWN-D175-AC-05 [api] the undo of its creation is refused while a project in the trash still uses it, and that project can be restored', async () => {
    const answer = ok(await r.call('POST', `/${kind}`, { body: { name: label(kind), ...(kind === 'goals' ? { color: '#336699' } : {}) } }));
    const id = answer.body.data.id as string;
    const p = await work(link(kind, id));
    await remove('projects', p.id);
    const body = await refused(() => undo(answer.body.changeSetId), 'undo_blocked');
    expect(body.blockers).toEqual([{ entityType: kind, entityId: id, referencedBy: [{ entityType: 'projects', id: p.id }] }]);
    expect(body.detail).toContain('a project in the trash');
    await restore(p.id);
    expect(await stored('projects', p.id)).toMatchObject(link(kind, id));
  });
});

describe('what else an undo puts back (OWN-D175)', () => {
  it('OWN-D175-AC-04 [api] a person made with an allocation in one change set goes with one undo; one given work since stays', async () => {
    const p = await work();
    const both = (): Promise<{ id: string; ids: Record<string, string> }> => change([{ op: 'create', entity: 'people', tempId: 'x', data: { name: label('Person'), kind: 'team' } }, { op: 'create', entity: 'assignments', data: { projectId: p.id, personId: '@x', allocationPercent: 50 } }]);
    const one = await both();
    await undone(one.id);
    expect((await stored('people', String(one.ids.x)))?.deletedAt).not.toBeNull();
    expect(await r.db.collection('assignments').countDocuments({ personId: one.ids.x })).toBe(0);
    const two = await both();
    const q = await work();
    await change([{ op: 'create', entity: 'dependencies', data: { projectId: q.id, type: 'decision', title: 'D', ownerId: two.ids.x } }]);
    expect((await refused(() => undo(two.id), 'undo_blocked')).blockers[0]).toMatchObject({ entityType: 'people', referencedBy: [expect.objectContaining({ entityType: 'dependencies' })] });
  });

  it('OWN-D175-AC-06 [api] a side effect is judged by the fields it puts back: a dependency gets its milestone again though the project it waits on is in the trash', async () => {
    const [p, q] = [await work(), await work()];
    const m = (await change([{ op: 'create', entity: 'milestones', tempId: 'm', data: { projectId: p.id, name: 'M' } }])).ids.m as string;
    const d = (await change([{ op: 'create', entity: 'dependencies', tempId: 'd', data: { projectId: p.id, type: 'project', title: 'D', milestoneId: m, target: { projectId: q.id, milestoneId: null } } }])).ids.d as string;
    const gone = (await change([{ op: 'delete', entity: 'milestones', id: m, detach: true }])).id;
    expect(await stored('dependencies', d)).toMatchObject({ milestoneId: null });
    await remove('projects', q.id);
    await undone(gone);
    expect(await stored('dependencies', d)).toMatchObject({ milestoneId: m, target: { projectId: q.id } });
  });
});

describe('links inside one change set (OWN-D175, API 1.74)', () => {
  const inTheApp = async (body: { operations: Op[] }): Promise<{ code: string; message: string }[]> => {
    const answer = await r.call('POST', '/changes/preview', { body });
    expect(answer.body.data.valid, JSON.stringify(answer.body)).toBe(true);
    return answer.body.data.warnings;
  };
  const stamped = async (operations: Op[]): Promise<{ operations: Op[] }> => ({ operations: await Promise.all(operations.map(async (op) => (op.op === 'create' ? op : { ...op, expectedVersion: await versionOf(String(op.entity), String(op.id)) }))) });

  it('OWN-D175-AC-08 [api] a calendar window names a project made in the same change set; one that does not exist is still refused', async () => {
    const window = (projectIds: string[]): Op => ({ op: 'create', entity: 'events', tempId: 'e', data: { name: label('Window'), kind: 'freeze', scope: 'projects', projectIds, start: '2027-04-05', finish: '2027-04-09' } });
    const { id, ids } = await change([{ op: 'create', entity: 'projects', tempId: 'p', data: { key: `window-${(serial += 1)}`, title: label('Window project'), type: 'work', lifecycle: 'active', startDate: '2027-02-01' } }, window(['@p'])]);
    expect(await stored('events', String(ids.e))).toMatchObject({ projectIds: [ids.p] });
    await undone(id);
    expect(await stored('events', String(ids.e))).toBeNull();
    expect((await refused(() => send([window(['prj_01JD5K8Q2M7R4T9W3XAB6C0DEF'])]), 'validation')).errors[0].path).toContain('/projectIds');
  });

  it('OWN-D175-AC-09 [api] a person made inactive, or a stakeholder: the warning names the projects that the change set leaves them on', async () => {
    for (const data of [{ active: false }, { kind: 'stakeholder' }]) {
      const code = 'active' in data ? 'person.inactive_assigned' : 'person.stakeholder_assigned';
      const [who, p, q] = [await person(), await work(), await work()];
      const a = (await change([{ op: 'create', entity: 'assignments', tempId: 'a', data: { projectId: p.id, personId: who, allocationPercent: 50 } }])).ids.a as string;
      const leaves: Op = { op: 'update', entity: 'people', id: who, data };
      const said = async (operations: Op[]): Promise<string[]> => (await inTheApp(await stamped(operations))).filter((one) => one.code === code).map((one) => one.message);
      expect((await said([leaves]))[0]).toContain(`Title ${p.key}`);
      expect(await said([leaves, { op: 'delete', entity: 'assignments', id: a }])).toEqual([]);
      const moved = await said([leaves, { op: 'delete', entity: 'assignments', id: a }, { op: 'create', entity: 'assignments', data: { projectId: q.id, personId: who, allocationPercent: 20 } }]);
      expect(moved[0]).toContain(`Title ${q.key}`);
      expect(moved[0]).not.toContain(`Title ${p.key}`);
    }
  });

  it('OWN-D175-AC-09 [api] a project that is cancelled: the warning names what waits on it after the change set, a new project too and by its new name', async () => {
    const [p, q] = [await work(), await work()];
    await change([{ op: 'create', entity: 'dependencies', data: { projectId: q.id, type: 'project', title: 'Old', target: { projectId: p.id, milestoneId: null } } }]);
    const cancel: Op = { op: 'update', entity: 'projects', id: p.id, data: { lifecycle: 'cancelled', closure: { date: '2026-12-01', outcome: 'x' } } };
    const said = async (operations: Op[]): Promise<string[]> => (await inTheApp(await stamped(operations))).filter((one) => one.code === 'project.has_dependents').map((one) => one.message);
    expect((await said([cancel]))[0]).toContain(`Title ${q.key}`);
    const title = label('Waiting project');
    const both = await said([cancel, { op: 'create', entity: 'projects', tempId: 'n', data: { key: `waiting-${serial}`, title, type: 'work', lifecycle: 'active', startDate: '2027-02-01' } }, { op: 'create', entity: 'dependencies', data: { projectId: '@n', type: 'project', title: 'New', target: { projectId: p.id, milestoneId: null } } }]);
    expect(both[0]).toContain(title);
    expect(both[0]).toMatch(/^2 open dependencies wait/);
    expect((await said([cancel, { op: 'update', entity: 'projects', id: q.id, data: { title: 'Renamed here' } }]))[0]).toContain('Renamed here');
  });
});

describe('keys and places inside one change set (OWN-D175, API 1.74)', () => {
  const rename = (p: Made, key: string): Op => ({ op: 'update', entity: 'projects', id: p.id, data: { key } });
  const add = (key: string): Op => ({ op: 'create', entity: 'projects', tempId: 'n', data: { key, title: label('Taker'), type: 'work', lifecycle: 'active', startDate: '2027-02-01' } });
  const free = (): string => `free-${(serial += 1)}`;
  const taken = async (operations: Op[]): Promise<void> => { expect((await refused(() => send(operations), 'duplicate')).errors[0]).toMatchObject({ code: 'project.key_duplicate', path: expect.stringContaining('/key') }); };

  it('OWN-D175-AC-10 [api] a key that the same change set retires is not given to another project, whatever the order of the operations', async () => {
    const [p, q] = [await work(), await work()];
    await taken([rename(p, free()), add(p.key)]);
    await taken([add(p.key), rename(p, free())]);
    await taken([rename(p, free()), rename(q, p.key)]);
    await taken([rename(p, q.key), rename(q, p.key)]);
    ok(await send([rename(p, free()), add(free())])); // two free keys
  });

  it('OWN-D175-AC-10 [api] two renames of one project in a change set take no key of another project on the way, nor its own first one back', async () => {
    const [p, q] = [await work(), await work()];
    await taken([rename(p, q.key), rename(p, free())]);
    await taken([rename(p, free()), rename(p, p.key)]);
    const [middle, last] = [free(), free()];
    await change([rename(p, middle), rename(p, last)]);
    expect((await stored('projects', p.id))).toMatchObject({ key: last, previousKeys: [{ key: p.key }, { key: middle }] });
  });

  it('OWN-D175-AC-10 [api] a rename is undone and redone, and undone after another project was renamed', async () => {
    const [p, q] = [await work(), await work()];
    const key = free();
    const renamed = (await change([rename(p, key)])).id;
    await undone(renamed);
    expect(await stored('projects', p.id)).toMatchObject({ key: p.key, previousKeys: [] });
    const again = await redone(renamed);
    expect(await stored('projects', p.id)).toMatchObject({ key, previousKeys: [{ key: p.key }] });
    await change([rename(q, free())]);
    await undone(again);
    expect(await stored('projects', p.id)).toMatchObject({ key: p.key, previousKeys: [] });
  });

  it('OWN-D175-AC-11 [api] goals made in one change set without a place go last in the order of the request, after one that names its place; so do tasks, allocations and dependencies', async () => {
    const goal = (tempId: string, sortOrder?: number): Op => ({ op: 'create', entity: 'goals', tempId, data: { name: label('Goal'), color: '#336699', ...(sortOrder === undefined ? {} : { sortOrder }) } });
    const top = Math.max(-1, ...(await r.db.collection('goals').find({}).toArray()).map((row) => Number(row.sortOrder)));
    const placeOf = async (entity: string, ids: Record<string, string>, names: string[]): Promise<number[]> => Promise.all(names.map(async (name) => Number((await stored(entity, String(ids[name])))?.sortOrder)));
    const { id, ids } = await change([goal('a'), goal('b'), goal('c')]);
    expect(await placeOf('goals', ids, ['a', 'b', 'c'])).toEqual([top + 1, top + 2, top + 3]);
    await undone(id);
    await redone(id);
    expect((await r.db.collection('goals').find({ sortOrder: { $gt: top } }).sort({ sortOrder: 1 }).toArray()).map((row) => row.sortOrder)).toEqual([top + 1, top + 2, top + 3]);
    const mixed = (await change([goal('a'), goal('b', top + 9), goal('c')])).ids;
    expect(await placeOf('goals', mixed, ['a', 'b', 'c'])).toEqual([top + 10, top + 9, top + 11]);
    const p = await work();
    for (const [entity, data] of [['tasks', (n: string) => ({ name: n })], ['dependencies', (n: string) => ({ type: 'decision', title: n })]] as const) {
      const made = (await change(['a', 'b', 'c'].map((name) => ({ op: 'create', entity, tempId: name, data: { projectId: p.id, ...data(name) } })))).ids;
      expect(await placeOf(entity, made, ['a', 'b', 'c']), entity).toEqual([1, 2, 3]);
    }
    const who = [await person(), await person()];
    const allocated = (await change(who.map((personId, at) => ({ op: 'create', entity: 'assignments', tempId: `t${at}`, data: { projectId: p.id, personId, allocationPercent: 10 } })))).ids;
    expect(await placeOf('assignments', allocated, ['t0', 't1'])).toEqual([1, 2]);
  });

  it.each(['goals', 'tasks', 'assignments', 'dependencies'])('OWN-D175-AC-11 [api] %s: a place given later in the same change set is kept, also by undo and redo; one made beside it still goes last', async (entity) => {
    const p = await work();
    const who = [await person(), await person(), await person()];
    const data = (at: number): Op => ({ goals: { name: label('Goal'), color: '#336699' }, tasks: { projectId: p.id, name: label('Task') }, assignments: { projectId: p.id, personId: who[at], allocationPercent: 10 }, dependencies: { projectId: p.id, type: 'decision', title: label('Dependency') } })[entity] as Op;
    const create = (tempId: string, at: number): Op => ({ op: 'create', entity, tempId, data: data(at) });
    const first = (await change([create('x', 0)])).ids.x as string;
    const last = Number((await stored(entity, first))?.sortOrder);
    const { id, ids } = await change([create('a', 1), create('b', 2), { op: 'update', entity, id: '@a', data: { sortOrder: 0 } }]);
    const places = async (made: string[]): Promise<number[]> => Promise.all(made.map(async (one) => Number((await stored(entity, one))?.sortOrder)));
    expect(await places([String(ids.a), String(ids.b)])).toEqual([0, last + 1]);
    await undone(id);
    expect(await stored(entity, String(ids.a))).toBeNull();
    const again = await redone(id);
    const set = (await stored('changeSets', again)) as unknown as { entities: { entityType: string; entityId: string; action: string }[] };
    expect((await places(set.entities.filter((one) => one.entityType === entity && one.action === 'create').map((one) => one.entityId))).sort((a, b) => a - b)).toEqual([0, last + 1]);
  });
});

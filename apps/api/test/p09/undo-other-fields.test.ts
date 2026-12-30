// Owner 2026-12-30: an older change is undone (or redone) while newer changes of the same record stand, as long as they wrote other fields; and the add of a
// project or a person, once undone, can be redone. Synthetic data only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeProject } from '../support/projects.ts';
import type { Made } from '../support/projects.ts';
import { refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';
import { dropTestDbs } from '../support/testdb.ts';

let r: Ref;
beforeAll(async () => { r = await refApp({ label: 'p9other', env: { PP_RATE_LIMIT_ENABLED: 'false', PP_RATE_GLOBAL_PER_MIN: '6000' } }); });
afterAll(async () => { await r.close(); await dropTestDbs(); });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Answer = { status: number; body: any };
type Op = Record<string, unknown>;

const ok = (answer: Answer): Answer => { expect(answer.status, JSON.stringify(answer.body)).toBeLessThan(300); return answer; };
const undo = (id: string): Promise<Answer> => r.call('POST', `/changes/${id}/undo`, { body: {} });
const redo = (id: string): Promise<Answer> => r.call('POST', `/changes/${id}/redo`, { body: {} });
const undone = async (id: string): Promise<string> => ok(await undo(id)).body.changeSetId as string;
const redone = async (id: string): Promise<string> => ok(await redo(id)).body.changeSetId as string;
const stored = async (collection: string, id: string): Promise<Op | null> => (await r.db.collection(collection).findOne({ _id: id as never })) as Op | null;
const history = (): Promise<number> => r.db.collection('changeSets').countDocuments({});

async function apply(operations: Op[]): Promise<{ id: string; ids: Record<string, string> }> {
  const sent = await Promise.all(operations.map(async (op) => (op.op === 'create' ? op : { ...op, expectedVersion: Number((await stored(String(op.entity), String(op.id)))?.version) })));
  const answer = ok(await r.call('POST', '/changes', { body: { operations: sent } }));
  expect(answer.body.changeSetId).not.toBeNull();
  return { id: answer.body.changeSetId, ids: answer.body.data.idMap };
}
const edit = async (entity: string, id: string, data: Op): Promise<string> => (await apply([{ op: 'update', entity, id, data }])).id;
const add = async (entity: string, data: Op): Promise<string> => (await apply([{ op: 'create', entity, tempId: 'x', data }])).ids.x as string;
const refused = async (attempt: () => Promise<Answer>, code: 'undo_blocked' | 'redo_blocked', id: string): Promise<Answer> => {
  const before = await history();
  const answer = await attempt();
  expect([answer.status, answer.body.code], JSON.stringify(answer.body)).toEqual([409, code]);
  expect((answer.body.blockers as { entityId: string }[]).map((one) => one.entityId)).toEqual([id]);
  expect(await history()).toBe(before);
  return answer;
};
const work = (body: Op = {}): Promise<Made> => makeProject(r, { type: 'work', startDate: '2027-02-01', lifecycle: 'active', ...body });

describe('an older change under a newer one of the same record', () => {
  it('owner 2026-12-30 [api] is undone when the newer one wrote other fields: only its own fields go back, as one new version; in any order there and back', async () => {
    const p = await work();
    const id = await add('tasks', { projectId: p.id, name: 'One' });
    const a = await edit('tasks', id, { name: 'Two' });
    const b = await edit('tasks', id, { effortDays: 3 });
    const version = Number((await stored('tasks', id))?.version);
    const back = await undone(a);
    expect(await stored('tasks', id)).toMatchObject({ name: 'One', effortDays: 3, version: version + 1 });
    expect((await r.db.collection('auditLog').findOne({ changeSetId: back, entityId: id }))?.diff).toEqual([{ path: '/name', before: 'Two', after: 'One' }]);
    await undone(b);
    expect(await stored('tasks', id)).toMatchObject({ name: 'One', effortDays: null });
    await redone(a); // B is still undone
    expect(await stored('tasks', id)).toMatchObject({ name: 'Two', effortDays: null });
    await redone(b);
    expect(await stored('tasks', id)).toMatchObject({ name: 'Two', effortDays: 3 });
  });

  it('owner 2026-12-30 [api] is refused while the newer one wrote the same field too, also when the value is the same again, and also beside other fields', async () => {
    const p = await work();
    const id = await add('tasks', { projectId: p.id, name: 'One' });
    const a = await edit('tasks', id, { name: 'Two' });
    await edit('tasks', id, { name: 'Three', effortDays: 3 });
    await refused(() => undo(a), 'undo_blocked', id);
    await edit('tasks', id, { name: 'Two' });
    await refused(() => undo(a), 'undo_blocked', id);
    expect(await stored('tasks', id)).toMatchObject({ name: 'Two', effortDays: 3 });
  });

  it('owner 2026-12-30 [api] over several records: all of it goes back or nothing does', async () => {
    const p = await work();
    const [one, two] = [await add('tasks', { projectId: p.id, name: 'A' }), await add('milestones', { projectId: p.id, name: 'B' })];
    const both = await apply([{ op: 'update', entity: 'tasks', id: one, data: { name: 'A2' } }, { op: 'update', entity: 'milestones', id: two, data: { name: 'B2' } }]);
    await edit('tasks', one, { effortDays: 1 });
    const clash = await edit('milestones', two, { name: 'B3' });
    await refused(() => undo(both.id), 'undo_blocked', two);
    expect(await stored('tasks', one)).toMatchObject({ name: 'A2' });
    await undone(clash);
    await edit('milestones', two, { date: '2027-03-01' });
    await undone(both.id);
    expect([await stored('tasks', one), await stored('milestones', two)]).toMatchObject([{ name: 'A', effortDays: 1 }, { name: 'B', date: '2027-03-01' }]);
  });

  it('owner 2026-12-30 [api] an add is not undone while a newer change of the record stands, and nothing is undone on a record that is gone', async () => {
    const p = await work();
    const made = await apply([{ op: 'create', entity: 'tasks', tempId: 'x', data: { projectId: p.id, name: 'New' } }]);
    const id = made.ids.x as string;
    const named = await edit('tasks', id, { name: 'Named' });
    await refused(() => undo(made.id), 'undo_blocked', id);
    await apply([{ op: 'delete', entity: 'tasks', id }]);
    await refused(() => undo(named), 'undo_blocked', id);
    // a person in the trash is gone too
    const person = await add('people', { name: `Trash ${p.key}`, kind: 'team' });
    const renamed = await edit('people', person, { name: `Trash2 ${p.key}` });
    ok(await r.call('DELETE', `/people/${person}`, { ifMatch: Number((await stored('people', person))?.version) }));
    await refused(() => undo(renamed), 'undo_blocked', person);
  });

  it('owner 2026-12-30 [api] is refused when the older value breaks a rule beside the newer one: a done milestone would lose its date', async () => {
    const p = await work();
    const id = await add('milestones', { projectId: p.id, name: 'M' });
    const dated = await edit('milestones', id, { date: '2027-03-01' });
    const done = await edit('milestones', id, { status: 'done' });
    expect((await refused(() => undo(dated), 'undo_blocked', id)).body.detail).toContain('keeps its date');
    await undone(done);
    await undone(dated);
    expect(await stored('milestones', id)).toMatchObject({ date: null, status: 'upcoming' });
  });

  it('owner 2026-12-30 [api] a redo never writes over a newer change with a field that its operation only repeated', async () => {
    const p = await work();
    const id = await add('tasks', { projectId: p.id, name: 'One', effortDays: 2 });
    const a = await edit('tasks', id, { name: 'Two', effortDays: 2 }); // the days were sent, not changed
    await undone(a);
    const b = await edit('tasks', id, { effortDays: 5 });
    await refused(() => redo(a), 'redo_blocked', id);
    expect(await stored('tasks', id)).toMatchObject({ name: 'One', effortDays: 5 });
    await undone(b);
    await redone(a);
    expect(await stored('tasks', id)).toMatchObject({ name: 'Two', effortDays: 2 });
  });
});

describe('the redo of an add of a project or a person', () => {
  it('owner 2026-12-30 [api] takes the same record out of the trash, there and back as often as asked; one record, one id, one key', async () => {
    const key = 'added-again';
    const made = ok(await r.call('POST', '/projects', { body: { key, title: 'Added', type: 'work', lifecycle: 'active', startDate: '2027-02-01' } }));
    const id = made.body.data.id as string;
    const first = await stored('projects', id);
    let change = made.body.changeSetId as string;
    for (let round = 1; round <= 3; round += 1) {
      await undone(change);
      expect((await stored('projects', id))?.deletedAt).toBeInstanceOf(Date);
      const next = await redone(change);
      expect(await stored('projects', id)).toEqual({ ...first, version: 1 + 2 * round, updatedAt: expect.any(Date) });
      expect((await r.db.collection('auditLog').findOne({ changeSetId: next, entityId: id }))?.action).toBe('create');
      expect(await r.db.collection('projects').countDocuments({ key })).toBe(1);
      change = next;
    }
    await undone(change);
    expect((await r.call('GET', `/projects/${id}`)).status).toBe(404);
  });

  it('owner 2026-12-30 [api] changes made after the add are redone after it, on the same record', async () => {
    const name = 'Person added again';
    const made = ok(await r.call('POST', '/people', { body: { name, kind: 'team', capacity: [{ from: '2027-01-04', percent: 100 }] } }));
    const id = made.body.data.id as string;
    const renamed = await edit('people', id, { name: `${name} 2` });
    await undone(renamed);
    await undone(made.body.changeSetId);
    await redone(made.body.changeSetId);
    await redone(renamed);
    expect(await stored('people', id)).toMatchObject({ name: `${name} 2`, deletedAt: null });
  });

  it('owner 2026-12-30 [api] is refused when the project was restored by hand; a second live record with the key is impossible', async () => {
    const key = 'restored-by-hand';
    const made = ok(await r.call('POST', '/projects', { body: { key, title: 'By hand', type: 'work', lifecycle: 'active', startDate: '2027-02-01' } }));
    await undone(made.body.changeSetId);
    ok(await r.call('POST', `/projects/${made.body.data.id}/restore`, { body: {} }));
    const answer = await redo(made.body.changeSetId);
    expect([answer.status, answer.body.code]).toEqual([409, 'redo_blocked']);
    expect(await r.db.collection('projects').countDocuments({ key })).toBe(1);
  });
});

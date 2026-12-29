// OWN-D164 (9): nothing a project in the trash holds is deleted (DM-207), whatever the route: the dedicated deletes, `changes.apply`, a Split and a hand-over
// sent from a tab that is still open. The answer is the one an edit gets. Undo, redo and restore work as before. Synthetic data only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeProject } from '../support/projects.ts';
import { refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';
import { dropTestDbs } from '../support/testdb.ts';

let r: Ref;
beforeAll(async () => { r = await refApp({ label: 'p3trash' }); });
afterAll(async () => { await r.close(); await dropTestDbs(); });

type Op = Record<string, unknown>;
const KINDS = ['milestones', 'tasks', 'waits', 'assignments', 'dependencies', 'attachments'] as const;
type Kind = (typeof KINDS)[number];
type Ids = Record<Kind, string>;
const EDITS: Record<Kind, Op> = { milestones: { name: 'E' }, tasks: { name: 'E' }, waits: { name: 'E' }, assignments: { allocationPercent: 10 }, dependencies: { title: 'E' }, attachments: { title: 'E' } };
let people = 0;

async function filled(): Promise<{ id: string; key: string; ids: Ids; other: string }> {
  const p = await makeProject(r, { type: 'work', startDate: '2027-02-01', lifecycle: 'active' });
  const [one, other] = await Promise.all([1, 2].map(async () => (await r.call('POST', '/people', { body: { name: `Trash ${(people += 1)}`, kind: 'team' } })).body.data.id as string)) as [string, string];
  const bodies: Record<Kind, Op> = {
    milestones: { name: 'M' }, tasks: { name: 'T', effortDays: 2 }, waits: { name: 'W', startDate: '2027-02-15', days: 5 }, assignments: { personId: one, allocationPercent: 50 },
    dependencies: { type: 'decision', title: 'D', ownerId: one }, attachments: { title: 'A', url: 'https://example.com/a', kind: 'link' },
  };
  const ids = {} as Ids;
  for (const kind of KINDS) {
    const made = await r.call('POST', `/projects/${p.key}/${kind}`, { body: bodies[kind] });
    expect(made.status, `${kind} ${JSON.stringify(made.body)}`).toBe(201);
    ids[kind] = made.body.data.id;
  }
  return { id: p.id, key: p.key, ids, other };
}
const versionOf = async (entity: string, id: string): Promise<number> => Number(((await r.db.collection(entity).findOne({ _id: id as never })) as { version?: number } | null)?.version);
const send = async (operations: Op[], path = '/changes') => r.call('POST', path, { body: { operations: await Promise.all(operations.map(async (op) => (op.op === 'create' ? op : { ...op, expectedVersion: await versionOf(String(op.entity), String(op.id)) }))) } });
const toTrash = async (p: { id: string; key: string }): Promise<string> => {
  const gone = await r.call('DELETE', `/projects/${p.key}`, { ifMatch: await versionOf('projects', p.id) });
  expect(gone.status, JSON.stringify(gone.body)).toBe(200);
  return gone.body.changeSetId;
};
const all = async (): Promise<string> => JSON.stringify(await Promise.all(['projects', ...KINDS, 'changeSets', 'auditLog'].map((name) => r.db.collection(name).find({}).sort({ _id: 1 }).toArray())));
const GONE = { code: 'reference_unresolved', message: 'The project does not exist or is deleted.' };

describe('a project in the trash is read-only (DM-207, OWN-D164)', () => {
  it.each(KINDS)('OWN-D164-AC-10 [api] a delete of its %s is refused as an edit is, in a change set, in its dry run and by its own route; nothing is written', async (kind) => {
    const p = await filled();
    await toTrash(p);
    const before = await all();
    const edited = await send([{ op: 'update', entity: kind, id: p.ids[kind], data: EDITS[kind] }]);
    expect(edited.body, JSON.stringify(edited.body)).toMatchObject({ status: 422, code: 'validation', errors: [GONE] });
    const deleted = await send([{ op: 'delete', entity: kind, id: p.ids[kind] }]);
    const shape = (answer: typeof edited) => ({ status: answer.status, code: answer.body.code, errors: (answer.body.errors as Op[] | undefined)?.map(({ path, code, message, entity, entityId }) => ({ path, code, message, entity, entityId })) });
    expect(shape(deleted)).toEqual(shape(edited));
    expect((await send([{ op: 'delete', entity: kind, id: p.ids[kind] }], '/changes/preview')).body.data).toMatchObject({ valid: false, errors: [GONE] });
    const route = await r.call('DELETE', `/${kind}/${p.ids[kind]}`, { ifMatch: await versionOf(kind, p.ids[kind]) });
    expect(route.status, JSON.stringify(route.body)).toBeGreaterThanOrEqual(400);
    expect(route.status).toBeLessThan(500);
    expect(await all()).toBe(before);
  });

  it('OWN-D164-AC-11 [api] a Split sent after the project went to the trash makes no new project and takes nothing out of the old one', async () => {
    const p = await filled();
    await toTrash(p);
    const before = await all();
    const split = await send([
      { op: 'create', entity: 'projects', tempId: 'new', data: { title: 'Part two of the trash', key: `${p.key}-b`, type: 'work', lifecycle: 'active', startDate: '2027-03-01' } },
      { op: 'create', entity: 'milestones', tempId: 'm1', data: { projectId: '@new', name: 'M' } }, { op: 'create', entity: 'tasks', data: { projectId: '@new', name: 'T', effortDays: 2, milestoneId: '@m1' } },
      { op: 'delete', entity: 'tasks', id: p.ids.tasks }, { op: 'delete', entity: 'milestones', id: p.ids.milestones },
    ]);
    expect(split.body, JSON.stringify(split.body)).toMatchObject({ status: 422, code: 'validation', errors: [{ ...GONE, operationIndex: 3 }, { ...GONE, operationIndex: 4 }] });
    expect(await all()).toBe(before);
  });

  it('OWN-D164-AC-11 [api] nor does a hand-over that only takes the leaver off the project', async () => {
    const p = await filled();
    const second = await r.call('POST', `/projects/${p.key}/assignments`, { body: { personId: p.other, allocationPercent: 30 } });
    await toTrash(p);
    const before = await all();
    for (const operations of [
      [{ op: 'delete', entity: 'assignments', id: p.ids.assignments }],
      [{ op: 'delete', entity: 'assignments', id: p.ids.assignments }, { op: 'update', entity: 'assignments', id: second.body.data.id, data: { allocationPercent: 80 } }, { op: 'update', entity: 'dependencies', id: p.ids.dependencies, data: { ownerId: p.other } }],
    ]) expect((await send(operations)).body).toMatchObject({ status: 422, code: 'validation', errors: expect.arrayContaining([expect.objectContaining({ ...GONE, entityId: p.ids.assignments })]) });
    expect(await all()).toBe(before);
  });

  it('OWN-D164-AC-11 [api] the project itself is still deleted and restored, also by undo and redo, and its records can be deleted once it is back; one change set may delete both', async () => {
    const p = await filled();
    const call = async (id: string, kind: 'undo' | 'redo') => { const answer = await r.call('POST', `/changes/${id}/${kind}`, { body: {} }); expect(answer.status, JSON.stringify(answer.body)).toBe(201); };
    const gone = await toTrash(p);
    await call(gone, 'undo');
    await call(gone, 'redo');
    expect((await r.call('POST', `/projects/${p.id}/restore`, { body: {} })).status).toBe(200);
    const cut = await send(KINDS.map((kind) => ({ op: 'delete', entity: kind, id: p.ids[kind] })));
    expect(cut.status, JSON.stringify(cut.body)).toBe(201);
    await call(cut.body.changeSetId, 'undo');
    await call(cut.body.changeSetId, 'redo');
    for (const kind of KINDS) expect(await r.db.collection(kind).findOne({ _id: p.ids[kind] as never })).toBeNull();
  });
});

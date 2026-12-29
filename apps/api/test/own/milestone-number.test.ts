import { afterAll, describe, expect, it } from 'vitest';
import { runVerify } from '../../cli/verify.ts';
import { createResolver } from '../../src/services/reference/refs.ts';
import { makeProject } from '../support/projects.ts';
import { refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';
import { OWNER_PRINCIPAL } from '../support/test-app.ts';
import { dropTestDbs } from '../support/testdb.ts';

afterAll(dropTestDbs);

// OWN-D85 (2026-12-22, replaces OWN-D7): the number of a milestone is the stored one and the order of the project's milestones, 1 to N on every write path.
type Row = { id: string; name: string; number: number | null; version: number };
const add = (r: Ref, key: string, body: Record<string, unknown>) => r.call('POST', `/projects/${key}/milestones`, { body });
const made = async (r: Ref, key: string, body: Record<string, unknown>): Promise<Row & { changeSetId: string }> => {
  const response = await add(r, key, body);
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  return { ...response.body.data, changeSetId: response.body.changeSetId };
};
const get = async (r: Ref, id: string): Promise<Row> => (await r.call('GET', `/milestones/${id}`)).body.data;
/** The names in number order, after checking the invariant in the database itself: 1 to N, and the project's counter at N + 1. */
async function order(r: Ref, projectId: string): Promise<string[]> {
  const rows = (await r.db.collection('milestones').find({ projectId, kind: 'milestone' }).sort({ number: 1 }).toArray()) as unknown as Row[];
  expect(rows.map((row) => row.number), JSON.stringify(rows.map((row) => [row.name, row.number]))).toEqual(rows.map((_, index) => index + 1));
  expect(await r.db.collection('milestones').countDocuments({ projectId, kind: 'deadline', number: { $ne: null } })).toBe(0);
  expect(((await r.db.collection('projects').findOne({ _id: projectId as never })) as unknown as { nextMilestoneNumber: number }).nextMilestoneNumber).toBe(rows.length + 1);
  return rows.map((row) => row.name);
}
/** A project with the milestones A, B, C, D (numbers 1 to 4) and a deadline. */
async function four(r: Ref, body: (name: string) => Record<string, unknown> = () => ({})) {
  const p = await makeProject(r, { type: 'work', startDate: '2027-02-01', lifecycle: 'active' });
  const ids: Record<string, string> = {};
  for (const name of ['A', 'B', 'C', 'D']) ids[name] = (await made(r, p.key, { name, ...body(name) })).id;
  const deadline = await made(r, p.key, { kind: 'deadline', name: 'Limit', date: '2027-04-01', deadlineType: 'hard' });
  return { p, ids: ids as { A: string; B: string; C: string; D: string }, deadline };
}
const patch = async (r: Ref, id: string, body: Record<string, unknown>, version?: number) => r.call('PATCH', `/milestones/${id}`, { ifMatch: version ?? (await get(r, id)).version, body });
const undo = (r: Ref, id: string) => r.call('POST', `/changes/${id}/undo`, { body: {} });
const redo = (r: Ref, id: string) => r.call('POST', `/changes/${id}/redo`, { body: {} });
const firstError = (response: { body: { errors?: { code: string; message: string; path: string }[] } }) => response.body.errors?.[0];

describe('milestone order by the stored number (OWN-D85)', () => {
  it('OWN-D85 [api] a new milestone gets the next number whatever its date; a sent one inserts; a changed one moves and the ones between shift by one, in the same change set, listed as side effects; a delete closes the gap', async () => {
    const r = await refApp({ label: 'ownd85' });
    try {
      const { p, ids, deadline } = await four(r, (name) => ({ date: { A: '2027-06-01', B: null, C: '2027-03-01', D: '2027-03-01' }[name] }));
      expect(await order(r, p.id)).toEqual(['A', 'B', 'C', 'D']);
      expect(deadline.number).toBeNull();

      const version = { B: (await get(r, ids.B)).version, C: (await get(r, ids.C)).version, A: (await get(r, ids.A)).version };
      const moved = await patch(r, ids.D, { number: 2 });
      expect(moved.status, JSON.stringify(moved.body)).toBe(200);
      expect(moved.body.data.number).toBe(2);
      expect(await order(r, p.id)).toEqual(['A', 'D', 'B', 'C']); // inserted, not swapped
      expect(moved.body.meta.sideEffects.sort((a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : 1))).toEqual([
        { entity: 'milestones', id: ids.B, field: 'number', before: 2, after: 3 }, { entity: 'milestones', id: ids.C, field: 'number', before: 3, after: 4 },
      ].sort((a, b) => (a.id < b.id ? -1 : 1)));
      expect([(await get(r, ids.A)).version, (await get(r, ids.B)).version, (await get(r, ids.C)).version]).toEqual([version.A, version.B + 1, version.C + 1]);
      const audit = await r.db.collection('auditLog').find({ changeSetId: moved.body.changeSetId }).toArray();
      expect(audit.map((record) => [record.entityId, record.cascade]).sort()).toEqual([[ids.B, true], [ids.C, true], [ids.D, false]].sort());

      expect((await patch(r, ids.A, { number: 3 })).status).toBe(200); // toward the end: the ones between move up
      expect(await order(r, p.id)).toEqual(['D', 'B', 'A', 'C']);
      const same = await patch(r, ids.A, { number: 3 });
      expect([same.status, same.body.changeSetId]).toEqual([200, null]); // nothing to write
      expect((await patch(r, ids.A, { date: '2027-01-15' })).status).toBe(200); // a date moves no number
      expect(await order(r, p.id)).toEqual(['D', 'B', 'A', 'C']);

      const inserted = await made(r, p.key, { name: 'New', number: 2 });
      expect(inserted.number).toBe(2);
      expect(await order(r, p.id)).toEqual(['D', 'New', 'B', 'A', 'C']);
      expect((await made(r, p.key, { name: 'Last', number: 6 })).number).toBe(6); // N + 1 is the end
      const del = await r.call('DELETE', `/milestones/${inserted.id}`, { ifMatch: inserted.version });
      expect(del.status, JSON.stringify(del.body)).toBe(200);
      expect(del.body.meta.sideEffects.map((effect: { before: number; after: number }) => [effect.before, effect.after]).sort()).toEqual([[3, 2], [4, 3], [5, 4], [6, 5]]);
      expect(await order(r, p.id)).toEqual(['D', 'B', 'A', 'C', 'Last']);
      expect((await made(r, p.key, { name: 'After' })).number).toBe(6);
    } finally {
      await r.close();
    }
  });

  it('OWN-D85 [api] a number that is not a whole number from 1 to N is 422 in plain words and writes nothing; a deadline takes none', async () => {
    const r = await refApp({ label: 'ownd85v' });
    try {
      const { p, ids, deadline } = await four(r);
      const before = await r.db.collection('changeSets').countDocuments({});
      for (const [number, code] of [[0, 'too_small'], [-1, 'too_small'], [5, 'too_big'], [1.5, 'invalid_type'], [null, 'milestone.number_required']] as const) {
        const refused = await patch(r, ids.A, { number });
        expect(refused.status, String(number)).toBe(422);
        expect(firstError(refused), String(number)).toMatchObject({ code, message: 'Enter a whole number from 1 to 4.', path: '/operations/0/data/number' });
      }
      const text = await patch(r, ids.A, { number: '2' });
      expect([text.status, firstError(text)?.message]).toEqual([422, 'Enter a whole number.']);
      const past = await add(r, p.key, { name: 'Past', number: 6 });
      expect([past.status, firstError(past)?.message]).toEqual([422, 'Enter a whole number from 1 to 5.']); // the new one counts
      const numbered = await add(r, p.key, { kind: 'deadline', name: 'Numbered', date: '2027-05-01', deadlineType: 'soft', number: 1 });
      expect([numbered.status, firstError(numbered)?.code]).toEqual([422, 'milestone.key_date_number_forbidden']);
      expect(firstError(await patch(r, deadline.id, { number: 1 }))?.code).toBe('milestone.key_date_number_forbidden');
      expect((await patch(r, deadline.id, { number: null, name: 'Limit 2' })).status).toBe(200);
      const twice = await r.call('POST', '/changes', { body: { operations: await Promise.all([ids.A, ids.B].map(async (id) => ({ op: 'update', entity: 'milestones', id, expectedVersion: (await get(r, id)).version, data: { number: 3 } }))) } });
      expect([twice.status, firstError(twice)?.code]).toEqual([422, 'milestone.number_duplicate']);
      expect(await order(r, p.id)).toEqual(['A', 'B', 'C', 'D']);
      expect(await r.db.collection('changeSets').countDocuments({})).toBe(before + 1); // the deadline's new name only
    } finally {
      await r.close();
    }
  });

  it('OWN-D85 [api] one change set may give several numbers, add and delete: each number sent is the one after the change set, whatever the order of the operations', async () => {
    const r = await refApp({ label: 'ownd85m' });
    try {
      const { p, ids } = await four(r);
      const versionOf = async (id: string) => (await get(r, id)).version;
      const all = await r.call('POST', '/changes', { body: { operations: [
        { op: 'update', entity: 'milestones', id: ids.B, expectedVersion: await versionOf(ids.B), data: { number: 3 } },
        { op: 'update', entity: 'milestones', id: ids.A, expectedVersion: await versionOf(ids.A), data: { number: 4 } },
        { op: 'update', entity: 'milestones', id: ids.D, expectedVersion: await versionOf(ids.D), data: { number: 1 } },
      ] } });
      expect(all.status, JSON.stringify(all.body)).toBe(201);
      expect(await order(r, p.id)).toEqual(['D', 'C', 'B', 'A']);
      const mixed = await r.call('POST', '/changes', { body: { operations: [
        { op: 'create', entity: 'milestones', data: { projectId: p.id, name: 'X' } },
        { op: 'create', entity: 'milestones', data: { projectId: p.id, name: 'Y', number: 1 } },
        { op: 'delete', entity: 'milestones', id: ids.C, expectedVersion: await versionOf(ids.C) },
        { op: 'update', entity: 'milestones', id: ids.B, expectedVersion: await versionOf(ids.B), data: { name: 'B2' } },
      ] } });
      expect(mixed.status, JSON.stringify(mixed.body)).toBe(201);
      expect(await order(r, p.id)).toEqual(['Y', 'D', 'B2', 'A', 'X']);
      expect((await undo(r, mixed.body.data.changeSetId ?? mixed.body.changeSetId)).status).toBe(201);
      expect(await order(r, p.id)).toEqual(['D', 'C', 'B', 'A']);
      // a project created with its milestones in one change set
      const whole = await r.call('POST', '/changes', { body: { operations: [
        { op: 'create', entity: 'projects', tempId: 'p', data: { key: 'ownd85-new', title: 'New one', type: 'work' } },
        { op: 'create', entity: 'milestones', data: { projectId: '@p', name: 'One' } },
        { op: 'create', entity: 'milestones', data: { projectId: '@p', name: 'Zero', number: 1 } },
      ] } });
      expect(whole.status, JSON.stringify(whole.body)).toBe(201);
      expect(await order(r, (await r.call('GET', '/projects/ownd85-new')).body.data.id)).toEqual(['Zero', 'One']);
    } finally {
      await r.close();
    }
  });

  it('OWN-D85 [api] undo and redo of an insert, a delete, a move and an add keep 1 to N, also when the list changed since; a shifted milestone\'s own later edit is kept', async () => {
    const r = await refApp({ label: 'ownd85u' });
    try {
      const { p, ids } = await four(r);
      const step = async (changeSetId: string, after: string[], before: string[]) => {
        expect(await order(r, p.id)).toEqual(after);
        const back = await undo(r, changeSetId);
        expect(back.status, JSON.stringify(back.body)).toBe(201);
        expect(await order(r, p.id)).toEqual(before);
        const again = await redo(r, changeSetId);
        expect(again.status, JSON.stringify(again.body)).toBe(201);
        expect(await order(r, p.id)).toEqual(after);
      };
      await step((await patch(r, ids.D, { number: 2 })).body.changeSetId, ['A', 'D', 'B', 'C'], ['A', 'B', 'C', 'D']);
      await step((await made(r, p.key, { name: 'In', number: 1 })).changeSetId, ['In', 'A', 'D', 'B', 'C'], ['A', 'D', 'B', 'C']);
      const gone = await r.call('DELETE', `/milestones/${ids.A}`, { ifMatch: (await get(r, ids.A)).version });
      await step(gone.body.changeSetId, ['In', 'D', 'B', 'C'], ['In', 'A', 'D', 'B', 'C']);

      // add X, add Y, undo X: Y closes the gap
      const x = await made(r, p.key, { name: 'X' });
      const y = await made(r, p.key, { name: 'Y' });
      expect((await undo(r, x.changeSetId)).status).toBe(201);
      expect(await order(r, p.id)).toEqual(['In', 'D', 'B', 'C', 'Y']);
      expect((await get(r, y.id)).number).toBe(5);

      // delete D (2), add Z, rename C (which the delete had shifted), undo the delete: D is 2 again, Z and the new name stay
      const cut = await r.call('DELETE', `/milestones/${ids.D}`, { ifMatch: (await get(r, ids.D)).version });
      await made(r, p.key, { name: 'Z' });
      expect((await patch(r, ids.C, { name: 'C2' })).status).toBe(200);
      const restored = await undo(r, cut.body.changeSetId);
      expect(restored.status, JSON.stringify(restored.body)).toBe(201);
      expect(await order(r, p.id)).toEqual(['In', 'D', 'B', 'C2', 'Y', 'Z']);

      // a moved milestone that was moved again since: refused as any other later change
      const first = await patch(r, ids.B, { number: 1 });
      expect((await patch(r, ids.B, { number: 4 })).status).toBe(200);
      const blocked = await undo(r, first.body.changeSetId);
      expect([blocked.status, blocked.body.code]).toEqual([409, 'undo_blocked']);

      // deleting and restoring the project leaves the numbers alone
      const names = await order(r, p.id);
      const project = (await r.call('GET', `/projects/${p.key}`)).body.data;
      expect((await r.call('DELETE', `/projects/${p.key}`, { ifMatch: project.version })).status).toBe(200);
      expect((await r.call('POST', `/projects/${p.id}/restore`, { body: {} })).status).toBeLessThan(300);
      expect(await order(r, p.id)).toEqual(names);
    } finally {
      await r.close();
    }
  });

  it('OWN-D85 [api] the undo of a delete written before the numbers were reset (its old number is past the end, or is held by another) puts the milestone in without a gap or a repeat', async () => {
    const r = await refApp({ label: 'ownd85o' });
    try {
      for (const [old, expected] of [[9, ['A', 'C', 'D', 'B']], [1, ['B', 'A', 'C', 'D']]] as const) {
        const { p, ids } = await four(r);
        const cut = await r.call('DELETE', `/milestones/${ids.B}`, { ifMatch: (await get(r, ids.B)).version });
        // as history written before: the whole-document image carries the old number, and the delete shifted nobody and wrote no project
        await r.db.collection('auditLog').updateOne({ changeSetId: cut.body.changeSetId, entityId: ids.B }, { $set: { 'diff.0.before.number': old } });
        await r.db.collection('auditLog').deleteMany({ changeSetId: cut.body.changeSetId, cascade: true });
        await r.db.collection('changeSets').updateOne({ _id: cut.body.changeSetId as never }, { $pull: { entities: { entityId: { $ne: ids.B } } } } as never);
        const back = await undo(r, cut.body.changeSetId);
        expect(back.status, JSON.stringify(back.body)).toBe(201);
        expect(await order(r, p.id)).toEqual(expected);
      }
    } finally {
      await r.close();
    }
  });

  it('OWN-D85 [api] at the same moment: parallel adds, moves and deletes end at 1 to N; an edit of a milestone that has just been shifted is an ordinary version conflict', async () => {
    const r = await refApp({ label: 'ownd85c' });
    try {
      const { p, ids } = await four(r);
      const seen = { B: (await get(r, ids.B)).version, C: (await get(r, ids.C)).version };
      expect((await patch(r, ids.D, { number: 2 })).status).toBe(200); // shifts B and C
      const stale = await patch(r, ids.B, { name: 'B2' }, seen.B);
      expect([stale.status, stale.body.code, stale.body.changedPaths]).toEqual([409, 'version_conflict', ['/number']]);
      expect(await order(r, p.id)).toEqual(['A', 'D', 'B', 'C']);

      const versions = Object.fromEntries(await Promise.all(Object.values(ids).map(async (id) => [id, (await get(r, id)).version] as const)));
      const results = await Promise.all([
        patch(r, ids.C, { number: 1 }, versions[ids.C]), patch(r, ids.A, { number: 4 }, versions[ids.A]), patch(r, ids.B, { name: 'B3' }, versions[ids.B]),
        r.call('DELETE', `/milestones/${ids.D}`, { ifMatch: versions[ids.D] as number }), add(r, p.key, { name: 'P1' }), add(r, p.key, { name: 'P2', number: 1 }), add(r, p.key, { name: 'P3' }),
      ]);
      for (const [index, result] of results.entries()) {
        // the move to 4 when the delete landed first and no add yet: there are three milestones, so the number is out of range and refused as such (OWN-D134)
        if (index === 1 && result.status === 422) expect(result.body.errors, JSON.stringify(result.body)).toEqual([expect.objectContaining({ path: '/operations/0/data/number', code: 'too_big', params: { minimum: 1, maximum: 3 } })]);
        else expect([200, 201, 409], JSON.stringify(result.body)).toContain(result.status);
      }
      expect(results.filter((result) => result.status === 409).every((result) => result.body.code === 'version_conflict')).toBe(true);
      expect(results.slice(4).map((result) => result.status)).toEqual([201, 201, 201]); // an add is never refused
      await order(r, p.id);
    } finally {
      await r.close();
    }
  });

  it('OWN-D85 [api] the dry run says the renumbering, the planned dates that move and that no End date moves, and its hash guards the shifted ones', async () => {
    const r = await refApp({ label: 'ownd85p' });
    try {
      const { p, ids } = await four(r);
      const person = (await r.call('POST', '/people', { body: { name: 'Num owner', kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }] } })).body.data.id;
      expect((await r.call('POST', `/projects/${p.key}/assignments`, { body: { personId: person, allocationPercent: 100 } })).status).toBe(201);
      for (const [name, days] of [['A', 3], ['B', 5], ['C', 2], ['D', 1]] as const) expect((await r.call('POST', `/projects/${p.key}/tasks`, { body: { name: `T${name}`, milestoneId: ids[name], effortDays: days } })).status).toBe(201);
      const operations = [{ op: 'update', entity: 'milestones', id: ids.D, expectedVersion: (await get(r, ids.D)).version, data: { number: 2 } }];
      const preview = await r.call('POST', '/changes/preview', { body: { operations } });
      expect(preview.status, JSON.stringify(preview.body)).toBe(200);
      const data = preview.body.data;
      expect(data.valid).toBe(true);
      expect(data.records[0].changes).toEqual([{ path: '/number', before: 4, after: 2 }]);
      expect(data.sideEffects.map((effect: { id: string; before: number; after: number }) => [effect.id, effect.before, effect.after]).sort()).toEqual([[ids.B, 2, 3], [ids.C, 3, 4]].sort());
      expect(data.impact.finishChanges).toEqual([]);
      // from Mon Feb 1: A 3 days; before B 8 = Feb 10, C 10 = Feb 12, D 11 = Feb 16 (Feb 15 is a holiday, OWN-D99); after D 4 = Feb 4, B 9 = Feb 11, C 11 = Feb 16
      expect(Object.fromEntries(data.impact.milestoneChanges.map((change: { name: string; plannedDateBefore: string; plannedDateAfter: string }) => [change.name, [change.plannedDateBefore, change.plannedDateAfter]])))
        .toEqual({ B: ['2027-02-10', '2027-02-11'], C: ['2027-02-12', '2027-02-16'], D: ['2027-02-16', '2027-02-04'] });
      expect(await order(r, p.id)).toEqual(['A', 'B', 'C', 'D']); // nothing written
      expect((await patch(r, ids.B, { name: 'B2' })).status).toBe(200);
      const stale = await r.call('POST', '/changes', { body: { operations, previewHash: data.previewHash } });
      expect([stale.status, stale.body.code]).toEqual([409, 'preview_changed']);
      const invalid = await r.call('POST', '/changes/preview', { body: { operations: [{ ...operations[0], data: { number: 9 } }] } });
      expect([invalid.body.data.valid, invalid.body.data.errors[0].message]).toEqual([false, 'Enter a whole number from 1 to 4.']);

      // pinned milestones: B is dated at its planned day, then moved to the end: its date is now before its tasks end, and its planned date is the one of its new place
      expect((await patch(r, ids.B, { date: '2027-02-10' })).status).toBe(200);
      expect((await patch(r, ids.B, { number: 4 })).status).toBe(200);
      const notes = (await r.call('GET', '/plan/schedule-notes')).body.data.notes as { code: string; milestoneId: string | null; text: string }[];
      expect(notes.find((note) => note.code === 'milestone.before_task_end' && note.milestoneId === ids.B)?.text).toContain('milestone 4 (B2)');
      const plan = (await r.call('GET', `/plan/projects/${p.key}`)).body.data.milestones as { id: string; plannedDate: string }[];
      expect(plan.find((m) => m.id === ids.B)?.plannedDate).toBe('2027-02-16'); // 11 days: after A, C and D
      const cleared = await r.call('POST', '/changes/preview', { body: { operations: [{ op: 'update', entity: 'milestones', id: ids.B, expectedVersion: (await get(r, ids.B)).version, data: { date: null } }] } });
      expect(cleared.body.data.impact.milestoneChanges.find((change: { name: string }) => change.name === 'B2')).toMatchObject({ dateAfter: null, plannedDateBefore: '2027-02-16', plannedDateAfter: '2027-02-16' }); // it keeps its place
    } finally {
      await r.close();
    }
  });

  it('OWN-D85 [api] every read says the stored number, in and out of date order: lists, filters, plan models, references', async () => {
    const r = await refApp({ label: 'ownd85r' });
    try {
      const p = await makeProject(r, { type: 'work', startDate: '2027-01-04', lifecycle: 'active' });
      const late = await made(r, p.key, { name: 'Later gate', date: '2027-06-01' });
      const early = await made(r, p.key, { name: 'Earlier gate', date: '2027-03-01' });
      const deadline = await made(r, p.key, { kind: 'deadline', name: 'Vendor date', date: '2027-04-01', deadlineType: 'hard' });
      const expected = { [late.id]: 1, [early.id]: 2, [deadline.id]: null };
      const numbers = (rows: { id: string; number: number | null }[]) => Object.fromEntries(rows.map((row) => [row.id, row.number]));

      const list = (await r.call('GET', `/projects/${p.key}/milestones`)).body.data as Row[];
      expect(numbers(list)).toEqual(expected);
      expect(list.map((m) => m.number)).toEqual([2, null, 1]); // the default order is still by date
      expect((await r.call('GET', `/projects/${p.key}/milestones`, { query: { sort: 'number', kind: 'milestone' } })).body.data.map((m: Row) => m.id)).toEqual([late.id, early.id]);
      expect((await r.call('GET', '/milestones', { query: { projectId: p.id, number: '1' } })).body.data.map((m: Row) => m.id)).toEqual([late.id]);
      expect(numbers((await r.call('GET', `/projects/${p.key}`, { query: { expand: 'milestones' } })).body.data.milestones)).toEqual(expected);
      expect((await r.call('POST', `/projects/${p.key}/tasks`, { body: { name: 'On the later gate', milestoneId: late.id } })).status).toBe(201);
      expect((await r.call('GET', '/tasks', { query: { projectId: p.id, milestoneNumber: '1' } })).body.data.map((t: { name: string }) => t.name)).toEqual(['On the later gate']);
      expect((await r.call('GET', '/tasks', { query: { milestoneNumber: '1' } })).status).toBe(422); // still needs projectId

      expect(numbers((await r.call('GET', `/plan/projects/${p.key}`)).body.data.milestones)).toEqual(expected);
      expect(((await r.call('GET', `/plan/sizing/${p.key}`)).body.data.milestones as { milestoneId: string }[]).map((m) => m.milestoneId)).toEqual([late.id, early.id]); // number order
      const next = ((await r.call('GET', '/plan/projects')).body.data as { key: string; nextMilestone: { number: number; name: string } | null }[]).find((entry) => entry.key === p.key)?.nextMilestone;
      expect(next).toMatchObject({ number: 2, name: 'Earlier gate' }); // the next by date, with its own number
      const events = JSON.stringify((await r.call('GET', '/plan/events')).body.data);
      expect(events).toContain('milestone 2: Earlier gate');
      expect(events).toContain('milestone 1: Later gate');

      const resolver = createResolver(r.db, OWNER_PRINCIPAL.access);
      expect([await resolver.milestone(`${p.key}#1`), await resolver.milestone(`${p.key}#2`), await resolver.milestone(`${p.key}#8`)]).toEqual([late.id, early.id, `${p.key}#8`]);
      const labels = ((await r.db.collection('changeFeed').find({ 'entities.entityId': early.id }).toArray()) as unknown as { entities: { entityId: string; label?: string }[] }[]).flatMap((set) => set.entities.filter((entity) => entity.entityId === early.id).map((entity) => entity.label));
      expect(labels).toEqual(['Earlier gate']); // the history names no number
    } finally {
      await r.close();
    }
  });

  it('OWN-D85 [api] pp verify checks that the milestones of every project are numbered 1 to N', async () => {
    const r = await refApp({ label: 'ownd85x' });
    try {
      const { p, ids } = await four(r);
      const line = async () => {
        const out: string[] = [];
        await runVerify([], {}, { open: async () => ({ db: r.db, close: async () => undefined }), services: () => r.services, out: (text) => out.push(text), err: (text) => out.push(text) });
        return out.find((text) => text.includes('milestone numbers'));
      };
      expect(await line()).toMatch(/^PASS/);
      await r.db.collection('milestones').updateOne({ _id: ids.D as never }, { $set: { number: 6 } });
      expect(await line()).toMatch(new RegExp(`^FAIL.*1 project.*${p.id}`));
      expect((await made(r, p.key, { name: 'E' })).number).toBe(5); // the next write to the list puts it right
      expect(await order(r, p.id)).toEqual(['A', 'B', 'C', 'D', 'E']);
      expect(await line()).toMatch(/^PASS/);
    } finally {
      await r.close();
    }
  });
});

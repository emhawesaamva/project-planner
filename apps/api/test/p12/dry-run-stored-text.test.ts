// OWN-D176: a dry run and the real call judge the same words, the caller's. What the preview takes from the plan to stand beside them (the other references of
// a task, the other rows of an availability history) may be from before the text rule (SEC-303): it is not judged and not changed. Synthetic data only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { startHarness } from './harness.ts';
import type { Harness } from './harness.ts';

let h: Harness;
beforeAll(async () => { h = await startHarness('p12text'); });
afterAll(async () => { await h.close(); await dropTestDbs(); });

type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- tool results are asserted structurally
const reason = 'dry run and write agree (synthetic)';
const OLD = 'old\u0085 no\u202ete\u202c';

describe('OWN-D176: dry run and write agree on a record with an old text', () => {
  it('OWN-D176-AC-05 [mcp] update_task_status, update_milestone_status, set_external_ref and set_capacity on a record with an old note: the dry run is valid, the write is accepted and leaves the note as it was; a refused character in the caller\'s own words is refused by both, at the same place', async () => {
    const client = await h.connect();
    const call = async (name: string, args: Body): Promise<{ err: boolean; body: Body }> => {
      const result = await client.callTool({ name, arguments: name === 'set_external_ref' ? args : { reason, ...args } });
      return { err: result.isError === true, body: result.structuredContent as Body };
    };
    const put = async (collection: string, id: unknown, data: Body): Promise<void> => void (await h.db.collection(collection).updateOne({ _id: id as never }, { $set: data }));
    const stored = async (collection: string, id: unknown): Promise<Body> => (await h.db.collection(collection).findOne({ _id: id as never })) as Body;
    const live = { deletedAt: null, archived: { $ne: true }, lifecycle: 'active' };
    const projects = (await h.db.collection('projects').find(live).toArray()).map((row) => row._id);
    const task = (await h.db.collection('tasks').findOne({ projectId: { $in: projects }, status: 'not-started' })) as Body;
    const milestone = (await h.db.collection('milestones').findOne({ projectId: { $in: projects }, kind: 'milestone', status: 'upcoming' })) as Body;
    const person = (await h.db.collection('people').findOne({ kind: 'team', deletedAt: null })) as Body;
    const old = { system: 'jira', key: 'OLD-1', url: null, note: OLD };
    for (const [collection, one] of [['tasks', task], ['milestones', milestone]] as const) await put(collection, one._id, { externalRefs: [old], externalRefKeys: ['jira:old-1'] });
    await put('people', person._id, { capacity: [{ from: null, percent: 90, note: OLD }] });

    const add = (key: string, note: string): Body[] => [{ system: 'jira', key, note }]; // no url: the write stores null, and so must the preview
    const cases: [string, string, Body, (word: string) => Body][] = [
      ['update_task_status', 'tasks', task, (word) => ({ taskId: task._id, status: 'in-progress', upsertExternalRefs: add('NEW-1', word) })],
      ['set_external_ref', 'tasks', task, (word) => ({ entityType: 'tasks', id: task._id, action: 'set', system: 'jira', key: 'NEW-2', note: word })],
      ['update_milestone_status', 'milestones', milestone, (word) => ({ milestoneId: milestone._id, status: 'done', upsertExternalRefs: add('NEW-3', word) })],
      ['set_external_ref', 'milestones', milestone, (word) => ({ entityType: 'milestones', id: milestone._id, action: 'set', system: 'jira', key: 'NEW-4', note: word })],
      ['set_capacity', 'people', person, (word) => ({ personId: person._id, from: '2027-02-01', percent: 60, note: word })],
    ];
    for (const [tool, collection, one, args] of cases) {
      const version = async (): Promise<number> => Number((await stored(collection, one._id)).version);
      const bad = { ...args('a\u0085b'), expectedVersion: await version() };
      const [dryBad, realBad] = [await call(tool, { ...bad, dryRun: true }), await call(tool, bad)];
      expect([dryBad.err, dryBad.body.code, dryBad.body.errors], `${tool}: refused by both`).toEqual([true, 'validation', realBad.body.errors]);
      expect((realBad.body.errors as Body[]).map((error) => [error.code, String(error.path).endsWith('note')]), `${tool}: for the note`).toEqual([['invalid_format', true]]);
      expect(realBad.err).toBe(true);
      const good = { ...args('New \u202enote'), expectedVersion: await version() };
      const dry = await call(tool, { ...good, dryRun: true });
      expect([dry.err, dry.body.data?.valid], `${tool} dry run ${JSON.stringify(dry.body).slice(0, 500)}`).toEqual([false, true]);
      expect(await version(), 'a dry run writes nothing').toBe(good.expectedVersion);
      const real = await call(tool, good);
      expect(real.err, `${tool} ${JSON.stringify(real.body).slice(0, 500)}`).toBe(false);
      const after = await stored(collection, one._id);
      const notes = ((collection === 'people' ? after.capacity : after.externalRefs) as Body[]).map((entry) => String(entry.note));
      expect(notes[0], `${tool}: the old note`).toBe(OLD);
      expect(notes.at(-1), `${tool}: the new note, without its override`).toBe('New note');
    }
  });
});

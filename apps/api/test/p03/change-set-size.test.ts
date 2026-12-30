// Owner 2026-12-30: a change set of 500 projects must fit in the time of a request on a busy server. What took the time was the number of calls to the
// database, one after the other: some 2,000 of them. The number of calls of the steps below no longer grows with the number of projects, which a busy test machine cannot blur.
import { MongoClient } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, dropTestDbs, TEST_MONGO_URI } from '../support/testdb.ts';
import { refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';

const client = new MongoClient(TEST_MONGO_URI, { monitorCommands: true });
let calls = 0;
// the further parts of one long answer (`getMore`, at most one for each hundred records or so) are not counted
client.on('commandStarted', (event) => { if (event.commandName !== 'getMore') calls += 1; });
let r: Ref;

beforeAll(async () => {
  await client.connect();
  r = await refApp({ db: client.db((await createTestDb('p3size')).databaseName) });
});
afterAll(async () => {
  await r.close();
  await client.close();
  await dropTestDbs();
});

const send = async (url: string, body: object): Promise<{ calls: number; data: { changeSetId: string; previewHash: string; entities: { entityId: string }[] } }> => {
  calls = 0;
  const answer = await r.call('POST', url, { body: { reason: 'A large change set.', ...body } });
  expect([200, 201], JSON.stringify(answer.body).slice(0, 400)).toContain(answer.status);
  if (url.endsWith('/preview')) expect(answer.body.data.valid, JSON.stringify(answer.body.data.errors).slice(0, 400)).toBe(true);
  return { calls, data: answer.body.data };
};

/** The calls of each step in the life of one change set over `count` projects. */
async function steps(count: number): Promise<Record<string, number>> {
  const operations = Array.from({ length: count }, (_, index) => ({ op: 'create', entity: 'projects', data: { key: `size-${count}-${index}`, title: `Size ${count} ${index}`, lifecycle: 'active', startDate: '2026-12-07', sizeDays: 3 } }));
  const add = await send('/changes', { operations });
  const ids = add.data.entities.map((entity) => entity.entityId);
  const milestones = await send('/changes', { operations: ids.map((projectId) => ({ op: 'create', entity: 'milestones', data: { projectId, name: 'Ready', date: '2027-02-01' } })) });
  // a new start carries the milestone: a write of every project and of every milestone
  const versions = new Map((await r.db.collection('projects').find({ _id: { $in: ids as never[] } }).toArray()).map((row) => [String(row._id), row.version as number]));
  const move = { operations: ids.map((id, index) => ({ op: 'update', entity: 'projects', id, expectedVersion: versions.get(id), data: { startDate: '2026-12-14', title: `Moved ${count} ${index}` } })) };
  const preview = await send('/changes/preview', move);
  const apply = await send('/changes', { ...move, previewHash: preview.data.previewHash });
  expect(apply.data.entities).toHaveLength(2 * count);
  const undo = await send(`/changes/${apply.data.changeSetId}/undo`, {});
  const redo = await send(`/changes/${apply.data.changeSetId}/redo`, {});
  expect(await r.db.collection('auditLog').countDocuments({ changeSetId: redo.data.changeSetId })).toBe(2 * count); // the history still has a record of each
  const tasks = await send('/changes', { operations: ids.map((projectId) => ({ op: 'create', entity: 'tasks', data: { projectId, name: 'Do it', effortDays: 2 } })) });
  expect(tasks.data.entities).toHaveLength(2 * count); // the size of each project gives way to the days of its task
  return { add: add.calls, milestones: milestones.calls, tasks: tasks.calls, preview: preview.calls, apply: apply.calls, undo: undo.calls, redo: redo.calls };
}

describe('a large change set', () => {
  it('owner 2026-12-30 [api] adding, moving, undoing and redoing 400 projects makes about as many calls to the database as 20 projects', async () => {
    const few = await steps(20);
    const many = await steps(400);
    for (const [step, count] of Object.entries(many)) expect(count, `${step}: ${count} calls, ${few[step]} for 20 projects`).toBeLessThanOrEqual((few[step] as number) + 5);
  }, 120_000);

  it('owner 2026-12-30 [api] two change sets at the same moment: one is saved whole, the other is refused and saves nothing', async () => {
    const made = await send('/changes', { operations: ['race-a', 'race-b', 'race-c'].map((key) => ({ op: 'create', entity: 'projects', data: { key, title: key, lifecycle: 'active' } })) });
    const ids = made.data.entities.map((entity) => entity.entityId);
    const race = (bodies: object[][]) => Promise.all(bodies.map((operations) => r.call('POST', '/changes', { body: { reason: 'At the same time.', operations } })));
    const edit = (rank: number) => ids.map((id) => ({ op: 'update', entity: 'projects', id, expectedVersion: 1, data: { rank } }));
    const edits = await race([edit(1), edit(2)]);
    expect(edits.map((answer) => answer.status).sort()).toEqual([201, 409]);
    expect(edits.find((answer) => answer.status === 409)?.body.code).toBe('version_conflict');
    const rows = await r.db.collection('projects').find({ _id: { $in: ids as never[] } }).toArray();
    expect(new Set(rows.map((row) => `${String(row.rank)} ${String(row.version)}`)).size).toBe(1);

    // the same key: the unique index is behind the rule
    const adds = await race(['one', 'two'].map((name) => [`race-${name}`, 'race-same'].map((key) => ({ op: 'create', entity: 'projects', data: { key, title: `${name} ${key}`, lifecycle: 'active' } }))));
    expect(adds.map((answer) => answer.status).sort(), JSON.stringify(adds.map((answer) => answer.body)).slice(0, 600)).toEqual([201, 409]);
    expect(adds.find((answer) => answer.status === 409)?.body).toMatchObject({ code: 'duplicate', errors: [{ operationIndex: 1 }] });
    expect(await r.db.collection('projects').countDocuments({ key: /^race-(one|two|same)$/ })).toBe(2);
  }, 60_000);

  it('owner 2026-12-30 [api] a unique index that fires in the middle of a set names the operation it was, and nothing of the set is saved', async () => {
    // a unique index that no rule knows of, so that only the write itself can meet it
    await r.db.collection('projects').createIndex({ summary: 1 }, { name: 'test_summary', unique: true, partialFilterExpression: { summary: { $type: 'string' } } });
    try {
      const made = await send('/changes', { operations: ['index-a', 'index-b'].map((key) => ({ op: 'create', entity: 'projects', data: { key, title: key } })) });
      const [a, b] = made.data.entities.map((entity) => entity.entityId);
      const edit = (id: string | undefined, data: object) => ({ op: 'update', entity: 'projects', id, expectedVersion: 1, data });
      const add = (key: string, summary: string) => ({ op: 'create', entity: 'projects', data: { key, title: key, summary } });
      const cases: readonly [object[], number][] = [
        [[edit(a, { summary: 'one' }), add('index-c', 'two'), add('index-d', 'two')], 2], // after a write of another kind
        [[edit(a, { summary: 'three' }), edit(b, { summary: 'three' })], 1],
        [[add('index-e', 'four'), edit(b, { summary: 'four' }), add('index-f', 'five')], 1],
      ];
      for (const [operations, index] of cases) {
        const answer = await r.call('POST', '/changes', { body: { reason: 'Meets the index.', operations } });
        expect(answer.status, JSON.stringify(answer.body)).toBe(409);
        expect(answer.body).toMatchObject({ code: 'duplicate', errors: [{ code: 'unique_value', operationIndex: index, path: `/operations/${index}` }] });
      }
      expect(await r.db.collection('projects').countDocuments({ summary: { $type: 'string' } })).toBe(0);
      expect(await r.db.collection('projects').countDocuments({ key: /^index-/ })).toBe(2);
    } finally {
      await r.db.collection('projects').dropIndex('test_summary');
    }
  }, 60_000);
});

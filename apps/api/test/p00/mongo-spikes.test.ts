// Spikes 1 and 2 (Part 9, P0): transactions and the DM-750 partial unique index on the pinned image.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from 'mongodb';
import { ALL_INDEXES } from '@pp/schema';
import { ensureIndexes } from '../../src/db/setup.ts';
import { createTestDb, dropTestDbs, testClient } from '../support/testdb.ts';

let db: Db;
beforeAll(async () => {
  db = await createTestDb('spike');
});
afterAll(async () => {
  await dropTestDbs();
});

const txOptions = { readConcern: { level: 'majority' }, writeConcern: { w: 'majority' } } as const; // DM-005

describe('transactions on the pinned replica-set image', () => {
  it('P00-AC-04 [api] a two-collection transaction commits, a throwing one rolls both writes back, a unique violation aborts it', async () => {
    const client = await testClient();
    const first = db.collection<{ _id: string }>('tx_first');
    const second = db.collection<{ _id: string }>('tx_second');
    const unique = db.collection<{ _id: string; k: string }>('tx_unique');
    await Promise.all([first.insertOne({ _id: 'seed' }), second.insertOne({ _id: 'seed' }), unique.createIndex({ k: 1 }, { unique: true })]);

    // commit: both writes visible afterwards
    const session = client.startSession();
    try {
      await session.withTransaction(async () => {
        await first.insertOne({ _id: 'commit' }, { session });
        await second.insertOne({ _id: 'commit' }, { session });
      }, txOptions);
    } finally {
      await session.endSession();
    }
    expect(await first.countDocuments({ _id: 'commit' })).toBe(1);
    expect(await second.countDocuments({ _id: 'commit' })).toBe(1);

    // throw inside the callback: neither write survives, and the error reaches the caller unchanged
    const failing = client.startSession();
    await expect(
      failing.withTransaction(async () => {
        await first.insertOne({ _id: 'rolled-back' }, { session: failing });
        await second.insertOne({ _id: 'rolled-back' }, { session: failing });
        throw new Error('boom inside the transaction');
      }, txOptions),
    ).rejects.toThrow('boom inside the transaction');
    await failing.endSession();
    expect(await first.countDocuments({ _id: 'rolled-back' })).toBe(0);
    expect(await second.countDocuments({ _id: 'rolled-back' })).toBe(0);

    // unique-index violation inside the transaction aborts it: the earlier write of the same transaction is gone
    await unique.insertOne({ _id: 'u1', k: 'taken' });
    const violating = client.startSession();
    let code: number | undefined;
    try {
      await violating.withTransaction(async () => {
        await first.insertOne({ _id: 'before-violation' }, { session: violating });
        await unique.insertOne({ _id: 'u2', k: 'taken' }, { session: violating });
      }, txOptions);
    } catch (error) {
      code = (error as { code?: number }).code;
    } finally {
      await violating.endSession();
    }
    expect(code).toBe(11000);
    expect(await first.countDocuments({ _id: 'before-violation' })).toBe(0);
    expect(await unique.countDocuments({ k: 'taken' })).toBe(1);
  });
});

describe('OWN-D24 the rank has no unique index', () => {
  it('OWN-D24 [api] the declared index set holds no unique rank index, so any number of projects share a rank, inside a transaction too; a partial unique index (the capability DM-750 spiked) still works for the other collections', async () => {
    const client = await testClient();
    await ensureIndexes(db, ALL_INDEXES.filter((declaration) => declaration.collection === 'projects' && declaration.keys.rank !== undefined)); // the rank indexes only: the documents below carry no key
    const projects = db.collection<{ _id: string; rank: number | null }>('projects');
    await projects.insertMany([{ _id: 'prj_a', rank: 3 }, { _id: 'prj_b', rank: 3 }, { _id: 'prj_c', rank: 3 }]);
    expect(await projects.countDocuments({ rank: 3 })).toBe(3);
    expect((await db.listCollections({ name: 'projects' }).toArray()).length === 0 || !(await projects.indexes()).some((index) => index.name === 'projects_rank_unique')).toBe(true);

    const session = client.startSession();
    try {
      await session.withTransaction(async () => {
        await projects.insertOne({ _id: 'prj_t1', rank: 4 }, { session });
        await projects.insertOne({ _id: 'prj_t2', rank: 4 }, { session });
      }, txOptions);
    } finally {
      await session.endSession();
    }
    expect(await projects.countDocuments({ rank: 4 })).toBe(2);

    // the Mongo capability itself (a partial unique index that ignores null) is still relied on by users_email_unique, so it stays covered
    const users = db.collection<{ _id: string; email: string | null }>('spike_partial');
    await users.createIndex({ email: 1 }, { unique: true, partialFilterExpression: { email: { $type: 'string' } } });
    await users.insertOne({ _id: 'u1', email: 'a@example.test' });
    const duplicate = await users.insertOne({ _id: 'u2', email: 'a@example.test' }).catch((error: { code?: number }) => error);
    expect((duplicate as { code?: number }).code).toBe(11000);
    await users.insertMany([{ _id: 'u3', email: null }, { _id: 'u4', email: null }]);
    expect(await users.countDocuments({ email: null })).toBe(2);
  });
});

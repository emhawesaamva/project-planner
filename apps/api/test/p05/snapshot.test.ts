import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs, createTestDb } from '../support/testdb.ts';
import { refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';
import { loadFixture } from '../../../../fixtures/synthetic/loader.ts';
import { TEST_MONGO_URI } from '../support/testdb.ts';
import type { PlanCollection } from '../../src/services/plan/data.ts';

afterAll(dropTestDbs);

describe('plan reads: one snapshot (P5c)', () => {
  it('P05-AC-27 [api] a write that commits between two collection reads of a plan read model is not seen by that read (one database snapshot), and the next read sees it', async () => {
    const db = await createTestDb('p5c27');
    let fire: PlanCollection | null = null;
    let fired = 0;
    const r: Ref = await refApp({
      db,
      planHooks: {
        afterCollectionRead: async (collection) => {
          if (fire !== collection) return;
          fire = null;
          fired += 1;
          // committed outside the read's transaction, after the `people` collection was read and before `projects` is
          await db.collection('projects').updateOne({ key: 'alpha-upgrade' }, { $set: { startDate: '2027-03-01' }, $inc: { version: 1 } });
        },
      },
    });
    await loadFixture(db, { target: 'plan', uri: TEST_MONGO_URI, dbName: db.databaseName, nodeEnv: 'test' });
    const startOf = (body: { data: { key: string; startDate: string | null }[] }): string | null => body.data.find((p) => p.key === 'alpha-upgrade')?.startDate ?? null;

    fire = 'people';
    const during = await r.call('GET', '/plan/projects');
    expect(fired).toBe(1);
    expect(during.status).toBe(200);
    expect(startOf(during.body)).toBe('2027-02-01'); // the value before the concurrent write
    const after = await r.call('GET', '/plan/projects');
    expect(startOf(after.body)).toBe('2027-03-01');
    expect(after.body.data.find((p: { key: string }) => p.key === 'alpha-upgrade').version).toBe(during.body.data.find((p: { key: string }) => p.key === 'alpha-upgrade').version + 1);
  });
});

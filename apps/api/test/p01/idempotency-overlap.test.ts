// OWN-D171: a try that runs longer than its lease (30 s) and the one that took its key over: whatever the order they end in, one of them is written.
import { afterAll, describe, expect, it } from 'vitest';
import { PRODUCTION_OPERATIONS } from '../../src/registry/index.ts';
import type { OperationDef } from '../../src/registry/types.ts';
import { LEASE_MS } from '../../src/services/idempotency.ts';
import { createTestDb, dropTestDbs } from '../support/testdb.ts';
import { AS_OWNER, buildTestApp } from '../support/test-app.ts';
import { migratedTestDb, testEntities } from '../support/test-entity.ts';
import { ITEM_TEST_OPERATIONS } from '../support/test-registry.ts';

afterAll(dropTestDbs);

const gate = () => { let open = (): void => undefined; const opened = new Promise<void>((resolve) => { open = resolve; }); return { open, opened }; };
/** What the n-th save does before it writes: it says that it has begun and waits. */
interface Step { begun: ReturnType<typeof gate>; go: ReturnType<typeof gate>; fails?: boolean; /** It waits after it has written, before the answer is stored. */ written?: boolean }
const step = (fails = false): Step => ({ begun: gate(), go: gate(), fails });

async function site(label: string, steps: Step[]) {
  const db = await migratedTestDb(await createTestDb(label));
  let now = new Date('2026-12-04T15:04:05.123Z').getTime();
  let runs = 0;
  const held = ITEM_TEST_OPERATIONS.map((operation): OperationDef => (operation.rest.method !== 'POST' || operation.rest.path !== '/test/items' ? operation : {
    ...operation,
    handler: async (ctx, input) => {
      const mine = steps[runs];
      runs += 1;
      if (mine?.written) {
        const result = await operation.handler(ctx, input);
        mine.begun.open();
        await mine.go.opened;
        return result;
      }
      if (mine) {
        mine.begun.open();
        await mine.go.opened;
        if (mine.fails) throw new Error('failed late');
      }
      return operation.handler(ctx, input);
    },
  }));
  const { app, close } = await buildTestApp({ db, clock: { now: () => new Date(now) }, operations: [...PRODUCTION_OPERATIONS, ...held], entities: testEntities });
  const save = async () => app.inject({ method: 'POST', url: '/api/v1/test/items', headers: { ...AS_OWNER, 'idempotency-key': 'slow-1' }, payload: { title: 'only once' } });
  return { db, save, close, pass: (ms: number) => { now += ms; }, items: () => db.collection('testItems').countDocuments(), changes: () => db.collection('changeSets').countDocuments() };
}

describe('a save that outlives its lease', () => {
  it('OWN-D171-AC-08 [api] the second try has taken the key over and is saved: the first one is rolled back when it ends, and the key gives the answer of the second', async () => {
    const [first, second] = [step(), step()];
    const { save, pass, items, changes, close } = await site('idemlate', [first, second]);
    try {
      const before = await changes();
      const slow = save();
      await first.begun.opened;
      pass(LEASE_MS + 1);
      second.go.open();
      const quick = await save();
      expect(quick.statusCode).toBe(201);
      first.go.open();
      const late = await slow;
      expect(await items()).toBe(1);
      expect(await changes()).toBe(before + 1);
      expect(late.statusCode).toBe(409);
      expect(late.json().code).toBe('idempotency_in_progress'); // the web app keeps the key and asks again
      const again = await save();
      expect(again.headers['idempotent-replayed']).toBe('true');
      expect(again.body).toBe(quick.body);
      expect(await items()).toBe(1);
    } finally { await close(); }
  });

  it('OWN-D171-AC-08 [api] the first try ends while the second is still running: the first is rolled back, the second is saved', async () => {
    const [first, second] = [step(), step()];
    const { save, pass, items, close } = await site('idemboth', [first, second]);
    try {
      const slow = save();
      await first.begun.opened;
      pass(LEASE_MS + 1);
      const owner = save();
      await second.begun.opened;
      first.go.open();
      expect((await slow).statusCode).toBe(409);
      expect(await items()).toBe(0);
      second.go.open();
      expect((await owner).statusCode).toBe(201);
      expect(await items()).toBe(1);
    } finally { await close(); }
  });

  it('OWN-D171-AC-08 [api] the first try fails while the second is running: it does not give the key away, so a third is told to wait', async () => {
    const [first, second] = [step(true), step()];
    const { save, pass, items, close } = await site('idemfail', [first, second]);
    try {
      const slow = save();
      await first.begun.opened;
      pass(LEASE_MS + 1);
      const owner = save();
      await second.begun.opened;
      first.go.open();
      expect((await slow).statusCode).toBe(500);
      const third = await save();
      expect(third.statusCode).toBe(409);
      expect(third.json().code).toBe('idempotency_in_progress');
      second.go.open();
      expect((await owner).statusCode).toBe(201);
      expect(await items()).toBe(1);
    } finally { await close(); }
  });

  it('OWN-D171-AC-08 [api] the first try has written when its key is taken over: what it wrote is rolled back', async () => {
    const first: Step = { ...step(), written: true };
    const { db, save, pass, items, changes, close } = await site('idemwrote', [first]);
    try {
      const before = await changes();
      const slow = save();
      await first.begun.opened;
      pass(LEASE_MS + 1);
      const owner = save(); // not awaited: it may wait for documents that the first one holds
      await expect.poll(async () => (await db.collection('idempotencyKeys').findOne({ key: 'slow-1' }))?.leaseUntil?.getTime()).toBe(new Date('2026-12-04T15:04:05.123Z').getTime() + LEASE_MS + 1 + LEASE_MS);
      first.go.open();
      const [late, quick] = await Promise.all([slow, owner]);
      expect(quick.statusCode).toBe(201);
      expect([late.statusCode, late.json().code]).toEqual([409, 'idempotency_in_progress']);
      expect(await items()).toBe(1);
      expect(await changes()).toBe(before + 1);
      const again = await save();
      expect(again.headers['idempotent-replayed']).toBe('true');
      expect(again.body).toBe(quick.body);
    } finally { await close(); }
  });

  it('OWN-D171-AC-08 [api] a try that is slow but was not overtaken is saved, also after its lease is over', async () => {
    const first = step();
    const { save, pass, items, close } = await site('idemslow', [first]);
    try {
      const slow = save();
      await first.begun.opened;
      pass(LEASE_MS * 2);
      first.go.open();
      expect((await slow).statusCode).toBe(201);
      expect((await save()).headers['idempotent-replayed']).toBe('true');
      expect(await items()).toBe(1);
    } finally { await close(); }
  });
});

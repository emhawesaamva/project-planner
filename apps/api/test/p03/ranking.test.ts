import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { etagOf, refApp } from '../support/ref.ts';
import { fixtureApp, makeProject } from '../support/projects.ts';
import type { Ref } from '../support/ref.ts';

afterAll(dropTestDbs);

const versionOf = async (r: Ref, ref: string): Promise<number> => etagOf((await r.call('GET', `/projects/${ref}`)).headers);
const rankOf = async (r: Ref, key: string): Promise<unknown> => ((await r.db.collection('projects').findOne({ key })) as unknown as { rank: unknown }).rank;

describe('rank is a plain number (OWN-D24)', () => {
  it('OWN-D24 [api] rank is an optional whole number from 1 that is not unique: duplicates and gaps are stored as sent, nothing is renumbered, and no rank is ever refused for its position', async () => {
    const r = await refApp({ label: 'p3rank3' });
    try {
      const make = (key: string, rank?: number) => makeProject(r, { key, title: key.toUpperCase(), lifecycle: 'active', ...(rank ? { rank } : {}) });
      await make('pa-one', 1);
      const dup = await make('pb-two', 1); // the same number in the same plan: fine
      expect(dup.rank).toBe(1);
      expect((await make('pc-far', 40)).rank).toBe(40); // far beyond the count: fine, no gap is closed
      expect(await rankOf(r, 'pa-one')).toBe(1);
      expect((await make('pd-none')).rank).toBeNull();
      // 0, negatives, fractions: still refused as a value
      for (const rank of [0, -1, 1.5]) expect((await r.call('POST', '/projects', { body: { key: `bad-${String(rank).replace(/\W/g, '')}`, title: 'Bad', lifecycle: 'active', rank } })).status, String(rank)).toBe(422);
      // a project that is not in the plan may hold one too (it is the position inside a group; nothing checks the lifecycle)
      expect((await makeProject(r, { key: 'pe-proposed', title: 'PE', lifecycle: 'proposed', rank: 3 })).rank).toBe(3);

      // an edit changes only that project; re-sending the stored value is a no-op (no change set)
      const v = await versionOf(r, 'pb-two');
      const same = await r.call('PATCH', '/projects/pb-two', { ifMatch: v, body: { rank: 1 } });
      expect(same.status).toBe(200);
      expect(same.body.changeSetId).toBeNull();
      const edited = await r.call('PATCH', '/projects/pb-two', { ifMatch: v, body: { rank: 7 } });
      expect(edited.status).toBe(200);
      expect(edited.body.meta?.sideEffects ?? []).toEqual([]);
      expect(await rankOf(r, 'pa-one')).toBe(1);
      expect(await rankOf(r, 'pc-far')).toBe(40);
      const cleared = await r.call('PATCH', '/projects/pb-two', { ifMatch: etagOf(edited.headers), body: { rank: null } });
      expect(cleared.body.data.rank).toBeNull();

      // the endpoints and the position words of the old ranking no longer exist
      const move = await r.call('POST', '/projects/pa-one/move', { ifMatch: await versionOf(r, 'pa-one'), body: { toRank: 1 } });
      expect([404, 405]).toContain(move.status);
      expect([404, 405]).toContain((await r.call('POST', '/projects/compact-ranks', { body: {} })).status);
    } finally {
      await r.close();
    }
  }, 60_000);

  it('OWN-D24 [api] close, delete, reopen and restore leave the rank alone and write no previous-rank value; the plan fixture keeps its stored ranks (gaps included)', async () => {
    const r = await fixtureApp('p3rank');
    try {
      const before = Object.fromEntries((await r.db.collection('projects').find({}).project({ key: 1, rank: 1 }).toArray()).map((row) => [String(row.key), row.rank]));
      expect(before['kappa-vendor-review']).toBe(9); // the seeded gap at 8 stays

      const cancelled = await r.call('POST', '/projects/gamma-hand-over/cancel', { ifMatch: await versionOf(r, 'gamma-hand-over'), body: {} });
      expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
      expect(cancelled.body.data.rank).toBe(before['gamma-hand-over']);
      expect(cancelled.body.data.closure.previousRank ?? null).toBeNull();
      expect(cancelled.body.meta?.sideEffects ?? []).toEqual([]);

      const gone = await r.call('DELETE', '/projects/beta-migration', { ifMatch: await versionOf(r, 'beta-migration'), query: { reason: 'Removing for the test.' } });
      expect(gone.status).toBe(200);
      expect(await r.db.collection('projects').findOne({ key: 'beta-migration' })).toMatchObject({ rank: before['beta-migration'], deletedPreviousRank: null });
      const back = await r.call('POST', '/projects/beta-migration/restore', { body: { reason: 'Back again.' } });
      expect(back.status, JSON.stringify(back.body)).toBe(200);
      expect(back.body.data.rank).toBe(before['beta-migration']);
      const given = await r.call('DELETE', '/projects/beta-migration', { ifMatch: etagOf(back.headers), query: { reason: 'Again for the test.' } });
      expect(given.status).toBe(200);
      expect((await r.call('POST', '/projects/beta-migration/restore', { body: { rank: 12, reason: 'Back with a number.' } })).body.data.rank).toBe(12);

      // every other project is exactly as stored
      const after = Object.fromEntries((await r.db.collection('projects').find({}).project({ key: 1, rank: 1 }).toArray()).map((row) => [String(row.key), row.rank]));
      expect({ ...after, 'beta-migration': before['beta-migration'] }).toEqual(before);
    } finally {
      await r.close();
    }
  }, 60_000);

  it('OWN-D24 [api] a large change set that creates projects at the same rank writes only those projects: no renumbering cascade, so nothing else is touched and the 1,500-entity limit is no longer reachable through a rank', async () => {
    const r = await refApp({ label: 'p3limit' });
    try {
      await makeProject(r, { key: 'existing-one', title: 'Existing', lifecycle: 'active', rank: 1 });
      const made = await r.call('POST', '/changes', { body: { reason: 'Same rank for all.', operations: Array.from({ length: 500 }, (_, index) => ({ op: 'create', entity: 'projects', data: { key: `same-${index + 1}`, title: `Same ${index + 1}`, lifecycle: 'active', rank: 1 } })) } });
      expect(made.status, JSON.stringify(made.body).slice(0, 400)).toBe(201);
      expect(made.body.data.entities).toHaveLength(500); // before OWN-D24 a create at rank 1 also renumbered every ranked project
      expect(await r.db.collection('projects').countDocuments({ rank: 1 })).toBe(501);
      expect(await r.db.collection('projects').countDocuments({ rank: { $gt: 1 } })).toBe(0);
      expect(await versionOf(r, 'existing-one')).toBe(1); // untouched
    } finally {
      await r.close();
    }
  }, 120_000);
});

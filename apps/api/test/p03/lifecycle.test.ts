import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { etagOf, refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';
import { makeProject, ranks } from '../support/projects.ts';

afterAll(dropTestDbs);

type State = 'proposed' | 'active' | 'paused' | 'complete' | 'deferred' | 'cancelled';
type Action = 'activate' | 'pause' | 'resume' | 'complete' | 'defer' | 'cancel' | 'reopen';

// API-091, cell by cell: the states each action may leave
const TABLE: Record<Action, { from: State[]; to: State }> = {
  activate: { from: ['proposed'], to: 'active' },
  pause: { from: ['active'], to: 'paused' },
  resume: { from: ['paused'], to: 'active' },
  complete: { from: ['active', 'paused'], to: 'complete' },
  defer: { from: ['proposed', 'active', 'paused'], to: 'deferred' },
  cancel: { from: ['proposed', 'active', 'paused', 'deferred'], to: 'cancelled' },
  reopen: { from: ['complete', 'deferred', 'cancelled'], to: 'active' },
};
const STATES: State[] = ['proposed', 'active', 'paused', 'complete', 'deferred', 'cancelled'];
const PATH: Record<State, Action[]> = { proposed: [], active: ['activate'], paused: ['activate', 'pause'], complete: ['activate', 'complete'], deferred: ['defer'], cancelled: ['cancel'] };

async function inState(r: Ref, state: State, body: Record<string, unknown> = {}): Promise<{ key: string; version: number }> {
  const made = await makeProject(r, body);
  let version = made.version;
  for (const step of PATH[state]) {
    const response = await r.call('POST', `/projects/${made.key}/${step}`, { ifMatch: version, body: {} });
    expect(response.status, `${state} via ${step}: ${JSON.stringify(response.body)}`).toBe(200);
    version = etagOf(response.headers);
  }
  return { key: made.key, version };
}

describe('lifecycle', () => {
  it('P03-AC-03 [api] every cell of the lifecycle table; illegal transitions are 409 with from, to and allowedFrom; closure set on closing and cleared on reopen; closing and reopening keep the rank (OWN-D24)', async () => {
    const r = await refApp({ label: 'p3life' });
    try {
      for (const action of Object.keys(TABLE) as Action[]) {
        for (const state of STATES) {
          const { key, version } = await inState(r, state);
          const response = await r.call('POST', `/projects/${key}/${action}`, { ifMatch: version, body: {} });
          const label = `${state} -> ${action}`;
          if (TABLE[action].from.includes(state)) {
            expect(response.status, `${label}: ${JSON.stringify(response.body)}`).toBe(200);
            expect(response.body.data.lifecycle, label).toBe(TABLE[action].to);
          } else {
            expect(response.status, label).toBe(409);
            expect(response.body.code, label).toBe('lifecycle_transition_invalid');
            expect(response.body, label).toMatchObject({ from: state, to: TABLE[action].to, allowedFrom: TABLE[action].from });
            // nothing was written
            expect(etagOf((await r.call('GET', `/projects/${key}`)).headers), label).toBe(version);
          }
        }
      }

      // proposed -> complete is refused through update as well
      const proposed = await inState(r, 'proposed');
      const direct = await r.call('PATCH', `/projects/${proposed.key}`, { ifMatch: proposed.version, body: { lifecycle: 'complete', closure: { date: '2026-12-01' } } });
      expect(direct.status).toBe(409);
      expect(direct.body).toMatchObject({ code: 'lifecycle_transition_invalid', from: 'proposed', to: 'complete' });

      // a raw update that closes without a date is 422 project.closure_date_required; the actions default the date to today
      const active = await inState(r, 'active');
      const noDate = await r.call('PATCH', `/projects/${active.key}`, { ifMatch: active.version, body: { lifecycle: 'complete' } });
      expect(noDate.status).toBe(422);
      expect(noDate.body.errors[0].code).toBe('project.closure_date_required');
      const closed = await r.call('POST', `/projects/${active.key}/complete`, { ifMatch: active.version, body: { outcome: 'Shipped.' } });
      expect(closed.body.data.closure).toEqual({ date: '2026-12-04', outcome: 'Shipped.', kind: 'complete', previousRank: null });

      // reopen: closure cleared (the audit diff keeps it)
      const reopened = await r.call('POST', `/projects/${active.key}/reopen`, { ifMatch: etagOf(closed.headers), body: { lifecycle: 'paused' } });
      expect(reopened.status).toBe(200);
      // OWN-D24: the rank is left as stored (this project never had one)
      expect(reopened.body.data).toMatchObject({ lifecycle: 'paused', closure: null, rank: null });
      const audit = (await r.db.collection('auditLog').find({ entityType: 'projects', entityId: closed.body.data.id }).toArray()) as unknown as { diff: { path: string; before: unknown; after: unknown }[] }[];
      expect(audit.some((record) => record.diff.some((item) => item.path === '/closure' && item.before !== null && item.after === null))).toBe(true);

      // ranks through the lifecycle, on a clean ranking
      const r2 = await refApp({ label: 'p3life2' });
      try {
        // OWN-D24: closing, reopening and deferring leave the rank where it is, and no previous-rank value is written
        const ver = async (key: string): Promise<number> => etagOf((await r2.call('GET', `/projects/${key}`)).headers);
        const a = await makeProject(r2, { key: 'rank-aa', title: 'Rank AA', lifecycle: 'active', rank: 1 });
        await makeProject(r2, { key: 'rank-bb', title: 'Rank BB', lifecycle: 'active', rank: 1 });
        await makeProject(r2, { key: 'rank-cc', title: 'Rank CC', lifecycle: 'active', rank: 3 });
        expect(await ranks(r2)).toEqual(['rank-aa:1', 'rank-bb:1', 'rank-cc:3']);
        const completed = await r2.call('POST', '/projects/rank-aa/complete', { ifMatch: a.version, body: {} });
        expect(completed.body.data).toMatchObject({ rank: 1, closure: { previousRank: null, kind: 'complete' } });
        expect(await ranks(r2)).toEqual(['rank-aa:1', 'rank-bb:1', 'rank-cc:3']);
        // reopen without a rank: the stored one stays
        const reopenedA = await r2.call('POST', '/projects/rank-aa/reopen', { ifMatch: etagOf(completed.headers), body: {} });
        expect(reopenedA.body.data.rank).toBe(1);
        // reopen with a number: that number, no neighbour moves
        const cancelled = await r2.call('POST', '/projects/rank-cc/cancel', { ifMatch: await ver('rank-cc'), body: {} });
        const reopenedC = await r2.call('POST', '/projects/rank-cc/reopen', { ifMatch: etagOf(cancelled.headers), body: { rank: 2 } });
        expect(reopenedC.body.data.rank).toBe(2);
        expect(await ranks(r2)).toEqual(['rank-aa:1', 'rank-bb:1', 'rank-cc:2']);
        // an explicit null clears it
        const deferred = await r2.call('POST', '/projects/rank-bb/defer', { ifMatch: await ver('rank-bb'), body: {} });
        const reopenedB = await r2.call('POST', '/projects/rank-bb/reopen', { ifMatch: etagOf(deferred.headers), body: { rank: null } });
        expect(reopenedB.body.data).toMatchObject({ rank: null, lifecycle: 'active' });
        expect(await ranks(r2)).toEqual(['rank-aa:1', 'rank-cc:2']);
      } finally {
        await r2.close();
      }
    } finally {
      await r.close();
    }
  }, 120_000);

  it('P03-AC-07 [api] projects.renameKey moves the old key to previousKeys and GET by the old key answers 308 with the canonical Location', async () => {
    const r = await refApp({ label: 'p3rename' });
    try {
      const made = await makeProject(r, { key: 'old-name', title: 'Renamed' });
      const other = await makeProject(r, { key: 'other-one', title: 'Other' });
      const renamed = await r.call('POST', '/projects/old-name/rename-key', { ifMatch: made.version, body: { key: 'new-name' } });
      expect(renamed.status).toBe(200);
      expect(renamed.body.data).toMatchObject({ key: 'new-name', previousKeys: [{ key: 'old-name', until: '2026-12-04' }] });
      expect(renamed.body.changeSetId).toEqual(expect.any(String));

      const redirect = await r.call('GET', '/projects/old-name');
      expect(redirect.status).toBe(308);
      expect(redirect.headers.location).toBe('/api/v1/projects/new-name');
      expect((await r.call('GET', '/projects/new-name')).status).toBe(200);
      expect((await r.call('GET', `/projects/${made.id}`)).status).toBe(200);

      // a held key is a conflict: another project's key, and a retired key (it still redirects)
      const clash = await r.call('POST', '/projects/new-name/rename-key', { ifMatch: etagOf(renamed.headers), body: { key: 'other-one' } });
      expect(clash.status).toBe(409);
      expect(clash.body.errors[0].code).toBe('project.key_duplicate');
      const retired = await r.call('POST', `/projects/${other.key}/rename-key`, { ifMatch: other.version, body: { key: 'old-name' } });
      expect(retired.status).toBe(409);
      // a bad key is a validation error; a stale version a conflict
      expect((await r.call('POST', '/projects/new-name/rename-key', { ifMatch: etagOf(renamed.headers), body: { key: 'Bad Key' } })).status).toBe(422);
      expect((await r.call('POST', '/projects/new-name/rename-key', { ifMatch: 1, body: { key: 'fresh-name' } })).status).toBe(409);

      // keys in previousKeys are never reused, not even by their own project (DM-206)
      const back = await r.call('POST', '/projects/new-name/rename-key', { ifMatch: etagOf(renamed.headers), body: { key: 'old-name' } });
      expect(back.status).toBe(409);
      expect(back.body.errors[0].code).toBe('project.key_duplicate');
    } finally {
      await r.close();
    }
  });
});

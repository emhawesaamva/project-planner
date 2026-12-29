import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { etagOf } from '../support/ref.ts';
import { fixtureApp, fixtureId, makeProject, ranks } from '../support/projects.ts';
import type { Ref } from '../support/ref.ts';

afterAll(dropTestDbs);

/** Every write-visible trace of a change set: the audit trail, the change sets, the feed and the document versions. */
async function footprint(r: Ref): Promise<Record<string, unknown>> {
  const count = (name: string) => r.db.collection(name).countDocuments({});
  const versions = (await r.db.collection('projects').find({}).project({ version: 1 }).sort({ _id: 1 }).toArray()).map((row) => `${String(row._id)}:${String(row.version)}`);
  return { auditLog: await count('auditLog'), changeSets: await count('changeSets'), changeFeed: await count('changeFeed'), projects: await count('projects'), attachments: await count('attachments'), versions };
}

const PREVIEW_MEMBERS = ['errors', 'idMap', 'impact', 'previewHash', 'records', 'requiredScopes', 'results', 'sideEffects', 'valid', 'warnings'];

describe('changes.preview', () => {
  it('P09-AC-01 [api] changes.preview returns the validation members (the engine impact since P5c; null only when invalid) and writes nothing; valid false is 200, a malformed list 422, a stale expectedVersion 409; a rank edit renumbers nobody (OWN-D24)', async () => {
    const r = await fixtureApp('p9prev');
    try {
      const before = await footprint(r);
      const preview = (body: unknown) => r.call('POST', '/changes/preview', { body });
      const gamma = fixtureId('gamma-hand-over');

      // a rank move: the validation members, the engine impact (P5c, P05-AC-32), no side effects (OWN-D24: a rank is a plain value)
      const move = await preview({ operations: [{ op: 'update', entity: 'projects', id: gamma, expectedVersion: 2, data: { rank: 1 } }], reason: 'Gamma first.' });
      expect(move.status, JSON.stringify(move.body)).toBe(200);
      expect(Object.keys(move.body.data).sort()).toEqual(PREVIEW_MEMBERS);
      expect(move.body.data).toMatchObject({ valid: true, errors: [], impact: { finishChanges: expect.any(Array), scheduleNotes: expect.any(Object), load: expect.any(Object) }, requiredScopes: ['plan:write'], previewHash: expect.stringMatching(/^ph_[0-9a-f]{16}$/) });
      expect(move.body.data.results).toEqual([{ index: 0, op: 'update', entity: 'projects', id: gamma, versionBefore: 2, versionAfter: 3 }]);
      expect(move.body.data.records[0]).toMatchObject({ index: 0, op: 'update', entity: 'projects', id: gamma, label: 'Gamma Hand-over' });
      expect(move.body.data.records[0].changes).toEqual([{ path: '/rank', before: 2, after: 1 }]);
      // OWN-D24: a rank edit changes that one project; no neighbour is renumbered
      expect(move.body.data.sideEffects).toEqual([]);
      // nothing was written: no audit, no change set, no version bump, ranks unchanged
      expect(await footprint(r)).toEqual(before);
      expect(await ranks(r)).toContain('gamma-hand-over:2');

      // valid: false is still 200 and reports the errors (a duplicate key; a rank of 0 is a 422): the first category of errors present is reported
      const duplicate = await preview({ operations: [{ op: 'create', entity: 'projects', data: { key: 'alpha-upgrade', title: 'Dup' } }] });
      expect(duplicate.status).toBe(200);
      expect(duplicate.body.data).toMatchObject({ valid: false, impact: null, results: [], records: [], sideEffects: [], previewHash: expect.stringMatching(/^ph_/) });
      expect(duplicate.body.data.errors[0]).toMatchObject({ code: 'project.key_duplicate', operationIndex: 0 });
      const badRank = await preview({ operations: [{ op: 'create', entity: 'projects', data: { key: 'fresh-one', title: 'Fresh', lifecycle: 'active', rank: 0 } }] });
      expect(badRank.status).toBe(422); // a rank of 0 is not a whole number from 1: the body is refused before the engine runs
      // the same invalid change set through changes.apply is the real failure (422 or 409) and writes nothing
      expect((await r.call('POST', '/changes', { body: { operations: [{ op: 'create', entity: 'projects', data: { key: 'fresh-one', title: 'Fresh', lifecycle: 'active', rank: 0 } }] } })).status).toBe(422);
      // a malformed list is 422; an unknown entity is 422; a stale expectedVersion is 409 version_conflict
      expect((await preview({ operations: [] })).status).toBe(422);
      expect((await preview({ operations: 'nope' })).status).toBe(422);
      expect((await preview({})).status).toBe(422);
      expect((await preview({ operations: [{ op: 'create', entity: 'users', data: {} }] })).status).toBe(422);
      expect((await preview({ operations: [{ op: 'update', entity: 'projects', id: gamma, data: { rank: 1 } }] })).status).toBe(428);
      const stale = await preview({ operations: [{ op: 'update', entity: 'projects', id: gamma, expectedVersion: 5, data: { title: 'X' } }] });
      expect(stale.status).toBe(409);
      expect(stale.body.code).toBe('version_conflict');
      // the preview may name the safeguarded forms, which `changes.apply` refuses (API-131)
      const del = await preview({ operations: [{ op: 'delete', entity: 'projects', id: gamma, expectedVersion: 2 }] });
      expect(del.status).toBe(200);
      expect(del.body.data).toMatchObject({ valid: true, requiredScopes: ['admin'] });
      // a token previews without a reason (nothing is written)
      expect((await r.call('POST', '/changes/preview', { token: true, body: { operations: [{ op: 'update', entity: 'projects', id: gamma, expectedVersion: 2, data: { title: 'Gamma 2' } }] } })).status).toBe(200);
      expect(await footprint(r)).toEqual(before);
    } finally {
      await r.close();
    }
  }, 60_000);

  it('P09-AC-02 [api] the previewHash of a preview is the hash changes.apply accepts, also for a change set that creates records with tempIds; a mismatch is 409 preview_changed; a missing version is 428', async () => {
    const r = await fixtureApp('p9hash');
    try {
      const alpha = fixtureId('alpha-upgrade');
      // a project created with tempId p1 and an attachment that references "@p1"
      const body = {
        reason: 'Add a project with its link.',
        operations: [
          { op: 'create', entity: 'projects', tempId: 'p1', data: { key: 'hash-one', title: 'Hash One' } },
          { op: 'create', entity: 'attachments', data: { projectId: '@p1', title: 'Spec', url: 'https://example.test/spec', kind: 'link' } },
          { op: 'update', entity: 'projects', id: alpha, expectedVersion: 4, data: { tags: ['hashed'] } },
        ],
      };
      const preview = await r.call('POST', '/changes/preview', { body });
      expect(preview.status, JSON.stringify(preview.body)).toBe(200);
      expect(preview.body.data.valid).toBe(true);
      expect(Object.keys(preview.body.data.idMap)).toEqual(['p1']);
      const hash = preview.body.data.previewHash as string;
      // the same request previewed again yields the same hash (unchanged data), and the ids may differ
      expect((await r.call('POST', '/changes/preview', { body })).body.data.previewHash).toBe(hash);
      // a different reason or operation is a different hash (the reason is an input)
      expect((await r.call('POST', '/changes/preview', { body: { ...body, reason: 'Another reason.' } })).body.data.previewHash).not.toBe(hash);

      // a wrong hash is 409 preview_changed and writes nothing
      const before = await footprint(r);
      const wrong = await r.call('POST', '/changes', { body: { ...body, previewHash: 'ph_0000000000000000' } });
      expect(wrong.status).toBe(409);
      expect(wrong.body.code).toBe('preview_changed');
      expect(await footprint(r)).toEqual(before);

      // the apply with the preview's hash returns 201, with the same results and sideEffects apart from ids
      const applied = await r.call('POST', '/changes', { body: { ...body, previewHash: hash } });
      expect(applied.status, JSON.stringify(applied.body)).toBe(201);
      expect(applied.body.changeSetId).toEqual(expect.any(String));
      expect(applied.body.data.results.map((row: { op: string; entity: string; versionBefore: number | null; versionAfter: number | null; tempId?: string }) => [row.op, row.entity, row.versionBefore, row.versionAfter, row.tempId ?? null])).toEqual(
        preview.body.data.results.map((row: { op: string; entity: string; versionBefore: number | null; versionAfter: number | null; tempId?: string }) => [row.op, row.entity, row.versionBefore, row.versionAfter, row.tempId ?? null]),
      );
      expect(applied.body.data.idMap.p1).toEqual(expect.stringMatching(/^prj_/));
      const created = await r.db.collection('projects').findOne({ key: 'hash-one' });
      expect(String(created?._id)).toBe(applied.body.data.idMap.p1);
      expect(await r.db.collection('attachments').countDocuments({ projectId: String(created?._id) as never })).toBe(1);

      // the same apply after another caller updated the project is 409 preview_changed (the version is an input of the hash)
      const second = { operations: [{ op: 'update', entity: 'projects', id: alpha, expectedVersion: 5, data: { tags: ['again'] } }] };
      const hashTwo = (await r.call('POST', '/changes/preview', { body: second })).body.data.previewHash;
      const other = await r.call('PATCH', `/projects/${alpha}`, { ifMatch: 5, body: { summary: 'Changed by someone else.' } });
      expect(other.status).toBe(200);
      const stale = await r.call('POST', '/changes', { body: { ...second, previewHash: hashTwo } });
      expect(stale.status).toBe(409);
      expect(['preview_changed', 'version_conflict']).toContain(stale.body.code);
      const stillHash = await r.call('POST', '/changes', { body: { operations: [{ op: 'update', entity: 'projects', id: alpha, expectedVersion: 6, data: { tags: ['again'] } }], previewHash: hashTwo } });
      expect(stillHash.status).toBe(409);
      expect(stillHash.body.code).toBe('preview_changed');

      // a missing expectedVersion is 428; a missing If-Match on a sugar route is 428 too
      const missing = await r.call('POST', '/changes', { body: { operations: [{ op: 'update', entity: 'projects', id: alpha, data: { tags: ['x'] } }] } });
      expect(missing.status).toBe(428);
      expect((await r.call('PATCH', `/projects/${alpha}`, { body: { tags: ['x'] } })).status).toBe(428);
      expect(etagOf((await r.call('GET', `/projects/${alpha}`)).headers)).toBe(6);

      // the previewHash is checked for a token as well, which also needs a reason (API-162)
      const tokenBody = { operations: [{ op: 'update', entity: 'projects', id: alpha, expectedVersion: 6, data: { tags: ['token'] } }], reason: 'Tagging by the hub.' };
      const tokenHash = (await r.call('POST', '/changes/preview', { token: true, body: tokenBody })).body.data.previewHash;
      expect((await r.call('POST', '/changes', { token: true, body: { ...tokenBody, previewHash: tokenHash } })).status).toBe(201);
    } finally {
      await r.close();
    }
  }, 60_000);

  it('P09-AC-03 [api] changes.apply with 20+ operations and "@tempId" references is atomic: one failing operation rolls everything back; a replay with the same Idempotency-Key returns the same changeSetId', async () => {
    const r = await fixtureApp('p9atomic');
    try {
      const operations = (failing: boolean) => [
        ...Array.from({ length: 12 }, (_, index) => ({ op: 'create', entity: 'projects', tempId: `p${index + 1}`, data: { key: `bulk-${index + 1}-xyz`, title: `Bulk ${index + 1}`, lifecycle: 'active', rank: 10 + index } })),
        ...Array.from({ length: 12 }, (_, index) => ({ op: 'create', entity: 'attachments', data: { projectId: `@p${index + 1}`, title: `Doc ${index + 1}`, url: `https://example.test/doc/${index + 1}`, kind: 'link' } })),
        { op: 'update', entity: 'projects', id: fixtureId('alpha-upgrade'), expectedVersion: 4, data: { tags: ['bulk'] } },
        failing ? { op: 'create', entity: 'projects', data: { key: 'beta-migration', title: 'Duplicate of an existing key' } } : { op: 'create', entity: 'projects', data: { key: 'bulk-last-xyz', title: 'Last' } },
      ];
      expect(operations(false).length).toBeGreaterThanOrEqual(20);

      // the last operation fails: nothing at all is written (no project, attachment, rank shift, audit or change set)
      const before = await footprint(r);
      const ranksBefore = await ranks(r);
      const failed = await r.call('POST', '/changes', { key: 'atomic-fail-1', body: { operations: operations(true) } });
      expect(failed.status).toBe(409);
      expect(failed.body.errors.some((error: { operationIndex?: number }) => error.operationIndex === 25)).toBe(true);
      expect(await footprint(r)).toEqual(before);
      expect(await ranks(r)).toEqual(ranksBefore);

      // the whole set applies, with every reference resolved; the key makes a replay safe
      const body = { operations: operations(false) };
      const first = await r.call('POST', '/changes', { key: 'atomic-ok-1', body });
      expect(first.status, JSON.stringify(first.body).slice(0, 500)).toBe(201);
      expect(first.body.data.results).toHaveLength(26);
      expect(first.body.data.entities.length).toBeGreaterThanOrEqual(26);
      expect(await r.db.collection('projects').countDocuments({ key: /^bulk-/ })).toBe(13);
      expect(await r.db.collection('attachments').countDocuments({ title: /^Doc / })).toBe(12);
      const after = await footprint(r);
      expect(await ranks(r)).toContain('bulk-12-xyz:21');

      const replay = await r.call('POST', '/changes', { key: 'atomic-ok-1', body });
      expect(replay.status).toBe(201);
      expect(replay.headers['idempotent-replayed']).toBe('true');
      expect(replay.body.changeSetId).toBe(first.body.changeSetId);
      expect(replay.body.data.changeSetId).toBe(first.body.data.changeSetId);
      expect(await footprint(r)).toEqual(after);
      // the same key with another body is key reuse
      expect((await r.call('POST', '/changes', { key: 'atomic-ok-1', body: { operations: operations(true) } })).body.code).toBe('idempotency_key_reuse');

      // the safeguarded forms are refused whole with entity_not_allowed (API-131) and write nothing
      const settingsVersion = etagOf((await r.call('GET', '/settings')).headers);
      const guarded = await footprint(r);
      for (const [name, op] of Object.entries({
        settings: { op: 'update', entity: 'settings', id: 'settings', expectedVersion: settingsVersion, data: { windowMonths: 18 } },
        projectDelete: { op: 'delete', entity: 'projects', id: fixtureId('gamma-hand-over'), expectedVersion: 2 },
        personDelete: { op: 'delete', entity: 'people', id: fixtureId('alpha-upgrade'), expectedVersion: 1 },
        restore: { op: 'update', entity: 'projects', id: fixtureId('gamma-hand-over'), data: { deletedAt: null } },
      })) {
        const refused = await r.call('POST', '/changes', { body: { operations: [{ op: 'create', entity: 'attachments', data: { projectId: fixtureId('alpha-upgrade'), title: 'Rides along', url: 'https://example.test/x', kind: 'link' } }, op] } });
        expect(refused.status, name).toBe(403);
        expect(refused.body.code, name).toBe('entity_not_allowed');
        expect(refused.body.errors[0].operationIndex, name).toBe(1);
      }
      expect(await footprint(r)).toEqual(guarded);
      expect(etagOf((await r.call('GET', '/settings')).headers)).toBe(settingsVersion);
      void makeProject;
    } finally {
      await r.close();
    }
  }, 120_000);
});

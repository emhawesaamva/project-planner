import { afterAll, describe, expect, it } from 'vitest';
import { PRODUCTION_OPERATIONS } from '../../src/registry/index.ts';
import { createTestDb, dropTestDbs } from '../support/testdb.ts';
import { AS_OWNER, buildTestApp } from '../support/test-app.ts';
import { migratedTestDb, testEntities } from '../support/test-entity.ts';
import { ITEM_TEST_OPERATIONS } from '../support/test-registry.ts';

afterAll(dropTestDbs);

describe('optimistic concurrency', () => {
  it('P01-AC-06 [api] ETag on reads, 428 without If-Match, 409 version_conflict with current, a no-op update leaves version unchanged, a child write bumps the parent version', async () => {
    const db = await migratedTestDb(await createTestDb('cc'));
    const { app, close } = await buildTestApp({ db, operations: [...PRODUCTION_OPERATIONS, ...ITEM_TEST_OPERATIONS], entities: testEntities });
    const patch = (id: string, ifMatch: string | undefined, payload: object) =>
      app.inject({ method: 'PATCH', url: `/api/v1/test/items/${id}`, headers: { ...AS_OWNER, ...(ifMatch !== undefined ? { 'if-match': ifMatch } : {}) }, payload });
    const auditCount = () => db.collection('auditLog').countDocuments();
    try {
      const created = await app.inject({ method: 'POST', url: '/api/v1/test/items', headers: AS_OWNER, payload: { title: 'one', apiSecret: 'sekret-xyz' } });
      expect(created.statusCode).toBe(201);
      const id = created.json().data.id as string;
      expect(created.headers.location).toBe(`/api/v1/test/items/${id}`);
      expect(created.headers.etag).toBe('"1"');

      // ETag on reads is the version in quotes, and the entity carries the same version (API-040)
      const read = await app.inject({ method: 'GET', url: `/api/v1/test/items/${id}`, headers: AS_OWNER });
      expect(read.statusCode).toBe(200);
      expect(read.headers.etag).toBe('"1"');
      expect(read.json().data).toMatchObject({ id, version: 1, title: 'one' });

      // 428 without If-Match, and the write did not happen
      const before = await auditCount();
      const missing = await patch(id, undefined, { title: 'two' });
      expect(missing.statusCode).toBe(428);
      expect(missing.json()).toMatchObject({ code: 'precondition_required', status: 428 });
      expect(await auditCount()).toBe(before);

      // a weak validator, `*` and an unquoted number are 422 invalid_if_match (API-043)
      for (const value of ['W/"1"', '*', '1']) {
        const bad = await patch(id, value, { title: 'two' });
        expect(bad.statusCode, value).toBe(422);
        expect(bad.json().errors[0]).toMatchObject({ source: 'header', path: 'If-Match', code: 'invalid_if_match' });
      }

      // a current If-Match writes, bumps the version once and answers the new ETag
      const ok = await patch(id, '"1"', { title: 'two' });
      expect(ok.statusCode).toBe(200);
      expect(ok.headers.etag).toBe('"2"');
      expect(ok.json()).toMatchObject({ data: { version: 2, title: 'two' }, warnings: [], changeSetId: expect.stringMatching(/^chs_/) });

      // 409 version_conflict carries the current document and the paths changed since; nothing is written
      const writes = await auditCount();
      const stale = await patch(id, '"1"', { title: 'three' });
      expect(stale.statusCode).toBe(409);
      expect(stale.headers['content-type']).toContain('application/problem+json');
      expect(stale.json()).toMatchObject({
        type: 'urn:pp:problem:version_conflict',
        code: 'version_conflict',
        status: 409,
        entityType: 'testItems',
        entityId: id,
        expectedVersion: 1,
        currentVersion: 2,
        current: { id, version: 2, title: 'two' },
        changedPaths: ['/title'],
        operationIndex: 0,
        requestId: expect.any(String),
      });
      expect(JSON.stringify(stale.json())).not.toContain('sekret');
      expect(await auditCount()).toBe(writes);
      expect((await app.inject({ method: 'GET', url: `/api/v1/test/items/${id}`, headers: AS_OWNER })).json().data.title).toBe('two');

      // a no-op update leaves the version, writes no audit record and reports no change set (DM-023)
      const noop = await patch(id, '"2"', { title: 'two' });
      expect(noop.statusCode).toBe(200);
      expect(noop.headers.etag).toBe('"2"');
      expect(noop.json()).toMatchObject({ data: { version: 2 }, changeSetId: null });
      expect(await auditCount()).toBe(writes);

      // a hidden or absent record is 404, never 409
      const absent = await patch('gol_00000000000000000000000000', '"7"', { title: 'x' });
      expect(absent.statusCode).toBe(404);

      // a child write bumps the parent: its version, an audit record flagged as a cascade, the ETag (API-045)
      const child = await app.inject({ method: 'POST', url: `/api/v1/test/items/${id}/children`, headers: AS_OWNER, payload: { title: 'kid' } });
      expect(child.statusCode).toBe(201);
      expect(child.json().data.parentVersion).toBe(3);
      expect(child.headers.etag).toBe('"3"');
      const parent = await app.inject({ method: 'GET', url: `/api/v1/test/items/${id}`, headers: AS_OWNER });
      expect(parent.json().data).toMatchObject({ version: 3, nextChildNumber: 2 });
      const cascade = await db.collection('auditLog').findOne({ entityType: 'testItems', entityId: id, versionAfter: 3 });
      expect(cascade).toMatchObject({ cascade: true, action: 'update', diff: [{ path: '/nextChildNumber', before: null, after: 2 }], changeSetId: child.json().changeSetId });
      expect(await db.collection('auditLog').findOne({ entityType: 'testChildren' })).toMatchObject({ cascade: false, action: 'create', versionAfter: 1 });
      // so a client holding the old ETag conflicts, and is told what changed
      const old = await patch(id, '"2"', { title: 'four' });
      expect(old.statusCode).toBe(409);
      expect(old.json()).toMatchObject({ currentVersion: 3, changedPaths: ['/nextChildNumber'] });

      // two writers with the same If-Match: exactly one wins, the other conflicts (no lost update, DM-024)
      const race = await Promise.all([patch(id, '"3"', { title: 'a' }), patch(id, '"3"', { title: 'b' })]);
      expect(race.map((response) => response.statusCode).sort()).toEqual([200, 409]);
      expect((await app.inject({ method: 'GET', url: `/api/v1/test/items/${id}`, headers: AS_OWNER })).json().data.version).toBe(4);
    } finally {
      await close();
    }
  });
});

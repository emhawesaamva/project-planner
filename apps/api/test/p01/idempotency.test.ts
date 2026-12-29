import { afterAll, describe, expect, it } from 'vitest';
import { PRODUCTION_OPERATIONS } from '../../src/registry/index.ts';
import { recordId } from '../../src/services/idempotency.ts';
import { createTestDb, dropTestDbs } from '../support/testdb.ts';
import { AS_OWNER, AS_TOKEN, buildTestApp } from '../support/test-app.ts';
import { migratedTestDb, testEntities } from '../support/test-entity.ts';
import { ITEM_TEST_OPERATIONS } from '../support/test-registry.ts';

afterAll(dropTestDbs);

/** The app under test runs on this fixed clock (buildTestApp), so every date the test writes is relative to it. */
const NOW = new Date('2026-12-04T15:04:05.123Z').getTime();

describe('idempotency', () => {
  it('P01-AC-07 [api] replay returns the stored response with Idempotent-Replayed, a changed payload under the same key is idempotency_key_reuse, keys are per principal, expiry via the TTL index', async () => {
    const db = await migratedTestDb(await createTestDb('idem'));
    const { app, close } = await buildTestApp({ db, operations: [...PRODUCTION_OPERATIONS, ...ITEM_TEST_OPERATIONS], entities: testEntities });
    const send = (method: 'POST' | 'PATCH', url: string, headers: Record<string, string>, payload: object) => app.inject({ method, url, headers, payload });
    const items = () => db.collection('testItems').countDocuments();
    const audits = () => db.collection('auditLog').countDocuments();
    try {
      // the acceptance of API-049: the same PATCH with the same key and If-Match twice
      const made = await send('POST', '/api/v1/test/items', AS_OWNER, { title: 'one' });
      const id = made.json().data.id as string;
      const headers = { ...AS_OWNER, 'idempotency-key': 'patch-1', 'if-match': '"1"', 'x-request-id': 'req_first_call' };
      const first = await send('PATCH', `/api/v1/test/items/${id}`, headers, { title: 'two' });
      const auditsAfterFirst = await audits();
      const second = await send('PATCH', `/api/v1/test/items/${id}`, { ...headers, 'x-request-id': 'req_second_call' }, { title: 'two' });
      expect([first.statusCode, second.statusCode]).toEqual([200, 200]);
      expect(second.body).toBe(first.body);
      expect(second.headers.etag).toBe(first.headers.etag);
      expect(first.headers['idempotent-replayed']).toBeUndefined();
      expect(second.headers['idempotent-replayed']).toBe('true');
      expect(second.headers['x-request-id']).toBe('req_second_call'); // the current request id, not the stored one
      expect(first.json().data.version).toBe(2); // the version rose once
      expect(await audits()).toBe(auditsAfterFirst); // and no second audit record
      expect(await db.collection('auditLog').countDocuments({ entityId: id, action: 'update' })).toBe(1);

      // a create is replayed too: one item, the same 201 and Location
      const createKey = { ...AS_OWNER, 'idempotency-key': 'create-1' };
      const before = await items();
      const c1 = await send('POST', '/api/v1/test/items', createKey, { title: 'only once' });
      const c2 = await send('POST', '/api/v1/test/items', createKey, { title: 'only once' });
      expect([c1.statusCode, c2.statusCode]).toEqual([201, 201]);
      expect(c2.headers.location).toBe(c1.headers.location);
      expect(c2.body).toBe(c1.body);
      expect(await items()).toBe(before + 1);

      // a changed payload under the same key is idempotency_key_reuse; so is a changed If-Match
      const reuse = await send('POST', '/api/v1/test/items', createKey, { title: 'different' });
      expect(reuse.statusCode).toBe(422);
      expect(reuse.json()).toMatchObject({ code: 'idempotency_key_reuse', status: 422 });
      const reuseMatch = await send('PATCH', `/api/v1/test/items/${id}`, { ...headers, 'if-match': '"2"' }, { title: 'two' });
      expect(reuseMatch.json().code).toBe('idempotency_key_reuse');
      expect(await items()).toBe(before + 1);

      // keys are per principal: the same string from a token is a different record (API-048, I-37)
      const viaToken = await send('POST', '/api/v1/test/items', { ...AS_TOKEN, 'idempotency-key': 'create-1' }, { title: 'only once', reason: 'created through the token' });
      expect(viaToken.statusCode).toBe(201);
      expect(viaToken.headers['idempotent-replayed']).toBeUndefined();
      expect(viaToken.json().data.id).not.toBe(c1.json().data.id);
      expect(await items()).toBe(before + 2);
      expect(await db.collection('idempotencyKeys').countDocuments({ key: 'create-1' })).toBe(2);
      expect(recordId('usr_owner', 'create-1')).not.toBe(recordId('tok_01JD5K8Q2M7R4T9W3XAB6C0DEF', 'create-1'));

      // a non-2xx outcome is not stored and releases the marker: a corrected retry with the same key executes
      const retryHeaders = { ...AS_OWNER, 'idempotency-key': 'retry-1' };
      const conflict = await send('PATCH', `/api/v1/test/items/${id}`, { ...retryHeaders, 'if-match': '"1"' }, { title: 'three' });
      expect(conflict.statusCode).toBe(409);
      expect(await db.collection('idempotencyKeys').countDocuments({ key: 'retry-1' })).toBe(0);
      const corrected = await send('PATCH', `/api/v1/test/items/${id}`, { ...retryHeaders, 'if-match': '"2"' }, { title: 'three' });
      expect(corrected.statusCode).toBe(200);
      expect(corrected.headers['idempotent-replayed']).toBeUndefined();
      const stored = await db.collection('idempotencyKeys').findOne({ key: 'retry-1' });
      expect(stored).toMatchObject({ state: 'done', status: 200, principalId: 'usr_owner', method: 'PATCH', pathTemplate: '/test/items/{itemId}', leaseUntil: null, responseBodyOmitted: false, changeSetId: corrected.json().changeSetId });
      expect(stored?.expiresAt.getTime() - stored?.createdAt.getTime()).toBe(24 * 60 * 60 * 1000);

      // a concurrent request while the first runs: unexpired lease is 409 idempotency_in_progress with Retry-After: 1
      const marker = (key: string, leaseUntil: Date, hash = 'a'.repeat(64)) => ({
        _id: recordId('usr_owner', key), principalId: 'usr_owner', key, method: 'POST', pathTemplate: '/test/items', requestHash: hash, state: 'in-progress', leaseUntil,
        status: null, responseHeaders: null, responseBody: null, responseBodyOmitted: false, changeSetId: null, entityType: null, entityId: null, createdAt: new Date(), expiresAt: new Date(Date.now() + 86_400_000), // expiry is a wall-clock instant: the TTL monitor sweeps by the server's clock (P2-SI-8)
      });
      await db.collection('idempotencyKeys').insertOne(marker('busy-1', new Date(NOW + 60_000)) as never);
      const busy = await send('POST', '/api/v1/test/items', { ...AS_OWNER, 'idempotency-key': 'busy-1' }, { title: 'busy' });
      expect(busy.statusCode).toBe(409);
      expect(busy.json().code).toBe('idempotency_in_progress');
      expect(busy.headers['retry-after']).toBe('1');
      // an expired lease is taken over
      await db.collection('idempotencyKeys').insertOne(marker('stale-1', new Date(NOW - 1000)) as never);
      const taken = await send('POST', '/api/v1/test/items', { ...AS_OWNER, 'idempotency-key': 'stale-1' }, { title: 'taken over' });
      expect(taken.statusCode).toBe(201);
      expect(await db.collection('idempotencyKeys').findOne({ key: 'stale-1' })).toMatchObject({ state: 'done' });
      // two simultaneous first requests: one executes, the other is refused as in progress or replays; one item exists
      const itemsBefore = await items();
      const pair = await Promise.all([1, 2].map(() => send('POST', '/api/v1/test/items', { ...AS_OWNER, 'idempotency-key': 'pair-1' }, { title: 'pair' })));
      expect(pair.map((response) => response.statusCode).sort()).toEqual(expect.arrayContaining([201]));
      expect(await items()).toBe(itemsBefore + 1);

      // expiry: the TTL index exists, and a record past its window no longer replays (DM-550, API-049 (6))
      const ttl = (await db.collection('idempotencyKeys').indexes()).find((index) => index.name === 'idempotencyKeys_expiresAt_ttl');
      expect(ttl).toMatchObject({ key: { expiresAt: 1 }, expireAfterSeconds: 0 });
      await db.collection('idempotencyKeys').updateOne({ key: 'create-1', principalId: 'usr_owner' }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
      const beforeExpiry = await items();
      const afterExpiry = await send('POST', '/api/v1/test/items', createKey, { title: 'only once' });
      expect(afterExpiry.statusCode).toBe(201);
      expect(afterExpiry.headers['idempotent-replayed']).toBeUndefined();
      expect(await items()).toBe(beforeExpiry + 1);

      // a malformed key is 422 invalid_idempotency_key; a GET ignores the header
      for (const key of ['', 'has space', 'x'.repeat(129), 'bad/char']) {
        const bad = await send('POST', '/api/v1/test/items', { ...AS_OWNER, 'idempotency-key': key }, { title: 'x' });
        expect(bad.statusCode, key).toBe(422);
        expect(bad.json().errors[0]).toMatchObject({ source: 'header', path: 'Idempotency-Key', code: 'invalid_idempotency_key' });
      }
      const read = await app.inject({ method: 'GET', url: `/api/v1/test/items/${id}`, headers: { ...AS_OWNER, 'idempotency-key': 'bad key' } });
      expect(read.statusCode).toBe(200);
    } finally {
      await close();
    }
  });
});

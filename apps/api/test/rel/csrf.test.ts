import { afterAll, describe, expect, it } from 'vitest';
import { PRODUCTION_OPERATIONS } from '../../src/registry/index.ts';
import { createTestDb, dropTestDbs } from '../support/testdb.ts';
import { buildTestApp } from '../support/test-app.ts';
import { migratedTestDb, testEntities } from '../support/test-entity.ts';
import { ITEM_TEST_OPERATIONS } from '../support/test-registry.ts';
import { ORIGIN, csrfOf, randomSecrets, signIn, writeHeaders } from '../support/access.ts';

afterAll(dropTestDbs);

describe('csrf in simple access mode', () => {
  it('REL-AC-07 [api] CSRF is still enforced for cookie writes including sign-in and sign-out; a bearer request needs no CSRF header and ignores the cookie', async () => {
    const { password, token } = randomSecrets();
    const db = await migratedTestDb(await createTestDb('csrf'));
    const { app, close } = await buildTestApp({ db, realAccess: true, operations: [...PRODUCTION_OPERATIONS, ...ITEM_TEST_OPERATIONS], entities: testEntities, env: { PP_APP_PASSWORD: password, PP_API_TOKEN: token } });
    try {
      // sign-in is subject to the origin and JSON checks (login CSRF, SEC-051)
      const foreign = await app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: { origin: 'https://evil.example' }, payload: { password } });
      expect([foreign.statusCode, foreign.json().code]).toEqual([403, 'csrf_failed']);
      const crossSite = await app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: { 'sec-fetch-site': 'cross-site' }, payload: { password } });
      expect(crossSite.statusCode).toBe(403);
      const form = await app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: { origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded' }, payload: `password=${password}` });
      expect([form.statusCode, form.json().code]).toEqual([403, 'csrf_failed']);
      expect(await db.collection('sessions').countDocuments()).toBe(0);

      // sign-out needs all three checks
      const { cookie } = await signIn(app, password);
      const csrf = await csrfOf(app, cookie);
      for (const headers of [{ cookie, origin: ORIGIN }, { cookie, origin: ORIGIN, 'x-pp-csrf': 'wrong' }, { cookie, 'x-pp-csrf': csrf, origin: 'https://evil.example' }]) {
        const response = await app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers, payload: {} });
        expect([response.statusCode, response.json().code]).toEqual([403, 'csrf_failed']);
      }
      expect(await db.collection('sessions').countDocuments()).toBe(1);

      // a bearer write needs no CSRF header, no Origin, and a wrong CSRF header is ignored; the cookie is ignored
      const viaToken = await app.inject({ method: 'POST', url: '/api/v1/test/items', headers: { authorization: `Bearer ${token}`, cookie, 'x-pp-csrf': 'wrong' }, payload: { title: 'bearer write', reason: 'no csrf for a bearer' } });
      expect(viaToken.statusCode).toBe(201);
      expect(await db.collection('auditLog').findOne({ entityType: 'testItems' })).toMatchObject({ channel: 'api', actor: { name: 'API token' } });
      // a bearer request with a non-JSON body is 415, not csrf_failed (SEC-054)
      const textual = await app.inject({ method: 'POST', url: '/api/v1/test/items', headers: { authorization: `Bearer ${token}`, 'content-type': 'text/plain' }, payload: 'x' });
      expect(textual.statusCode).toBe(415);
      // and the genuine sign-out passes
      expect((await app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: writeHeaders(cookie, csrf), payload: {} })).statusCode).toBe(204);
    } finally {
      await close();
    }
  });
});

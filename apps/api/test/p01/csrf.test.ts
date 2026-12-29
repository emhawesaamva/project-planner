import { afterAll, describe, expect, it } from 'vitest';
import { PRODUCTION_OPERATIONS } from '../../src/registry/index.ts';
import { lintRegistry } from '../../src/registry/lint.ts';
import { createTestDb, dropTestDbs } from '../support/testdb.ts';
import { buildTestApp } from '../support/test-app.ts';
import { migratedTestDb, testEntities } from '../support/test-entity.ts';
import { ITEM_TEST_OPERATIONS } from '../support/test-registry.ts';
import { ORIGIN, csrfOf, randomSecrets, signIn, writeHeaders } from '../support/access.ts';

afterAll(dropTestDbs);

describe('csrf', () => {
  it('P01-AC-19 [api] CSRF matrix: missing or wrong X-PP-CSRF, foreign Origin, Sec-Fetch-Site cross-site, GET with side effects, bearer present so the cookie is ignored, a credential in the query string is rejected', async () => {
    const { password, token } = randomSecrets();
    const db = await migratedTestDb(await createTestDb('csrf'));
    const { app, close } = await buildTestApp({ db, realAccess: true, operations: [...PRODUCTION_OPERATIONS, ...ITEM_TEST_OPERATIONS], entities: testEntities, env: { PP_APP_PASSWORD: password, PP_API_TOKEN: token } });
    const items = () => db.collection('testItems').countDocuments();
    try {
      const { cookie } = await signIn(app, password);
      const csrf = await csrfOf(app, cookie);
      const write = (headers: Record<string, string>, payload: unknown = { title: 'csrf probe' }) => app.inject({ method: 'POST', url: '/api/v1/test/items', headers, payload: payload as object });
      const refused = async (headers: Record<string, string>, label: string) => {
        const response = await write(headers);
        expect([response.statusCode, response.json().code], label).toEqual([403, 'csrf_failed']);
      };
      await refused({ cookie, origin: ORIGIN }, 'missing X-PP-CSRF');
      await refused({ cookie, origin: ORIGIN, 'x-pp-csrf': 'wrong' }, 'wrong X-PP-CSRF');
      await refused({ cookie, origin: ORIGIN, 'x-pp-csrf': `${csrf.slice(0, -1)}${csrf.endsWith('A') ? 'B' : 'A'}` }, 'one character off');
      await refused({ cookie, 'x-pp-csrf': csrf, origin: 'https://evil.example' }, 'foreign Origin');
      await refused({ cookie, 'x-pp-csrf': csrf, origin: 'null' }, 'Origin null');
      await refused({ cookie, 'x-pp-csrf': csrf, 'sec-fetch-site': 'cross-site' }, 'Sec-Fetch-Site cross-site');
      await refused({ cookie, 'x-pp-csrf': csrf, 'sec-fetch-site': 'same-site' }, 'Sec-Fetch-Site same-site');
      await refused({ cookie, 'x-pp-csrf': csrf }, 'neither Origin nor Sec-Fetch-Site');
      // the check precedes body parsing: a form post is csrf_failed, not 415
      const form = await app.inject({ method: 'POST', url: '/api/v1/test/items', headers: { ...writeHeaders(cookie, csrf), 'content-type': 'application/x-www-form-urlencoded' }, payload: 'title=x' });
      expect([form.statusCode, form.json().code]).toEqual([403, 'csrf_failed']);
      expect(await items()).toBe(0);

      // the passing forms
      expect((await write(writeHeaders(cookie, csrf))).statusCode).toBe(201);
      expect((await write({ cookie, 'x-pp-csrf': csrf, 'sec-fetch-site': 'same-origin' })).statusCode).toBe(201);
      expect((await write({ cookie, 'x-pp-csrf': csrf, 'sec-fetch-site': 'none' })).statusCode).toBe(201);
      expect(await items()).toBe(3);

      // a CSRF token is bound to its session: another session's value is refused
      const other = await signIn(app, password);
      await refused({ cookie, origin: ORIGIN, 'x-pp-csrf': await csrfOf(app, other.cookie) }, "another session's token");

      // GET never changes state, and needs no CSRF header (SEC-052)
      expect(lintRegistry(PRODUCTION_OPERATIONS)).toEqual([]);
      expect(PRODUCTION_OPERATIONS.filter((operation) => operation.rest.method === 'GET' && operation.mutating)).toEqual([]);
      const rows = await db.collection('sessions').find({}).toArray();
      expect((await app.inject({ method: 'GET', url: '/api/v1/auth/session', headers: { cookie } })).statusCode).toBe(200);
      expect(await db.collection('sessions').find({}).toArray()).toEqual(rows);

      // a bearer value present: the cookie is ignored; an invalid bearer is 401 even with a valid cookie (SEC-053)
      const withBearer = await write({ cookie, authorization: `Bearer ${token}`, 'x-pp-csrf': 'wrong', origin: 'https://evil.example' });
      expect(withBearer.statusCode).toBe(422); // authenticated as the token and no reason: the token path, not the cookie path
      expect(withBearer.json().code).not.toBe('csrf_failed');
      const badBearer = await write({ cookie, authorization: 'Bearer nope', 'x-pp-csrf': csrf, origin: ORIGIN });
      expect([badBearer.statusCode, badBearer.json().code]).toEqual([401, 'invalid_token']);

      // no credential in a query string, whichever the route
      for (const query of [`token=${token}`, `session=${cookie.split('=')[1]}`, `access_token=${token}`, `password=${password}`]) {
        const response = await app.inject({ method: 'GET', url: `/api/v1/version?${query}`, headers: { cookie } });
        expect(response.statusCode, query.slice(0, 8)).toBe(401);
      }
    } finally {
      await close();
    }
  });
});

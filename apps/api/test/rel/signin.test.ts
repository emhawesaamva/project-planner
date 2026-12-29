import { afterAll, describe, expect, it } from 'vitest';
import { secretEquals } from '../../src/services/auth/crypto.ts';
import { createTestDb, dropTestDbs } from '../support/testdb.ts';
import { buildTestApp } from '../support/test-app.ts';
import { migratedTestDb } from '../support/test-entity.ts';
import { DAY_MS, ORIGIN, TestClock, csrfOf, randomSecrets, signIn, writeHeaders } from '../support/access.ts';

afterAll(dropTestDbs);

describe('sign-in', () => {
  it('REL-AC-01 [api] auth.login with the password is 204, sets the session cookie, creates one sessions row, and auth.session then reports usr_owner', async () => {
    const { password } = randomSecrets();
    const db = await migratedTestDb(await createTestDb('signin'));
    const { app, close } = await buildTestApp({ db, realAccess: true, env: { PP_APP_PASSWORD: password } });
    try {
      const anonymous = await app.inject({ method: 'GET', url: '/api/v1/auth/session' });
      expect(anonymous.json()).toEqual({ data: { authenticated: false } });

      const result = await signIn(app, password);
      expect(result.statusCode).toBe(204);
      // development over http: the unprefixed name, HttpOnly, SameSite=Lax, no Secure, Max-Age of the 30-day session lifetime (SEC-021, OWN-D2)
      expect(result.setCookie).toMatch(/^pp_session=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000$/);
      expect(await db.collection('sessions').countDocuments()).toBe(1);
      const row = await db.collection('sessions').findOne({});
      expect(row).toMatchObject({ purpose: 'session', userId: 'usr_owner', amr: ['pwd'] });
      expect(String(row?._id)).toMatch(/^[0-9a-f]{64}$/); // only the SHA-256 of the cookie value is stored
      expect(result.setCookie).not.toContain(String(row?._id));

      const session = await app.inject({ method: 'GET', url: '/api/v1/auth/session', headers: { cookie: result.cookie } });
      const body = session.json() as { data: { authenticated: boolean; user: { id: string; role: string; name: string }; csrf: string } };
      expect(body.data).toMatchObject({ authenticated: true, user: { id: 'usr_owner', role: 'owner', name: 'Owner' } });
      expect(body.data.csrf).toMatch(/^[A-Za-z0-9_-]{43}$/);
      // sign-in is audited as a sessions event of the owner, channel ui (SEC-411)
      expect(await db.collection('auditLog').findOne({ entityType: 'sessions' })).toMatchObject({ action: 'create', entityId: 'usr_owner', channel: 'ui', actor: { userId: 'usr_owner' }, diff: [] });
    } finally {
      await close();
    }

    // outside development (https base URL) the cookie is __Host- prefixed and Secure
    const secure = await buildTestApp({ db: await migratedTestDb(await createTestDb('signin')), realAccess: true, env: { PP_APP_PASSWORD: password, PP_PUBLIC_BASE_URL: 'https://pp.example.test' } });
    try {
      const result = await signIn(secure.app, password, { origin: 'https://pp.example.test', host: 'pp.example.test' });
      expect(result.statusCode).toBe(204);
      expect(result.setCookie).toMatch(/^__Host-pp_session=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000; Secure$/);
      expect(result.setCookie).not.toMatch(/Domain|Expires/);
    } finally {
      await secure.close();
    }
  });

  it('REL-AC-02 [api] a wrong, empty or over-long password is 401 invalid_credentials with an identical body and no cookie; the comparison runs for every attempt', async () => {
    const { password, token } = randomSecrets();
    let comparisons = 0;
    const compare = (candidate: string, configured: string): boolean => {
      comparisons += 1;
      return secretEquals(candidate, configured);
    };
    const db = await migratedTestDb(await createTestDb('signin'));
    const { app, close } = await buildTestApp({ db, realAccess: true, compare, env: { PP_APP_PASSWORD: password, PP_API_TOKEN: token } });
    const attempt = (candidate: string) =>
      app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: { origin: ORIGIN, 'x-request-id': 'req_identical_body' }, payload: { password: candidate } });
    try {
      const bodies: string[] = [];
      for (const candidate of ['not-the-password', '', 'x'.repeat(20_000), `${password}x`, password.slice(0, -1)]) {
        const before = comparisons;
        const response = await attempt(candidate);
        expect(response.statusCode, candidate.slice(0, 20)).toBe(401);
        expect(response.json()).toMatchObject({ code: 'invalid_credentials', status: 401, detail: 'Password is incorrect.' });
        expect(response.headers['set-cookie']).toBeUndefined();
        expect(comparisons - before, 'one comparison per attempt').toBe(1);
        bodies.push(response.body);
      }
      expect(new Set(bodies).size).toBe(1);
      expect(await db.collection('sessions').countDocuments()).toBe(0);
    } finally {
      await close();
    }
    // with no password configured the comparison still runs and every sign-in fails
    comparisons = 0;
    const unset = await buildTestApp({ db: await migratedTestDb(await createTestDb('signin')), realAccess: true, compare, env: {} });
    try {
      const response = await unset.app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: { origin: ORIGIN }, payload: { password: 'anything-at-all' } });
      expect(response.statusCode).toBe(401);
      expect(comparisons).toBe(1);
    } finally {
      await unset.close();
    }
  });

  it('REL-AC-03 [api] the 11th failure from one IP in 15 minutes is 429 with Retry-After until 15 minutes pass, another IP is unaffected, and the 301st request in a minute is 429', async () => {
    const { password } = randomSecrets();
    const clock = new TestClock();
    const { app, close } = await buildTestApp({ db: await migratedTestDb(await createTestDb('signin')), realAccess: true, clock, env: { PP_APP_PASSWORD: password } });
    const login = (candidate: string, remoteAddress: string) =>
      app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: { origin: ORIGIN }, payload: { password: candidate }, remoteAddress });
    try {
      for (let index = 1; index <= 10; index += 1) {
        clock.advance(1000);
        expect((await login('wrong-password', '10.0.0.1')).statusCode, `failure ${index}`).toBe(401);
      }
      const eleventh = await login('wrong-password', '10.0.0.1');
      expect(eleventh.statusCode).toBe(429);
      expect(eleventh.json()).toMatchObject({ code: 'rate_limited', status: 429 });
      expect(Number(eleventh.headers['retry-after'])).toBeGreaterThan(0);
      expect(Number(eleventh.headers['retry-after'])).toBeLessThanOrEqual(900);
      // a correct password is refused too while blocked
      expect((await login(password, '10.0.0.1')).statusCode).toBe(429);
      // another address is unaffected
      expect((await login(password, '10.0.0.2')).statusCode).toBe(204);
      clock.advance(14 * 60_000);
      expect((await login(password, '10.0.0.1')).statusCode).toBe(429);
      clock.advance(60_000);
      expect((await login(password, '10.0.0.1')).statusCode).toBe(204);

      // the global limit: 300 requests per minute per address across /api, the 301st is 429
      const probe = () => app.inject({ method: 'GET', url: '/api/v1/auth/session', remoteAddress: '10.0.0.9' });
      for (let index = 1; index <= 300; index += 1) {
        const response = await probe();
        if (response.statusCode !== 200) throw new Error(`request ${index} answered ${response.statusCode}`);
        if (index === 300) expect(response.headers['x-ratelimit-remaining']).toBe('0');
      }
      const limited = await probe();
      expect(limited.statusCode).toBe(429);
      expect(limited.json()).toMatchObject({ code: 'rate_limited' });
      expect(Number(limited.headers['retry-after'])).toBeGreaterThanOrEqual(1);
      expect(limited.headers['x-ratelimit-limit']).toBe('300');
      // the window rolls
      clock.advance(61_000);
      expect((await probe()).statusCode).toBe(200);
    } finally {
      await close();
    }
  });

  it('REL-AC-04 [api] a session is valid after 29 days and invalid after 30, is not extended by use, and auth.logout deletes the row, clears the cookie and the old cookie is 401', async () => {
    const { password } = randomSecrets();
    const clock = new TestClock();
    const db = await migratedTestDb(await createTestDb('signin'));
    const { app, close } = await buildTestApp({ db, realAccess: true, clock, env: { PP_APP_PASSWORD: password } });
    const version = (cookie: string) => app.inject({ method: 'GET', url: '/api/v1/version', headers: { cookie } });
    try {
      const first = await signIn(app, password);
      const row = await db.collection('sessions').findOne({});
      expect(row?.absoluteExpiresAt.getTime() - row?.createdAt.getTime()).toBe(30 * DAY_MS);
      clock.advance(29 * DAY_MS);
      expect((await version(first.cookie)).statusCode).toBe(200);
      expect(await db.collection('sessions').findOne({})).toEqual(row); // use changed nothing: no extension
      clock.advance(DAY_MS);
      expect((await version(first.cookie)).statusCode).toBe(401);

      // sign-out
      const second = await signIn(app, password);
      const csrf = await csrfOf(app, second.cookie);
      expect((await version(second.cookie)).statusCode).toBe(200);
      expect(await db.collection('sessions').countDocuments({ _id: { $ne: row?._id } })).toBe(1);
      const out = await app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: writeHeaders(second.cookie, csrf), payload: {} });
      expect(out.statusCode).toBe(204);
      expect(String(out.headers['set-cookie'])).toMatch(/^pp_session=; .*Max-Age=0/);
      expect(await db.collection('sessions').countDocuments({ _id: { $ne: row?._id } })).toBe(0);
      expect((await version(second.cookie)).statusCode).toBe(401);
      expect(await db.collection('auditLog').countDocuments({ entityType: 'sessions', action: 'delete', entityId: 'usr_owner' })).toBe(1);
    } finally {
      await close();
    }
  });
});

// OWN-D158 (owner decision OWN-D155, "a password change ends sessions"). The web password is set in one place only, the
// environment of the process (`PP_APP_PASSWORD`), and changes with a restart: there is no screen and no command that
// changes it. So "a restart with another password" is the change, and each app below is one start of the process on the
// same database.
import { createHash, randomBytes } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { createTestDb, dropTestDbs } from '../support/testdb.ts';
import { buildTestApp } from '../support/test-app.ts';
import { migratedTestDb } from '../support/test-entity.ts';
import { TestClock, csrfOf, randomSecrets, signIn, writeHeaders } from '../support/access.ts';

afterAll(dropTestDbs);

describe('a password change ends sessions', () => {
  it('OWN-D158-AC-04 [api] SEC-020: a session lives only under the password it was made with: after a restart with another password every cookie of before is 401 and the new password signs in; a restart with the same password, or with another session secret, keeps the session; the API token is no session and still answers; nothing derived from the password is stored', async () => {
    const { password, token } = randomSecrets();
    const changed = randomSecrets().password;
    const db = await migratedTestDb(await createTestDb('sesspw'));
    const clock = new TestClock();
    const start = (appPassword: string, extra: Record<string, string> = {}) => buildTestApp({ db, realAccess: true, clock, env: { PP_APP_PASSWORD: appPassword, PP_API_TOKEN: token, ...extra } });
    const bearer = { authorization: `Bearer ${token}` };

    // the first start: two browsers sign in
    const first = await start(password);
    const laptop = await signIn(first.app, password);
    const phone = await signIn(first.app, password);
    const version = (app: typeof first.app, headers: Record<string, string>) => app.inject({ method: 'GET', url: '/api/v1/version', headers });
    expect([(await version(first.app, { cookie: laptop.cookie })).statusCode, (await version(first.app, { cookie: phone.cookie })).statusCode]).toEqual([200, 200]);
    const rows = await db.collection('sessions').find({}).toArray();
    expect(rows).toHaveLength(2);
    // what is stored: no cookie value, no plain digest of one, and nothing that is a digest of the password
    const cookieValue = laptop.cookie.split('=')[1] ?? '';
    const stored = JSON.stringify(rows);
    expect(stored.includes(cookieValue)).toBe(false);
    expect(stored.includes(createHash('sha256').update(cookieValue).digest('hex'))).toBe(false);
    for (const guess of [password, `set\u0000${password}`, `pp-session-credential\u0000set\u0000${password}`]) expect(stored.includes(createHash('sha256').update(guess).digest('hex'))).toBe(false);
    for (const row of rows) expect(Object.keys(row).sort()).toEqual(['_id', 'absoluteExpiresAt', 'amr', 'createdAt', 'idleExpiresAt', 'ipPrefix', 'lastSeenAt', 'purpose', 'reauthAt', 'revokedAt', 'ua', 'userId', 'version'].filter((key) => key in row));
    await first.close();

    // a restart that changes nothing keeps both sessions (a deploy does not sign the owner out)
    const same = await start(password);
    expect((await version(same.app, { cookie: laptop.cookie })).statusCode).toBe(200);
    await same.close();
    // so does a restart with another session secret: the CSRF token is another one, the session is the same (OPS-004)
    const rotated = await start(password, { PP_SESSION_SECRET: randomBytes(48).toString('base64') });
    expect((await version(rotated.app, { cookie: laptop.cookie })).statusCode).toBe(200);
    const csrf = await csrfOf(rotated.app, laptop.cookie);
    expect(csrf).toMatch(/^[A-Za-z0-9_-]{43}$/);
    await rotated.close();

    // the password is changed: every session of before is ended, on every device
    const after = await start(changed);
    for (const cookie of [laptop.cookie, phone.cookie]) {
      const refused = await version(after.app, { cookie });
      expect([refused.statusCode, (refused.json() as { code: string }).code]).toEqual([401, 'unauthenticated']);
      expect(((await after.app.inject({ method: 'GET', url: '/api/v1/auth/session', headers: { cookie } })).json() as { data: { authenticated: boolean } }).data.authenticated).toBe(false);
      // a write with the old cookie and its old CSRF token is refused before anything runs
      expect((await after.app.inject({ method: 'PATCH', url: '/api/v1/users/me/preferences', headers: writeHeaders(cookie, csrf), payload: {} })).statusCode).toBe(401);
    }
    // the old password signs nobody in, the new one does, and its session works
    expect((await signIn(after.app, password)).statusCode).toBe(401);
    const fresh = await signIn(after.app, changed);
    expect(fresh.statusCode).toBe(204);
    expect((await version(after.app, { cookie: fresh.cookie })).statusCode).toBe(200);
    // the token is no session: the connector is not signed out by a password change
    expect((await version(after.app, bearer)).statusCode).toBe(200);
    // the rows of the ended sessions are not read, and leave with their expiry (the TTL index); no request deleted or changed them
    expect(await db.collection('sessions').countDocuments()).toBe(3);
    await after.close();

    // changed back: the sessions of the first password are sessions of that password again only while they have not expired
    const back = await start(password);
    expect((await version(back.app, { cookie: fresh.cookie })).statusCode).toBe(401);
    expect((await version(back.app, { cookie: laptop.cookie })).statusCode).toBe(200);
    clock.advance(30 * 24 * 60 * 60 * 1000);
    expect((await version(back.app, { cookie: laptop.cookie })).statusCode).toBe(401);
    await back.close();
  });

  it('OWN-D158-AC-05 [api] a session row made before this build (its id is the digest of the cookie value alone) is no session: the owner signs in once more after the upgrade, and the password that worked before still works', async () => {
    const { password } = randomSecrets();
    const db = await migratedTestDb(await createTestDb('sesslegacy'));
    const { app, close } = await buildTestApp({ db, realAccess: true, env: { PP_APP_PASSWORD: password } });
    try {
      const made = await signIn(app, password);
      const row = await db.collection('sessions').findOne({});
      const oldValue = randomBytes(32).toString('base64url');
      await db.collection('sessions').insertOne({ ...row, _id: createHash('sha256').update(oldValue).digest('hex') } as never);
      const refused = await app.inject({ method: 'GET', url: '/api/v1/version', headers: { cookie: `pp_session=${oldValue}` } });
      expect(refused.statusCode).toBe(401);
      expect((await app.inject({ method: 'GET', url: '/api/v1/version', headers: { cookie: made.cookie } })).statusCode).toBe(200);
    } finally {
      await close();
    }
  });
});

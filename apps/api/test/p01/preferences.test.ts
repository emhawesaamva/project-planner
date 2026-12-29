import { afterAll, describe, expect, it } from 'vitest';
import { createTestDb, dropTestDbs } from '../support/testdb.ts';
import { buildTestApp } from '../support/test-app.ts';
import { migratedTestDb } from '../support/test-entity.ts';
import { TestClock, csrfOf, randomSecrets, signIn, writeHeaders } from '../support/access.ts';

afterAll(dropTestDbs);

describe('preferences', () => {
  it('P01-AC-23 [api] preferences: at most 16 KiB, merge semantics, no version, no audit, no feed record, one write per second', async () => {
    const { password, token } = randomSecrets();
    const clock = new TestClock();
    const db = await migratedTestDb(await createTestDb('prefs'));
    const { app, close } = await buildTestApp({ db, realAccess: true, clock, env: { PP_APP_PASSWORD: password, PP_API_TOKEN: token } });
    try {
      const { cookie } = await signIn(app, password);
      const csrf = await csrfOf(app, cookie);
      const headers = writeHeaders(cookie, csrf);
      const read = async () => (await app.inject({ method: 'GET', url: '/api/v1/users/me/preferences', headers: { cookie } })).json().data.preferences as Record<string, unknown>;
      const patch = (preferences: Record<string, unknown>) => app.inject({ method: 'PATCH', url: '/api/v1/users/me/preferences', headers, payload: { preferences } });
      const counts = async () => [await db.collection('auditLog').countDocuments(), await db.collection('changeFeed').countDocuments(), await db.collection('changeSets').countDocuments()];
      const before = await db.collection('users').findOne({ _id: 'usr_owner' as never });
      const countsBefore = await counts();

      expect(await read()).toEqual({});
      const first = await patch({ startPage: 'roadmap', zoom: { level: 3 }, keep: 1 });
      expect(first.statusCode).toBe(200);
      expect(first.json().data.preferences).toEqual({ startPage: 'roadmap', zoom: { level: 3 }, keep: 1 });

      // merge: a top-level key replaces (nested objects are replaced, not merged); null removes; other keys stay
      clock.advance(1000);
      const second = await patch({ zoom: { other: true }, keep: null, added: 'x' });
      expect(second.json().data.preferences).toEqual({ startPage: 'roadmap', zoom: { other: true }, added: 'x' });
      expect(await read()).toEqual({ startPage: 'roadmap', zoom: { other: true }, added: 'x' });

      // no version bump, no audit, no change set, no feed record
      const after = await db.collection('users').findOne({ _id: 'usr_owner' as never });
      expect(after?.version).toBe(before?.version);
      expect(after?.updatedAt).toEqual(before?.updatedAt);
      expect(await counts()).toEqual(countsBefore);

      // one write per second
      const tooSoon = await patch({ a: 1 });
      expect([tooSoon.statusCode, tooSoon.json().code]).toEqual([429, 'rate_limited']);
      expect(tooSoon.headers['retry-after']).toBe('1');
      clock.advance(1000);
      expect((await patch({ a: 1 })).statusCode).toBe(200);

      // limits: 16 KiB serialised after the merge; keys of at most 64 characters, no `$` prefix, no dot
      clock.advance(1000);
      const huge = await patch({ big: 'x'.repeat(16 * 1024) });
      expect([huge.statusCode, huge.json().code]).toEqual([422, 'validation']);
      clock.advance(1000);
      expect((await patch({ big: 'x'.repeat(16 * 1024 - 400) })).statusCode).toBe(200);
      for (const key of ['$set', 'a.b', 'k'.repeat(65), '']) {
        clock.advance(1000);
        const response = await patch({ [key]: 1 });
        expect(response.statusCode, key.slice(0, 8)).toBe(422);
      }
      clock.advance(1000);
      expect((await patch({ k: 'k'.repeat(64).length })).statusCode).toBe(200);
      // an unknown member of the body is a validation error
      clock.advance(1000);
      expect((await app.inject({ method: 'PATCH', url: '/api/v1/users/me/preferences', headers, payload: { preferences: {}, extra: 1 } })).statusCode).toBe(422);

      // the token reads preferences but cannot write them (session only, API-017)
      const viaToken = await app.inject({ method: 'GET', url: '/api/v1/users/me/preferences', headers: { authorization: `Bearer ${token}` } });
      expect(viaToken.statusCode).toBe(200);
      const writeViaToken = await app.inject({ method: 'PATCH', url: '/api/v1/users/me/preferences', headers: { authorization: `Bearer ${token}` }, payload: { preferences: { a: 1 } } });
      expect([writeViaToken.statusCode, writeViaToken.json().code]).toEqual([403, 'session_required']);
      expect((await app.inject({ method: 'GET', url: '/api/v1/users/me/preferences' })).statusCode).toBe(401);
    } finally {
      await close();
    }
  });
});

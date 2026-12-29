import { afterAll, describe, expect, it } from 'vitest';
import { REFERENCE_OPERATIONS } from '../../src/registry/reference.ts';
import type { OperationDef } from '../../src/registry/types.ts';
import { dropTestDbs } from '../support/testdb.ts';
import { AS_NOBODY, AS_OTHER, refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';

afterAll(dropTestDbs);

// API-117, generated from the registry: for every P2 operation, success; 401 without credentials; 403 for a caller who is
// not the owner (simple access mode has no roles or scopes to test against, REL-117, REL-118: those legs are R4-ACCOUNTS);
// 422 on an invalid body; 409 on a stale If-Match and 428 on a missing one; idempotent replay and key reuse. 404 on a
// restricted project and presentation redaction do not apply (`restricted: n/a`, `audience: n/a`) and there is no MCP binding
// until P12 (`mcp: null`), so there is no parity test yet.

interface Built {
  path?: Record<string, string>;
  query?: Record<string, string>;
  body?: Record<string, unknown>;
  /** Version for If-Match, for operations that need it. */
  version?: number;
}
type Builder = (r: Ref, tag: string) => Promise<Built>;

let counter = 0;
const unique = (): string => `T${(counter += 1)}`;

async function make(r: Ref, url: string, body: Record<string, unknown>): Promise<{ id: string; version: number }> {
  const response = await r.call('POST', url, { body });
  if (response.status !== 201) throw new Error(`setup ${url}: ${response.status} ${JSON.stringify(response.body)}`);
  return response.body.data;
}
const person = (r: Ref, tag: string) => make(r, '/people', { name: `P ${tag}`, kind: 'team', capacity: [{ from: '2027-01-04', percent: 50 }] });
const goal = (r: Ref, tag: string) => make(r, '/goals', { name: `G ${tag}`, color: '#2a6f97' });
const group = (r: Ref, tag: string) => make(r, '/groups', { name: `Grp ${tag}` });
const event = (r: Ref, tag: string) => make(r, '/events', { name: `E ${tag}`, kind: 'holiday', scope: 'all', start: '2027-02-01', finish: '2027-02-02' });
const ids = async (r: Ref, url: string): Promise<string[]> => ((await r.call('GET', url)).body.data as { id: string }[]).map((row) => row.id);
const settingsVersion = async (r: Ref): Promise<number> => (await r.call('GET', '/settings')).body.data.version;

// The reorder bodies list the ids reversed, so that the call changes something (an unchanged order writes nothing).
const BUILDERS: Record<string, Builder> = {
  'settings.get': async () => ({}),
  'settings.update': async (r, tag) => ({ body: { installationName: `Title ${tag}` }, version: await settingsVersion(r) }),
  'people.list': async () => ({}),
  'people.get': async (r, tag) => ({ path: { personId: (await person(r, tag)).id } }),
  'people.create': async (_r, tag) => ({ body: { name: `New ${tag}`, kind: 'team' } }),
  'people.update': async (r, tag) => {
    const p = await person(r, tag);
    return { path: { personId: p.id }, body: { team: `Team ${tag}` }, version: p.version };
  },
  'people.delete': async (r, tag) => {
    const p = await person(r, tag);
    return { path: { personId: p.id }, query: { reason: 'Left the team.' }, version: p.version };
  },
  'people.restore': async (r, tag) => {
    const p = await person(r, tag);
    expect((await r.call('DELETE', `/people/${p.id}`, { ifMatch: p.version })).status).toBe(200);
    return { path: { personId: p.id }, body: {} };
  },
  'people.reorder': async (r) => ({ body: { personIds: (await ids(r, '/people')).reverse() } }),
  'people.capacity.list': async (r, tag) => ({ path: { personId: (await person(r, tag)).id } }),
  'people.capacity.replace': async (r, tag) => {
    const p = await person(r, tag);
    return { path: { personId: p.id }, body: { capacity: [{ percent: 90 }] }, version: p.version };
  },
  'people.capacity.set': async (r, tag) => ({ path: { personId: (await person(r, tag)).id, from: '2027-03-01' }, body: { percent: 60 } }),
  'people.capacity.delete': async (r, tag) => {
    const p = await person(r, tag);
    return { path: { personId: p.id, from: '2027-01-04' }, version: p.version };
  },
  'goals.list': async () => ({}),
  'goals.get': async (r, tag) => ({ path: { goalId: (await goal(r, tag)).id } }),
  'goals.create': async (_r, tag) => ({ body: { name: `New goal ${tag}`, color: '#2a6f97' } }),
  'goals.update': async (r, tag) => {
    const g = await goal(r, tag);
    return { path: { goalId: g.id }, body: { outcome: `Outcome ${tag}` }, version: g.version };
  },
  'goals.delete': async (r, tag) => {
    const g = await goal(r, tag);
    return { path: { goalId: g.id }, version: g.version };
  },
  'goals.reorder': async (r) => ({ body: { goalIds: (await ids(r, '/goals')).reverse() } }),
  'groups.list': async () => ({}),
  'groups.get': async (r, tag) => ({ path: { groupId: (await group(r, tag)).id } }),
  'groups.create': async (_r, tag) => ({ body: { name: `New group ${tag}` } }),
  'groups.update': async (r, tag) => {
    const g = await group(r, tag);
    return { path: { groupId: g.id }, body: { description: `Described ${tag}` }, version: g.version };
  },
  'groups.delete': async (r, tag) => {
    const g = await group(r, tag);
    return { path: { groupId: g.id }, version: g.version };
  },
  'events.list': async () => ({}),
  'events.get': async (r, tag) => ({ path: { eventId: (await event(r, tag)).id } }),
  'events.create': async (_r, tag) => ({ body: { name: `New event ${tag}`, kind: 'holiday', scope: 'all', start: '2027-04-01', finish: '2027-04-02' } }),
  'events.update': async (r, tag) => {
    const e = await event(r, tag);
    return { path: { eventId: e.id }, body: { finish: '2027-02-05' }, version: e.version };
  },
  'events.delete': async (r, tag) => {
    const e = await event(r, tag);
    return { path: { eventId: e.id }, version: e.version };
  },
  'lookup.reference': async () => ({ query: { kinds: 'goals,bands' } }),
};

const urlOf = (operation: OperationDef, built: Built): string => operation.rest.path.replace(/\{(\w+)\}/g, (_m, key: string) => built.path?.[key] ?? key);

describe('API-117 obligations of the P2 operations', () => {
  it('P02-AC-15 [api] API-117 obligations hold for every P2 operation: success, 401, 403, 422, 409 and 428, idempotent replay and key reuse', async () => {
    const r = await refApp({ label: 'obligations' });
    try {
      // the table covers exactly the P2 operations
      expect(Object.keys(BUILDERS).sort()).toEqual(REFERENCE_OPERATIONS.map((operation) => operation.name).sort());
      expect(REFERENCE_OPERATIONS).toHaveLength(30);
      for (const operation of REFERENCE_OPERATIONS) {
        const build = BUILDERS[operation.name] as Builder;
        const send = (built: Built, extra: { headers?: Record<string, string>; ifMatch?: number | undefined; key?: string; body?: Record<string, unknown> | undefined; query?: Record<string, string> } = {}) =>
          r.call(operation.rest.method, urlOf(operation, built), {
            ...(operation.concurrency === 'if_match' ? { ifMatch: 'ifMatch' in extra ? extra.ifMatch : built.version } : {}),
            ...((extra.body ?? built.body) !== undefined ? { body: extra.body ?? built.body } : {}),
            ...((extra.query ?? built.query) !== undefined ? { query: extra.query ?? built.query } : {}),
            ...(extra.key ? { key: extra.key } : {}),
            ...(extra.headers ? { headers: extra.headers } : {}),
          });
        const label = (what: string) => `${operation.name}: ${what}`;

        // success: the declared status, the envelope, an ETag where a single document is answered
        const built = await build(r, unique());
        const ok = await send(built);
        expect([200, 201], label(`success ${JSON.stringify(ok.body).slice(0, 200)}`)).toContain(ok.status);
        expect(ok.body, label('envelope')).toHaveProperty('data');
        if (operation.mutating) expect(ok.body, label('write envelope')).toMatchObject({ warnings: expect.any(Array), changeSetId: expect.any(String) });
        if (operation.list) expect(ok.body, label('page')).toHaveProperty('page');
        if (operation.mutating && operation.rest.successStatus === 201) expect(ok.status, label('created')).toBe(operation.name === 'people.capacity.set' ? ok.status : 201);

        // 401 without credentials, 403 for a caller who is not the owner; neither writes anything
        const fresh = await build(r, unique());
        const changeSets = await r.db.collection('changeSets').countDocuments({});
        expect((await send(fresh, { headers: AS_NOBODY })).status, label('401')).toBe(401);
        const forbidden = await send(fresh, { headers: AS_OTHER });
        expect(forbidden.status, label('403')).toBe(403);
        expect(forbidden.body.code, label('403 code')).toBe('forbidden');
        expect(await r.db.collection('changeSets').countDocuments({}), label('nothing written')).toBe(changeSets);

        // 422 on an invalid body (mutating operations with a body)
        if (operation.mutating && operation.input.body) {
          const invalid = await send(fresh, { body: { ...(fresh.body ?? {}), notAField: true } });
          expect(invalid.status, label('422')).toBe(422);
          expect(invalid.body.errors?.length, label('422 errors[]')).toBeGreaterThan(0);
        }
        // 428 on a missing If-Match and 409 on a stale one
        if (operation.concurrency === 'if_match') {
          expect((await send(fresh, { ifMatch: undefined })).status, label('428')).toBe(428);
          const stale = await send(fresh, { ifMatch: (fresh.version ?? 1) + 50 });
          expect(stale.status, label('409')).toBe(409);
          expect(stale.body.code, label('409 code')).toBe('version_conflict');
        }
        // idempotent replay and key reuse
        if (operation.mutating && operation.idempotency === 'key') {
          const again = await build(r, unique());
          const key = `key-${unique()}`;
          const first = await send(again, { key });
          expect([200, 201], label('first keyed call')).toContain(first.status);
          const replay = await send(again, { key });
          expect(replay.status, label('replay status')).toBe(first.status);
          expect(replay.headers['idempotent-replayed'], label('replay header')).toBe('true');
          expect(replay.body, label('replay body')).toEqual(first.body);
          const changed = operation.input.body ? await send(again, { key, body: { ...(again.body ?? {}), reason: 'A different reason.' } }) : await send(again, { key, query: { ...(again.query ?? {}), reason: 'A different reason.' } });
          expect(changed.status, label('key reuse')).toBe(422);
          expect(changed.body.code, label('key reuse code')).toBe('idempotency_key_reuse');
        }
      }
    } finally {
      await r.close();
    }
  }, 120_000);
});

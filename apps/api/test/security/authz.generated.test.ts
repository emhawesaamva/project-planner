// SEC-130, SEC-131, SEC-132, SEC-134, SEC-135 with the one identity (OWN-D152, OWN-D154): the authorization matrix and the IDOR
// rows, GENERATED from the operation registry. Nothing below names an operation except the short tables of expected
// exceptions, each with its reason, so a new operation gets every row the day it is registered, and a new route that is no
// registry operation fails the meta-test until it is listed.
//
// The callers that exist in simple access mode (SEC-651): nobody, a wrong bearer value, the token, a browser session, a
// browser session without the CSRF header, and a session cookie sent beside a wrong bearer. Beside them a caller that cannot
// exist yet, a principal that is not `usr_owner`, in each of the four roles the registry records: `authorize()` denies it
// everywhere (REL-117). The rows that need a second user, a role's own rights or a scoped token wait for R4-ACCOUNTS; the
// rows of restricted projects wait for R4-RESTRICTED.
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type { Db } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../../src/db/migrations.ts';
import { restUrl } from '../../src/http/routes.ts';
import type { PrincipalResolver } from '../../src/http/routes.ts';
import { PRODUCTION_OPERATIONS } from '../../src/registry/index.ts';
import type { Role } from '../../src/registry/types.ts';
import { ORIGIN, csrfOf, randomSecrets, signIn, writeHeaders } from '../support/access.ts';
import { UNSAFE, paramsOf, requestOf, unknownValue } from '../support/operation-request.ts';
import type { Built } from '../support/operation-request.ts';
import { OWNER_PRINCIPAL, buildTestApp } from '../support/test-app.ts';
import { createTestDb, dropTestDbs } from '../support/testdb.ts';

afterAll(dropTestDbs);

const codeOf = (response: LightMyRequestResponse): string => {
  try {
    return String((response.json() as { code?: string }).code ?? '');
  } catch {
    return '';
  }
};

/** The answers of the access layer itself: a caller who gets none of them was let through to the operation. */
const ACCESS_CODES = new Set(['unauthenticated', 'invalid_token', 'forbidden', 'session_required', 'csrf_failed', 'insufficient_scope', 'session_expired']);

/** Everything the database holds that a request may not change unseen: every collection but the session store, as text. */
async function snapshot(db: Db): Promise<string> {
  const names = (await db.listCollections({}, { nameOnly: true }).toArray()).map((entry) => entry.name).filter((name) => name !== 'sessions').sort();
  const parts: string[] = [];
  for (const name of names) parts.push(`${name}:${JSON.stringify(await db.collection(name).find().sort({ _id: 1 }).toArray())}`);
  return parts.join('\n');
}

const { password, token } = randomSecrets();
const BEARER = { authorization: `Bearer ${token}` };
const WRONG_BEARER = { authorization: `Bearer ${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}` };

/** Operations any signed-in principal may call (API-021 group G03): they hold no plan data and `authorize()` is not their gate. */
const ANY_PRINCIPAL: Record<string, string> = {
  'system.version': 'G03: the version, for any valid principal (SEC-060)',
  'guide.get': 'G03: the guide text, for any valid principal',
};

describe('the authorization matrix, generated from the registry', () => {
  let app: FastifyInstance;
  let db: Db;
  let close: () => Promise<void>;
  beforeAll(async () => {
    db = await createTestDb('authz');
    await runMigrations(db);
    ({ app, close } = await buildTestApp({ db, realAccess: true, env: { PP_APP_PASSWORD: password, PP_API_TOKEN: token, PP_RATE_GLOBAL_PER_MIN: '6000' } }));
  });
  afterAll(async () => {
    await close?.();
  });
  const send = (built: Built, headers: Record<string, string>, remoteAddress: string): Promise<LightMyRequestResponse> =>
    app.inject({ method: built.method, url: built.url, headers: { ...built.headers, ...headers }, ...(built.payload ? { payload: built.payload } : {}), remoteAddress });

  it('OWN-D154-AC-12 [api] SEC-130 meta: every registered operation has a route and a row, every route is a registry operation or one of the listed others, and each listed other refuses a caller without credentials', async () => {
    const registered = PRODUCTION_OPERATIONS.map((operation) => operation.name).sort();
    expect(new Set(registered).size).toBe(registered.length);
    const routed = [...new Set(app.routeTable.flatMap((entry) => (entry.operation ? [entry.operation] : [])))].sort();
    expect(routed).toEqual(registered);
    for (const operation of PRODUCTION_OPERATIONS) expect(() => requestOf(operation), operation.name).not.toThrow();
    // API-004: the routes that are no registry operation
    const others = [...new Set(app.routeTable.filter((entry) => entry.operation === null).map((entry) => entry.url))].sort();
    const listed = (url: string): boolean => url === '/mcp' || url === '/api/v1/openapi.json' || url === '/api/docs' || url.startsWith('/api/docs/') || url === '/' || url === '/*' || url === '/__test/markers';
    expect(others.filter((url) => !listed(url))).toEqual([]);
    for (const entry of app.routeTable.filter((route) => route.operation === null && (route.url.startsWith('/api/') || route.url === '/mcp'))) {
      if (entry.method === 'OPTIONS') continue;
      const url = entry.url.replace('*', 'index.html');
      const response = await app.inject({ method: entry.method as 'GET', url, headers: { accept: 'application/json' } });
      expect([response.statusCode, entry.method === 'HEAD' ? 'unauthenticated' : codeOf(response)], `${entry.method} ${entry.url}`).toEqual([401, 'unauthenticated']);
    }
  });

  it('OWN-D154-AC-13 [api] SEC-130: for every operation, a caller without credentials is 401 unless the operation is public, a wrong bearer value is 401 invalid_token, alone or beside a valid session cookie, a session without the CSRF header is 403 csrf_failed on every write, and none of these calls writes anything', async () => {
    const { cookie } = await signIn(app, password, { remoteAddress: '198.51.100.40' });
    const before = await snapshot(db);
    let rows = 0;
    for (const operation of PRODUCTION_OPERATIONS) {
      const built = requestOf(operation);
      const underApi = restUrl(operation).startsWith('/api/');
      // nobody
      const anonymous = await send(built, UNSAFE.has(built.method) ? { origin: ORIGIN } : {}, '198.51.100.41');
      if (operation.rest.public) expect(ACCESS_CODES.has(codeOf(anonymous)), `${operation.name}: public, answered ${anonymous.statusCode} ${codeOf(anonymous)}`).toBe(false);
      else expect([anonymous.statusCode, codeOf(anonymous)], `${operation.name}: anonymous`).toEqual([401, 'unauthenticated']);
      // a wrong bearer, alone and beside a valid cookie (I-35: the bearer alone decides; the cookie is never a fallback)
      for (const headers of [WRONG_BEARER, { ...WRONG_BEARER, cookie }]) {
        const wrong = await send(built, headers, '198.51.100.42');
        if (underApi) expect([wrong.statusCode, codeOf(wrong), wrong.headers['www-authenticate']], `${operation.name}: wrong bearer`).toEqual([401, 'invalid_token', 'Bearer']);
        else expect(wrong.statusCode, `${operation.name}: wrong bearer on a health route`).toBeLessThan(600);
      }
      // a session without the CSRF header (SEC-050): every write, the public sign-in included (SEC-051: it must prove its origin)
      if (UNSAFE.has(built.method)) {
        const noCsrf = await send(built, { cookie }, '198.51.100.43');
        expect([noCsrf.statusCode, codeOf(noCsrf)], `${operation.name}: no CSRF header`).toEqual([403, 'csrf_failed']);
      }
      rows += 1;
    }
    expect(rows).toBe(PRODUCTION_OPERATIONS.length);
    expect(await snapshot(db)).toBe(before);
  });

  it('OWN-D154-AC-14 [api] SEC-130: for every operation, the token is 403 session_required on a session-only operation and is let through on every other, and the browser session is let through on every operation; no operation answers either with an access refusal that the registry does not declare', async () => {
    let rows = 0;
    for (const operation of PRODUCTION_OPERATIONS) {
      const built = requestOf(operation);
      const byToken = await send(built, BEARER, '198.51.100.50');
      if (operation.rest.sessionOnly) expect([byToken.statusCode, codeOf(byToken)], `${operation.name}: token on a session-only operation`).toEqual([403, 'session_required']);
      else expect(ACCESS_CODES.has(codeOf(byToken)), `${operation.name}: token answered ${byToken.statusCode} ${codeOf(byToken)}`).toBe(false);
      // a fresh session per operation: sign-out is one of them
      const { cookie } = await signIn(app, password, { remoteAddress: '198.51.100.51' });
      const csrf = await csrfOf(app, cookie);
      const bySession = await send(built, UNSAFE.has(built.method) ? writeHeaders(cookie, csrf) : { cookie }, '198.51.100.52');
      expect(ACCESS_CODES.has(codeOf(bySession)), `${operation.name}: session answered ${bySession.statusCode} ${codeOf(bySession)}`).toBe(false);
      // the global limit was not what answered
      expect(Number(bySession.headers['x-ratelimit-remaining'] ?? 1), operation.name).toBeGreaterThan(0);
      rows += 1;
    }
    expect(rows).toBe(PRODUCTION_OPERATIONS.length);
    expect(PRODUCTION_OPERATIONS.filter((operation) => operation.rest.sessionOnly).length).toBeGreaterThan(0);
  });

  it('OWN-D154-AC-15 [mcp] SEC-134: for every tool of the registry, a tools/call without credentials, with a wrong bearer value or with only a session cookie is HTTP 401 and runs nothing, and with the token it is answered; none of the refused calls writes anything', async () => {
    const tools = PRODUCTION_OPERATIONS.flatMap((operation) => (operation.mcp ? [operation.mcp.toolName] : []));
    expect(tools.length).toBeGreaterThan(40);
    const { cookie } = await signIn(app, password, { remoteAddress: '198.51.100.60' });
    const csrf = await csrfOf(app, cookie);
    const before = await snapshot(db);
    const call = (name: string, headers: Record<string, string>): Promise<LightMyRequestResponse> =>
      app.inject({ method: 'POST', url: '/mcp', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18', ...headers }, payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: {} } }, remoteAddress: '198.51.100.61' });
    for (const tool of tools) {
      const anonymous = await call(tool, {});
      expect([anonymous.statusCode, codeOf(anonymous), anonymous.headers['www-authenticate']], `${tool}: anonymous`).toEqual([401, 'unauthenticated', 'Bearer']);
      const wrong = await call(tool, WRONG_BEARER);
      expect([wrong.statusCode, codeOf(wrong)], `${tool}: wrong bearer`).toEqual([401, 'invalid_token']);
      const byCookie = await call(tool, { cookie, 'x-pp-csrf': csrf, 'sec-fetch-site': 'same-origin' });
      expect([byCookie.statusCode, codeOf(byCookie)], `${tool}: session cookie`).toEqual([401, 'unauthenticated']);
    }
    expect(await snapshot(db)).toBe(before);
    for (const tool of tools) {
      const answered = await call(tool, BEARER);
      expect(answered.statusCode, `${tool}: token`).toBe(200);
      const body = answered.json() as { result?: { structuredContent?: { code?: string } }; error?: { message?: string } };
      expect(body.result !== undefined || body.error !== undefined, `${tool}: token`).toBe(true);
      expect(ACCESS_CODES.has(String(body.result?.structuredContent?.code ?? '')), `${tool}: token answered ${body.result?.structuredContent?.code}`).toBe(false);
    }
  });
});

describe('the authorization matrix: a principal that is not the owner', () => {
  it('OWN-D154-AC-16 [api] SEC-130, REL-117: a principal that is not usr_owner, in each of the roles owner, planner, contributor and viewer, is 403 forbidden on every operation but the public ones and the two any-principal operations, whatever record it names, and writes nothing', async () => {
    const stranger = (role: Role): PrincipalResolver => async () => ({
      access: { ...OWNER_PRINCIPAL.access, userId: 'usr_guest', role, scopes: new Set(['read', 'propose', 'status', 'plan:write', 'admin'] as const) },
      actor: { userId: 'usr_guest', tokenId: null, name: 'Guest', tool: null },
    });
    for (const role of ['owner', 'planner', 'contributor', 'viewer'] as const) {
      const db = await createTestDb(`authz${role.slice(0, 3)}`);
      await runMigrations(db);
      const { app, close } = await buildTestApp({ db, resolvePrincipal: stranger(role), env: { PP_RATE_GLOBAL_PER_MIN: '6000' } });
      try {
        const before = await snapshot(db);
        const allowed: string[] = [];
        for (const operation of PRODUCTION_OPERATIONS) {
          const built = requestOf(operation);
          const response = await app.inject({ method: built.method, url: built.url, headers: built.headers, ...(built.payload ? { payload: built.payload } : {}) });
          if (response.statusCode === 403 && codeOf(response) === 'forbidden') continue;
          allowed.push(operation.name);
          expect(operation.rest.public || ANY_PRINCIPAL[operation.name] !== undefined, `${role} on ${operation.name} answered ${response.statusCode} ${codeOf(response)}`).toBe(true);
        }
        expect(allowed.sort(), role).toEqual([...PRODUCTION_OPERATIONS.filter((operation) => operation.rest.public).map((operation) => operation.name), ...Object.keys(ANY_PRINCIPAL)].sort());
        expect(await snapshot(db), role).toBe(before);
      } finally {
        await close();
      }
    }
  });
});

// ---- IDOR rows that make sense with one identity ---------------------------------------------------------------------------------

/** What kind of record each path parameter of the registry names; a new parameter name fails the test until it is classified here. */
const PARAMETER_KINDS: Record<string, 'project' | 'milestone' | 'task' | 'wait' | 'dependency' | 'person' | 'none'> = {
  projectRef: 'project', milestoneId: 'milestone', taskId: 'task', waitId: 'wait', dependencyId: 'dependency', personId: 'person',
  recordId: 'project', // a project or a person in the trash (owner 2026-12-30)
  // no record of these kinds can be hidden: they are deleted for good or are never deleted
  goalId: 'none', groupId: 'none', eventId: 'none', attachmentId: 'none', assignmentId: 'none', changeSetId: 'none', auditId: 'none', from: 'none',
};

/** Operations whose purpose is the hidden record itself: they are not called by the sweep. */
const MEANT_FOR_HIDDEN: Record<string, string> = {
  'projects.restore': 'brings a deleted project back',
  'people.restore': 'brings a deleted person back',
  'projects.unarchive': 'brings an archived project back (OWN-D148)',
  'projects.delete': 'an archived project may be deleted (OWN-D148)',
  'trash.get': 'what a permanent delete of a record in the trash takes (owner 2026-12-30; an archived project not in it is unknown: own/trash-permanent.test.ts)',
  'trash.delete': 'deletes a record in the trash permanently (the same)',
};

/** Reads that are the record of what was done, the deletes among them: they name what was deleted so that it can be undone and audited. */
const HISTORY: Record<string, string> = {
  'changes.list': 'the change sets, with the delete and the archive themselves (the Undo history reads it)',
  'changes.feed': 'the feed of changed records, deletes included (clients drop what was deleted)',
  'audit.query': 'the audit records (SEC-410: kept for good)',
};

describe('IDOR rows with one identity, generated from the registry', () => {
  it('OWN-D154-AC-17 [api] SEC-131, SEC-132: every operation that takes a project, milestone, task, wait, dependency or person in its path answers for a deleted project, an archived project, a child of either and a deleted person exactly as it answers for an id that never existed (the same status, code and document, also with the right version in If-Match: 404, never 409), by the session and by the token; a write to an archived project changes nothing; no list, search or read model names a hidden record (the change history and the audit records do: they are the record of the delete); nothing is written', async () => {
    const db = await createTestDb('idor');
    await runMigrations(db);
    const { app, close } = await buildTestApp({ db, realAccess: true, env: { PP_APP_PASSWORD: password, PP_API_TOKEN: token, PP_RATE_GLOBAL_PER_MIN: '6000' } });
    try {
      const { cookie } = await signIn(app, password);
      const csrf = await csrfOf(app, cookie);
      const write = async (method: 'POST' | 'DELETE', url: string, body?: object, version?: number): Promise<{ id: string; version: number }> => {
        const response = await app.inject({ method, url: `/api/v1${url}`, headers: { ...writeHeaders(cookie, csrf), ...(version !== undefined ? { 'if-match': `"${version}"` } : {}) }, ...(body ? { payload: body } : {}) });
        expect(response.statusCode, `${method} ${url}: ${response.body.slice(0, 300)}`).toBeLessThan(300);
        return (response.json() as { data: { id: string; version: number } }).data;
      };
      const versionOf = async (collection: string, id: string): Promise<number> => Number((await db.collection<{ _id: string; version: number }>(collection).findOne({ _id: id }))?.version);

      // the records: a project to delete and one to archive, each with a milestone, a task, a wait and a dependency; a person to delete; one that stays
      const WORDS = ['Zebrafinch', 'Quokkaberry'];
      const hidden: { label: string; kind: string; value: string; version: number; archivedProject?: true }[] = [];
      const names: string[] = [];
      for (const [index, state] of (['deleted', 'archived'] as const).entries()) {
        const word = WORDS[index] as string;
        const key = `idor-${state}`;
        const project = await write('POST', '/projects', { key, title: `${word} project` });
        const children: [string, string, { id: string; version: number }][] = [
          ['milestone', 'milestones', await write('POST', `/projects/${key}/milestones`, { name: `${word} milestone` })],
          ['task', 'tasks', await write('POST', `/projects/${key}/tasks`, { name: `${word} task` })],
          ['wait', 'waits', await write('POST', `/projects/${key}/waits`, { name: `${word} wait`, startDate: '2027-03-03', days: 1 })],
          ['dependency', 'dependencies', await write('POST', `/projects/${key}/dependencies`, { type: 'vendor', title: `${word} dependency` })],
        ];
        const current = await versionOf('projects', project.id);
        if (state === 'deleted') await write('DELETE', `/projects/${key}`, undefined, current);
        else await write('POST', `/projects/${key}/archive`, {}, current);
        const after = await versionOf('projects', project.id);
        hidden.push({ label: `the ${state} project by id`, kind: 'project', value: project.id, version: after, ...(state === 'archived' ? { archivedProject: true as const } : {}) });
        hidden.push({ label: `the ${state} project by key`, kind: 'project', value: key, version: after, ...(state === 'archived' ? { archivedProject: true as const } : {}) });
        for (const [kind, collection, child] of children) hidden.push({ label: `a ${kind} of the ${state} project`, kind, value: child.id, version: await versionOf(collection, child.id) });
        names.push(word, key, project.id, ...children.map((child) => child[2].id));
      }
      const person = await write('POST', '/people', { name: 'Okapi Person', kind: 'team', team: 'Platform' });
      await write('DELETE', `/people/${person.id}`, undefined, person.version);
      hidden.push({ label: 'the deleted person', kind: 'person', value: person.id, version: await versionOf('people', person.id) });
      names.push('Okapi', person.id);
      await write('POST', '/projects', { key: 'idor-live', title: 'Live project' });

      const before = await snapshot(db);
      const callers: [string, (built: Built) => Record<string, string>][] = [
        ['session', (built) => (UNSAFE.has(built.method) ? writeHeaders(cookie, csrf) : { cookie })],
        ['token', () => BEARER],
      ];
      // the document without what differs by construction: the request id, and the id that was asked for (the path echoes it)
      const strip = (response: LightMyRequestResponse, asked: string): unknown => ({ ...(JSON.parse(response.body.replaceAll(asked, 'ASKED')) as object), instance: null, requestId: null });
      let rows = 0;
      const sweptParameters = new Set<string>();
      for (const operation of PRODUCTION_OPERATIONS) {
        for (const parameter of paramsOf(operation)) {
          const kind = PARAMETER_KINDS[parameter];
          expect(kind, `${operation.name}: the path parameter ${parameter} is not classified in PARAMETER_KINDS`).toBeDefined();
          sweptParameters.add(parameter);
          if (kind === 'none' || MEANT_FOR_HIDDEN[operation.name] !== undefined) continue;
          for (const record of hidden.filter((entry) => entry.kind === kind)) {
            for (const [who, headersOf] of callers) {
              const label = `${operation.name} on ${record.label} (${who})`;
              const unknownRequest = requestOf(operation, {}, record.version);
              const hiddenRequest = requestOf(operation, { [parameter]: record.value }, record.version);
              const unknown = await app.inject({ method: unknownRequest.method, url: unknownRequest.url, headers: { ...unknownRequest.headers, ...headersOf(unknownRequest) }, ...(unknownRequest.payload ? { payload: unknownRequest.payload } : {}) });
              const answer = await app.inject({ method: hiddenRequest.method, url: hiddenRequest.url, headers: { ...hiddenRequest.headers, ...headersOf(hiddenRequest) }, ...(hiddenRequest.payload ? { payload: hiddenRequest.payload } : {}) });
              expect(unknown.statusCode, `${label}: the unknown id`).toBeGreaterThanOrEqual(400);
              if (record.archivedProject && operation.mutating) {
                // OWN-D148: a write to an archived project is refused and may say which project it is (the owner's own, kept, not hidden
                // from them), or changes nothing (archiving it again); that none of them wrote is the comparison at the end
                expect(answer.statusCode, `${label}: answered ${answer.statusCode} ${codeOf(answer)}`).toBeLessThan(500);
              } else {
                for (const name of names) expect(answer.body.includes(name) && !hiddenRequest.url.includes(name), `${label}: the answer names ${name}`).toBe(false);
                expect([answer.statusCode, codeOf(answer)], label).toEqual([unknown.statusCode, codeOf(unknown)]);
                expect(strip(answer, record.value), label).toEqual(strip(unknown, unknownValue(operation, parameter)));
                expect(answer.statusCode, label).not.toBe(409);
              }
              rows += 1;
            }
          }
        }
      }
      expect(rows).toBeGreaterThanOrEqual(250);
      expect([...sweptParameters].sort()).toEqual(Object.keys(PARAMETER_KINDS).sort());
      for (const name of Object.keys(MEANT_FOR_HIDDEN)) expect(PRODUCTION_OPERATIONS.some((operation) => operation.name === name), name).toBe(true);

      // no list, search or read model names a hidden record: every GET without a path parameter, by both callers
      let reads = 0;
      const leaks = new Set<string>();
      for (const operation of PRODUCTION_OPERATIONS.filter((entry) => entry.rest.method === 'GET' && paramsOf(entry).length === 0 && HISTORY[entry.name] === undefined)) {
        for (const headers of [{ cookie }, BEARER]) {
          const built = requestOf(operation);
          const response = await app.inject({ method: 'GET', url: built.url, headers });
          for (const name of names) if (response.body.includes(name)) leaks.add(`${operation.name} names ${WORDS.includes(name) ? name : name.slice(0, 3)}`);
          reads += 1;
        }
      }
      expect([...leaks].sort()).toEqual([]);
      for (const name of Object.keys(HISTORY)) expect(PRODUCTION_OPERATIONS.some((operation) => operation.name === name), name).toBe(true);
      expect(reads).toBeGreaterThan(40);
      for (const word of [...WORDS, 'Okapi', 'idor-deleted', 'idor-archived']) {
        const found = await app.inject({ method: 'GET', url: `/api/v1/search?q=${word}`, headers: { cookie } });
        expect(found.statusCode, word).toBe(200);
        const data = (found.json() as { data: { total: number; hits: unknown[] } }).data;
        expect([data.total, data.hits], `search for ${word}`).toEqual([0, []]);
      }
      // the live project is found, so the searches above were real
      expect((await app.inject({ method: 'GET', url: '/api/v1/search?q=Live', headers: { cookie } })).body).toContain('idor-live');

      // SEC-132: the sweep wrote nothing: no document changed, no change set, no audit record
      expect(await snapshot(db)).toBe(before);
    } finally {
      await close();
    }
  });
});

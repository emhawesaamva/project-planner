// SEC-300 to SEC-303 (P01-AC-26, OWN-D160): the input-validation sweep, GENERATED from the operation registry (every path, query and
// body schema, every MCP tool) and from the entity registry (every text a change set can store). Nothing below lists operations or
// fields except the short tables of what is meant to be different, each with its reason, so a new operation, a new parameter and a
// new field get every row the day they are registered.
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type { Db } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { runMigrations } from '../../src/db/migrations.ts';
import { PRODUCTION_ENTITIES } from '../../src/entities/index.ts';
import { canonicalFilterKey, encodeCursor } from '../../src/http/list.ts';
import { PRODUCTION_OPERATIONS } from '../../src/registry/index.ts';
import type { OperationDef } from '../../src/registry/types.ts';
import { TestClock, csrfOf, randomSecrets, signIn, writeHeaders } from '../support/access.ts';
import { paramsOf, requestOf } from '../support/operation-request.ts';
import type { Built } from '../support/operation-request.ts';
import { jsonSchemaOfInput, oneOfEach, patchFor, storedTexts, valueAt } from '../support/stored-text.ts';
import type { StoredText } from '../support/stored-text.ts';
import { buildTestApp } from '../support/test-app.ts';
import { createTestDb, dropTestDbs } from '../support/testdb.ts';

type Json = Record<string, unknown>;
const { password, token } = randomSecrets();
const BEARER = { authorization: `Bearer ${token}` };
const REASON = 'input validation sweep (synthetic)';

let app: FastifyInstance;
const clock = new TestClock();
let db: Db;
let close: () => Promise<void>;
beforeAll(async () => {
  db = await createTestDb('inval');
  await runMigrations(db);
  ({ app, close } = await buildTestApp({ db, clock, realAccess: true, env: { PP_APP_PASSWORD: password, PP_API_TOKEN: token, PP_RATE_GLOBAL_PER_MIN: '6000' } }));
});
afterAll(async () => {
  await close?.();
  await dropTestDbs();
});

// the limit per client address is on, as in production: the sweep sends more than its highest setting, so it comes from several addresses
let sent = 0;
const address = (): string => `198.51.100.${1 + Math.floor((sent += 1) / 2000)}`;
const send = (built: Built): Promise<LightMyRequestResponse> => app.inject({ method: built.method, url: built.url, headers: { ...BEARER, ...built.headers }, ...(built.payload ? { payload: built.payload } : {}), remoteAddress: address() });
const problemOf = (response: LightMyRequestResponse): { code?: string; errors?: { path: string; code: string }[] } => {
  try { return response.json() as { code?: string }; } catch { return {}; }
};
const withQuery = (built: Built, key: string, value: string): Built => {
  const [path, search = ''] = built.url.split('?') as [string, string?];
  const query = new URLSearchParams(search);
  query.set(key, value);
  return { ...built, url: `${path}?${query.toString()}` };
};
const tool = async (name: string, args: Json): Promise<{ status: number; error: boolean; body: Json }> => {
  const response = await app.inject({ method: 'POST', url: '/mcp', headers: { ...BEARER, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' }, payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, remoteAddress: address() });
  const body = response.json() as { result?: { isError?: boolean; structuredContent?: Json }; error?: Json };
  return { status: response.statusCode, error: body.result?.isError === true || body.error !== undefined, body: body.result?.structuredContent ?? body.error ?? {} };
};
async function snapshot(): Promise<string> {
  const names = (await db.listCollections({}, { nameOnly: true }).toArray()).map((entry) => entry.name).filter((name) => name !== 'sessions').sort();
  return JSON.stringify(await Promise.all(names.map(async (name) => [name, await db.collection(name).find().sort({ _id: 1 }).toArray()])));
}
const queryNames = (operation: OperationDef): string[] => [
  ...Object.keys(operation.input.query?.shape ?? {}),
  ...(operation.list ? ['limit', 'cursor', 'sort', 'fields', 'expand', 'compact', 'count', 'q', ...Object.keys(operation.list.filters)] : []),
];

// ---- SEC-300 -----------------------------------------------------------------------------------------------------------------

/** The maps whose keys are free (SEC-302): every other object of an input schema is strict. */
const FREE_MAPS = new Set(['users.preferences.update body.preferences', 'changes.preview body.operations[].data', 'changes.apply body.operations[].data']);

/** Every object of a Zod schema that lets an undeclared key through, by path. */
function openObjects(schema: z.ZodType, path: string, seen = new Set<unknown>()): string[] {
  if (seen.has(schema)) return [];
  seen.add(schema);
  const def = schema._zod.def as unknown as Record<string, unknown> & { type: string };
  const inner = (value: unknown, at: string): string[] => (value ? openObjects(value as z.ZodType, at, new Set(seen)) : []);
  switch (def.type) {
    case 'object': {
      const closed = (def.catchall as { _zod?: { def: { type: string } } } | undefined)?._zod?.def.type === 'never';
      return [...(closed ? [] : [path]), ...Object.entries(def.shape as Json).flatMap(([key, value]) => inner(value, `${path}.${key}`))];
    }
    case 'record': case 'map': case 'any': case 'unknown': return [path];
    case 'array': return inner(def.element, `${path}[]`);
    case 'union': return [...new Set((def.options as unknown[]).flatMap((option) => inner(option, path)))];
    case 'pipe': {
      // a preprocess step is a transform with no shape of its own: what follows it is the schema
      const first = def.in as { _zod: { def: { type: string } } };
      return [...(first._zod.def.type === 'transform' ? [] : inner(def.in, path)), ...inner(def.out, path)];
    }
    case 'optional': case 'nullable': case 'default': case 'prefault': case 'nonoptional': case 'readonly': case 'catch': return inner(def.innerType, path);
    default: return [];
  }
}

describe('SEC-300: every input is parsed by a strict schema', () => {
  it('OWN-D160-AC-01 [api] P01-AC-26: SEC-300: every object of every path, query and body schema of the registry, and of every create and patch shape of the entity registry, is strict; the only open ones are the free-form maps of SEC-302', () => {
    const open = PRODUCTION_OPERATIONS.flatMap((operation) => (['path', 'query', 'body'] as const).flatMap((part) => (operation.input[part] ? openObjects(operation.input[part] as z.ZodType, `${operation.name} ${part}`) : [])));
    expect([...new Set(open)].sort()).toEqual([...FREE_MAPS].sort());
    const entities = PRODUCTION_ENTITIES.names().flatMap((name) => {
      const def = PRODUCTION_ENTITIES.get(name);
      return def ? [...openObjects(def.createSchema, `${name} create`), ...openObjects(def.patchSchema, `${name} patch`)] : [];
    });
    expect(entities).toEqual([]);
  });

  it('OWN-D160-AC-02 [api] SEC-300: every operation refuses an undeclared query parameter and an undeclared body member with 422, every tool an undeclared argument, and none of them writes anything', async () => {
    const before = await snapshot();
    let bodies = 0;
    for (const operation of PRODUCTION_OPERATIONS.filter((entry) => entry.rest.base !== 'root')) {
      const query = await send(withQuery(requestOf(operation), 'undeclared', '1'));
      expect(query.statusCode, `${operation.name}: query ${query.body.slice(0, 200)}`).toBe(operation.rest.sessionOnly ? 403 : 422);
      if (!operation.input.body || operation.rest.sessionOnly) continue;
      const built = requestOf(operation);
      const body = await send({ ...built, payload: { ...(built.payload as Json), undeclared: 1 } });
      expect([body.statusCode, problemOf(body).errors?.some((error) => error.code === 'unrecognized_keys')], `${operation.name}: body`).toEqual([422, true]);
      bodies += 1;
    }
    expect(bodies).toBeGreaterThan(40);
    for (const operation of PRODUCTION_OPERATIONS) {
      if (!operation.mcp) continue;
      const answer = await tool(operation.mcp.toolName, { undeclared: 1 });
      expect([answer.error, answer.body.code], operation.mcp.toolName).toEqual([true, 'validation']);
    }
    expect(await snapshot()).toBe(before);
  });
});

// ---- SEC-301 -----------------------------------------------------------------------------------------------------------------

const OPERATORS: Json[] = [{ $ne: null }, { $gt: '' }, { [['$', 'where'].join('')]: 'sleep(1)' }, { $regex: '.*' }];

describe('SEC-301: no request object reaches a query', () => {
  it('OWN-D160-AC-03 [api] SEC-301: an operator object in place of any body member, any query value and any path parameter of any operation is refused with a 4xx, never a success and never a 5xx, and nothing is written', async () => {
    const before = await snapshot();
    const wrong: string[] = [];
    let rows = 0;
    for (const operation of PRODUCTION_OPERATIONS.filter((entry) => entry.rest.base !== 'root' && !entry.rest.sessionOnly)) {
      const built = requestOf(operation);
      const cases: [string, Built][] = [];
      for (const value of OPERATORS) {
        for (const key of Object.keys(operation.input.body?.shape ?? {})) cases.push([`body.${key}`, { ...built, payload: { ...(built.payload as Json), [key]: value } }]);
        for (const key of queryNames(operation)) {
          cases.push([`query.${key}`, withQuery(built, key, JSON.stringify(value))]);
          cases.push([`query.${key}[]`, withQuery(built, `${key}[${Object.keys(value)[0]}]`, '')]);
        }
        for (const key of paramsOf(operation)) cases.push([`path.${key}`, requestOf(operation, { [key]: JSON.stringify(value) })]);
      }
      for (const [label, request] of cases) {
        const response = await send(request);
        rows += 1;
        // a query value is a string whatever it spells: a search for `{"$ne":null}` looks for those characters. That it is no operator shows in
        // the member form (`key[$ne]=`), which is an unknown parameter
        const asText = label.startsWith('query.') && !label.endsWith('[]') && response.statusCode === 200;
        if (!asText && (response.statusCode < 400 || response.statusCode >= 500)) wrong.push(`${operation.name} ${label}: ${response.statusCode} ${response.body.slice(0, 160)}`);
      }
    }
    expect(wrong).toEqual([]);
    expect(rows).toBeGreaterThan(1000);
    expect(await snapshot()).toBe(before);
  });

  it('OWN-D160-AC-04 [mcp] SEC-301: an operator object in place of any argument of any tool, and inside the reference forms a tool resolves before the operation parses them, is a tool error that is no unexpected failure, and nothing is written', async () => {
    const before = await snapshot();
    const wrong: string[] = [];
    const list = (await app.inject({ method: 'POST', url: '/mcp', headers: { ...BEARER, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' }, payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' } })).json() as { result: { tools: { name: string; inputSchema: { properties?: Json; required?: string[] } }[] } };
    let rows = 0;
    for (const { name, inputSchema } of list.result.tools) {
      for (const argument of Object.keys(inputSchema.properties ?? {})) {
        for (const value of [...OPERATORS, { projectId: { $ne: null }, name: { $ne: null } }, { system: { $ne: null }, key: { $ne: null } }]) {
          const answer = await tool(name, { [argument]: value });
          rows += 1;
          // an argument that becomes a query value is made a string first (`splitArguments`), so it is text to the operation
          const asText = !answer.error && !(argument in (PRODUCTION_OPERATIONS.find((entry) => entry.mcp?.toolName === name)?.input.body?.shape ?? {}));
          if (!asText && (!answer.error || answer.body.code === 'internal' || answer.body.code === undefined)) wrong.push(`${name}.${argument} ${JSON.stringify(value)}: ${JSON.stringify(answer.body).slice(0, 160)}`);
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(rows).toBeGreaterThan(500);
    expect(await snapshot()).toBe(before);
  });

  it('OWN-D160-AC-05 [api] SEC-301: a forged list cursor carries values only: an operator object, an array, a wrong number of values or an id that is no text is 422 invalid_cursor on every list operation, whatever the sort', async () => {
    let rows = 0;
    const wrong: string[] = [];
    for (const operation of PRODUCTION_OPERATIONS.filter((entry) => entry.list)) {
      const spec = operation.list as NonNullable<OperationDef['list']>;
      for (const sort of spec.sortable) {
        const sortKey = sort === 'id' ? 'id' : `${sort},id`;
        const forged: unknown[][] = [[{ $ne: null }, 'x'], ['x', { $ne: null }], [{ $gt: '' }, { $gt: '' }], [['x'], 'x'], ['x', 1], ['x', 'y', 'z'], ['x', null]];
        for (const after of forged) {
          const cursor = encodeCursor({ operation: operation.name, sortKey, filterKey: canonicalFilterKey([], null), after });
          const response = await send(withQuery(withQuery(requestOf(operation), 'sort', sort), 'cursor', cursor));
          rows += 1;
          if (response.statusCode === 404 && paramsOf(operation).length > 0) continue; // the parent does not exist: nothing was listed
          if (response.statusCode !== 422 || problemOf(response).code !== 'invalid_cursor') wrong.push(`${operation.name} sort=${sort} ${JSON.stringify(after)}: ${response.statusCode} ${problemOf(response).code}`);
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(rows).toBeGreaterThan(50);
  });
});

// ---- SEC-302 -----------------------------------------------------------------------------------------------------------------

const BAD_KEYS = ['$set', 'a.b', 'a\u0000b', '', 'a b', 'é', 'x'.repeat(65), 'constructor', 'prototype'];

describe('SEC-302: the keys of free-form maps', () => {
  it('OWN-D160-AC-06 [api] SEC-302: in every free-form map of the registry, at the top and nested, a key that is not [A-Za-z0-9_-]{1,64}, one that starts with $, holds a dot or a NUL, and __proto__ and constructor, is refused and nothing is stored', async () => {
    const { services } = await buildSession();
    const wrong: string[] = [];
    const made = await services('POST', '/projects', { key: 'to-restore', title: 'To restore' });
    const deletedId = (made.json() as { data: { id: string } }).data.id;
    expect((await send({ method: 'DELETE', url: `/api/v1/projects/${deletedId}?reason=${encodeURIComponent(REASON)}`, headers: { 'if-match': '"1"' } })).statusCode).toBeLessThan(300);
    const restoring = (data: Json): Built => ({ method: 'POST', url: '/api/v1/changes/preview', headers: {}, payload: { operations: [{ op: 'update', entity: 'projects', id: deletedId, data: { deletedAt: null, ...data } }] } });
    expect((await send(restoring({}))).statusCode).toBe(200);
    expect((await send(restoring({ title: 'Changed on the way' }))).statusCode).toBe(422); // the restore form carries nothing else
    for (const key of BAD_KEYS) {
      for (const value of [{ [key]: 1 }, { outer: { [key]: 1 } }, { outer: [{ inner: { [key]: 1 } }] }]) {
        const response = await services('PATCH', '/users/me/preferences', { preferences: value });
        if (response.statusCode !== 422) wrong.push(`preferences ${JSON.stringify(value).slice(0, 60)}: ${response.statusCode}`);
      }
      for (const operation of [{ op: 'create', entity: 'goals', data: { name: 'Keys', color: '#2a78d6', [key]: 1 } }, { op: 'update', entity: 'projects', id: deletedId, data: { deletedAt: null, [key]: 1 } }]) {
        const response = await send({ method: 'POST', url: '/api/v1/changes/preview', headers: {}, payload: { operations: [operation] } });
        if (response.statusCode !== 422) wrong.push(`operations[].data ${operation.op} ${JSON.stringify(key).slice(0, 20)}: ${response.statusCode}`);
      }
    }
    for (const raw of ['{"preferences":{"__proto__":{"a":1}}}', '{"preferences":{"x":{"__proto__":{"a":1}}}}', '{"preferences":{"constructor":{"prototype":{"a":1}}}}']) {
      const response = await services('PATCH', '/users/me/preferences', raw);
      if (response.statusCode < 400 || response.statusCode >= 500) wrong.push(`${raw}: ${response.statusCode}`);
    }
    expect(wrong).toEqual([]);
    expect((await db.collection<{ _id: string; preferences: Json }>('users').findOne({ _id: 'usr_owner' }))?.preferences).toEqual({});
    expect(({} as Json).a).toBeUndefined();
    const fine = await services('PATCH', '/users/me/preferences', { preferences: { 'start-Page_1': { list: [{ a: 1 }] } } });
    expect(fine.statusCode, fine.body).toBe(200);
  });
});

/** A browser session, for the operations a token may not call. */
async function buildSession(): Promise<{ services: (method: 'PATCH' | 'POST', path: string, body: Json | string) => Promise<LightMyRequestResponse> }> {
  const { cookie } = await signIn(app, password);
  const csrf = await csrfOf(app, cookie);
  return { services: (method, path, body) => {
    clock.advance(2000); // preferences take one write a second (DM-117)
    return app.inject({ method, url: `/api/v1${path}`, headers: { ...writeHeaders(cookie, csrf), 'content-type': 'application/json' }, payload: typeof body === 'string' ? body : JSON.stringify(body), remoteAddress: address() });
  } };
}

// ---- SEC-303 -----------------------------------------------------------------------------------------------------------------

/** What a text needs in front of it to have the shape its field asks for. */
const PREFIX: Record<string, string> = { url: 'https://example.test/', jiraBaseUrl: 'https://example.test/', email: 'a@example.test' };
const lastOf = (path: string): string => (path.split('.').at(-1) as string).replace('[]', '');
/** SEC-303 "names": what a record is called by, and looked up by. */
const isName = (field: StoredText): boolean => ['name', 'fullName', 'aliases'].includes(lastOf(field.path));

describe('SEC-303: limits and characters of every text that can be stored', () => {
  const ids: Record<string, string> = { settings: 'settings' };
  const apply = (operations: Json[]): Promise<LightMyRequestResponse> => send({ method: 'POST', url: '/api/v1/changes', headers: {}, payload: { operations, reason: REASON } });
  beforeAll(async () => {
    const operations = oneOfEach('Ch');
    const made = await apply(operations);
    expect(made.statusCode, made.body.slice(0, 600)).toBeLessThan(300);
    Object.assign(ids, (made.json() as { data: { idMap: Record<string, string> } }).data.idMap);
    const closed = await send({ method: 'POST', url: `/api/v1/projects/${ids.projects}/complete`, headers: { 'if-match': `"${(await db.collection<{ _id: string; version: number }>('projects').findOne({ _id: ids.projects as string }))?.version}"` }, payload: { reason: REASON } });
    expect(closed.statusCode, closed.body).toBe(200);
  });

  const versionOf = async (entity: string): Promise<number> => Number((await db.collection<{ _id: string; version: number }>(entity).findOne({ _id: ids[entity] as string }))?.version);

  /** Tries to store `value` in a field; the answer, and what the document then holds. */
  const store = async (field: StoredText, value: string | number): Promise<{ status: number; stored: unknown; body: string }> => {
    const operations = [{ op: 'update', entity: field.entity, id: ids[field.entity], expectedVersion: await versionOf(field.entity), data: patchFor(field.path, value) }];
    // the settings are written by their own operation, with the hash of a preview (API-168); every other entity by a change set
    let request: Built = { method: 'POST', url: '/api/v1/changes', headers: {}, payload: { operations, reason: REASON } };
    if (field.entity === 'settings') {
      // the hash is over the values as the schema leaves them, which is how PATCH /settings hands them on
      const parsed = (PRODUCTION_ENTITIES.get('settings') as { patchSchema: z.ZodType }).patchSchema.safeParse(patchFor(field.path, value));
      const preview = await send({ method: 'POST', url: '/api/v1/changes/preview', headers: {}, payload: { operations: [{ ...operations[0], data: parsed.success ? parsed.data : patchFor(field.path, value) }], reason: REASON } });
      if (preview.statusCode !== 200) return { status: preview.statusCode, stored: undefined, body: preview.body };
      const { previewHash } = (preview.json() as { data: { previewHash: string } }).data;
      request = { method: 'PATCH', url: '/api/v1/settings', headers: { 'if-match': `"${await versionOf('settings')}"` }, payload: { ...patchFor(field.path, value), previewHash, reason: REASON } };
    }
    const response = await send(request);
    const doc = await db.collection<{ _id: string }>(field.entity).findOne({ _id: ids[field.entity] as string });
    return { status: response.statusCode === 200 ? 201 : response.statusCode, stored: valueAt(doc as unknown as Json, field.path), body: response.body };
  };

  it('OWN-D160-AC-07 [api] SEC-303: every entity of the registry has a record in the sweep, and for every text it can store NUL, the C0 and C1 controls and DEL are refused with 422 (Markdown keeps its line feed and tab), bidirectional overrides are refused in names and taken out of every other single line, text is stored NFC, and a text over the longest limit is refused, never cut', async () => {
    const fields = storedTexts();
    expect(Object.keys(ids).sort()).toEqual([...PRODUCTION_ENTITIES.names()].sort());
    expect(fields.length).toBeGreaterThanOrEqual(50);
    const wrong: string[] = [];
    for (const field of fields) {
      const label = `${field.entity}.${field.path}`;
      const prefix = PREFIX[lastOf(field.path)] ?? '';
      for (const code of [0x00, 0x01, 0x07, 0x0b, 0x0d, 0x1b, 0x7f, 0x80, 0x85, 0x9b, 0x9f, ...(field.kind === 'line' ? [0x09, 0x0a] : [])]) {
        const result = await store(field, `${prefix}a${String.fromCodePoint(code)}b`);
        // an address reads without its tabs and line breaks, as in a browser: they are taken out, never stored
        const takenOut = [0x09, 0x0a, 0x0d].includes(code) && result.status === 201 && typeof result.stored === 'string' && !result.stored.includes(String.fromCodePoint(code));
        if (result.status !== 422 && !takenOut) wrong.push(`${label}: U+${code.toString(16).padStart(4, '0')} answered ${result.status}`);
      }
      for (const code of [0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069]) {
        const char = String.fromCodePoint(code);
        const result = await store(field, `${prefix}Ab${char}cd${code.toString(16)}`);
        if (field.kind === 'markdown') continue; // a paragraph of right-to-left text may hold them
        const held = typeof result.stored === 'string' && result.stored.includes(char);
        if (isName(field) ? result.status !== 422 : held || (result.status !== 422 && result.status !== 201)) wrong.push(`${label}: U+${code.toString(16)} answered ${result.status}${held ? ' and stored it' : ''}`);
      }
      const composed = await store(field, `${prefix}Cafe\u0301`);
      if (composed.status === 201 && composed.stored !== `${prefix}Caf\u00e9`) wrong.push(`${label}: not stored NFC`);
      const long = await store(field, `${prefix}${'x'.repeat(field.kind === 'markdown' ? 20_001 : 2049)}`);
      if (long.status !== 422) wrong.push(`${label}: over the limit answered ${long.status}`);
    }
    expect(wrong).toEqual([]);
  });

  it('OWN-D160-AC-08 [api] SEC-303: a record stored before the rule keeps working: with a C1 control and a bidirectional override already in its texts, another field can be edited, and that edit undone and redone, and the text stays letter by letter as it was stored (OWN-D176)', async () => {
    for (const field of storedTexts().filter((entry) => entry.pattern === null && !entry.path.includes('.') && !entry.path.endsWith('[]') && !['url', 'timezone'].includes(entry.path) && entry.entity !== 'settings')) {
      const before = await db.collection<{ _id: string }>(field.entity).findOne({ _id: ids[field.entity] as string });
      const old = 'Old\u0085text\u202ehere';
      await db.collection<{ _id: string }>(field.entity).updateOne({ _id: ids[field.entity] as string }, { $set: { [field.path]: old } });
      const other = storedTexts().find((entry) => entry.entity === field.entity && entry.path !== field.path && entry.pattern === null && !entry.path.includes('.') && !entry.path.endsWith('[]') && !['url', 'timezone', 'wikiPage'].includes(entry.path));
      const data = field.entity === 'assignments' ? { allocationPercent: 35 } : { [(other as StoredText).path]: `Edited beside ${field.path}` };
      const edited = await apply([{ op: 'update', entity: field.entity, id: ids[field.entity], expectedVersion: await versionOf(field.entity), data }]);
      expect(edited.statusCode, `${field.entity}.${field.path}: ${edited.body.slice(0, 300)}`).toBe(201);
      const changeSetId = (edited.json() as { changeSetId?: string; data: { changeSetId?: string } }).data.changeSetId;
      for (const verb of ['undo', 'redo']) {
        const back = await send({ method: 'POST', url: `/api/v1/changes/${changeSetId}/${verb}`, headers: {}, payload: { reason: REASON } });
        expect(back.statusCode, `${field.entity}.${field.path} ${verb}: ${back.body.slice(0, 300)}`).toBe(201);
      }
      expect(valueAt((await db.collection<{ _id: string }>(field.entity).findOne({ _id: ids[field.entity] as string })) as unknown as Json, field.path)).toBe(old);
      await db.collection<{ _id: string }>(field.entity).updateOne({ _id: ids[field.entity] as string }, { $set: { [field.path]: valueAt(before as unknown as Json, field.path) } });
    }
  });

  it('OWN-D160-AC-22 [api] SEC-303: a record that already holds a C1 control and a bidirectional override, in any text of the registry, nested ones and the settings included, is read back exactly as it is stored, and an edit of another field is accepted and leaves that text alone', async () => {
    const editable: Record<string, string> = { attachments: 'title', projects: 'title', dependencies: 'title' };
    let checked = 0;
    const impossible: string[] = []; // not a free text: a plain one is refused by the API, or the changed one by the validator of the database
    for (const field of storedTexts().filter((entry) => entry.pattern === null)) {
      const label = `${field.entity}.${field.path}`;
      const old = `${PREFIX[lastOf(field.path)] ?? ''}old\u0085text\u202ehere`; // an address was one before the rule as well
      const top = (field.path.split('.')[0] as string).replace('[]', '');
      const records = db.collection<{ _id: string }>(field.entity);
      const _id = ids[field.entity] as string;
      const before = (await records.findOne({ _id })) as unknown as Json;
      // a plain text goes in by the API, which makes the record a whole one; then only its letters are changed, in the database, to what an old record may hold
      const plain = `${PREFIX[lastOf(field.path)] ?? ''}plain${checked}`;
      if ((await store(field, plain)).status !== 201) { impossible.push(label); continue; }
      const whole = (await records.findOne({ _id })) as unknown as Json;
      const put = await records.updateOne({ _id }, { $set: { [top]: JSON.parse(JSON.stringify(whole[top]).replace(JSON.stringify(plain), JSON.stringify(old))) as unknown } }).then(() => true, (error: unknown) => {
        if ((error as { code?: unknown }).code !== 121) throw error; // 121: the validator of the collection
        return false;
      });
      if (!put) { impossible.push(label); continue; }
      const url = field.entity === 'settings' ? '/api/v1/settings' : `/api/v1/${field.entity}/${_id}`;
      const readBack = async (): Promise<unknown> => {
        const answer = await send({ method: 'GET', url, headers: {} });
        expect(answer.statusCode, `${label}: ${answer.body.slice(0, 300)}`).toBe(200);
        return valueAt((answer.json() as { data: Json }).data, field.path);
      };
      expect(await readBack(), label).toBe(old);
      const texts = storedTexts().filter((entry) => entry.entity === field.entity && entry.pattern === null && !/[.[]/.test(entry.path) && entry.path !== top).map((entry) => entry.path);
      const preferred = editable[field.entity];
      const text = preferred !== undefined && texts.includes(preferred) ? preferred : texts.find((path) => !['url', 'timezone', 'wikiPage', 'email', 'jiraBaseUrl'].includes(path));
      const numbers: Record<string, readonly [string, number]> = { assignments: ['allocationPercent', 35], settings: ['staleDaysDefault', 20 + (checked % 9)] }; // these two have one free text only
      const [other, value] = numbers[field.entity] ?? [text as string, `Beside ${checked}`];
      expect(other, `${label}: another field to edit`).toBeDefined();
      const edited = await store({ entity: field.entity, path: other, kind: 'line', pattern: null }, value);
      expect([edited.status, edited.stored], `${label}: ${edited.body.slice(0, 300)}`).toEqual([201, value]);
      expect(await readBack(), `${label} after the edit of ${other}`).toBe(old);
      await records.updateOne({ _id }, before[top] === undefined ? { $unset: { [top]: '' } } : { $set: { [top]: before[top] } });
      checked += 1;
    }
    expect(impossible).toEqual(['milestones.externalRefs[].system', 'projects.tags[]', 'settings.timezone', 'tasks.externalRefs[].system']); // words of a fixed pattern, and a zone that exists
    expect(checked).toBeGreaterThanOrEqual(35);
  });

  it('OWN-D160-AC-09 [api] SEC-303: every query value with a NUL or another control character is refused with 422 on every operation, and never answers a 5xx', async () => {
    const wrong: string[] = [];
    for (const operation of PRODUCTION_OPERATIONS.filter((entry) => entry.rest.base !== 'root' && !entry.rest.sessionOnly)) {
      for (const key of queryNames(operation)) {
        for (const char of ['\u0000', '\u001b', '\u0085']) {
          const response = await send(withQuery(requestOf(operation), key, `a${char}b`));
          if (response.statusCode !== 422 && !(response.statusCode === 428 && operation.concurrency === 'if_match')) wrong.push(`${operation.name}.${key} ${JSON.stringify(char)}: ${response.statusCode}`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it('OWN-D160-AC-10 [api] SEC-303: a day that does not exist (2026-02-30, 2026-04-31, 2027-02-29) is refused everywhere a day is taken: every query parameter, every list filter with its ranges, every path parameter and every body member whose schema is a day', async () => {
    const wrong: string[] = [];
    let rows = 0;
    const isDay = (schema: z.ZodType | undefined, good = '2026-02-27'): boolean => schema !== undefined && schema.safeParse(good).success && !schema.safeParse('no day').success && !schema.safeParse('no-day').success;
    for (const operation of PRODUCTION_OPERATIONS.filter((entry) => !entry.rest.sessionOnly)) {
      for (const day of ['2026-02-30', '2026-04-31', '2027-02-29']) {
        const cases: [string, Built][] = [];
        for (const [key, schema] of Object.entries(operation.input.query?.shape ?? {})) if (isDay(schema as z.ZodType)) cases.push([`query.${key}`, withQuery(requestOf(operation), key, day)]);
        for (const [key, filter] of Object.entries(operation.list?.filters ?? {})) {
          if (filter.type === 'plandate' || filter.type === 'date') for (const suffix of ['', '.gte', '.lte', '.gt', '.lt']) cases.push([`query.${key}${suffix}`, withQuery(requestOf(operation), `${key}${suffix}`, day)]);
        }
        for (const [key, schema] of Object.entries(operation.input.path?.shape ?? {})) if (isDay(schema as z.ZodType)) cases.push([`path.${key}`, requestOf(operation, { ...(paramsOf(operation).includes('personId') ? { personId: ids.people as string } : {}), [key]: day }, 1)]);
        for (const [key, schema] of Object.entries(operation.input.body?.shape ?? {})) if (isDay(schema as z.ZodType)) { const built = requestOf(operation); cases.push([`body.${key}`, { ...built, payload: { ...(built.payload as Json), [key]: day } }]); }
        for (const [label, request] of cases) {
          const response = await send(request);
          rows += 1;
          // a path that names no record is 404 (API-175); a new availability row is 422 `capacity.from_invalid`
          const refused = label.startsWith('path.') ? [404, 422].includes(response.statusCode) : response.statusCode === 422;
          if (!refused) wrong.push(`${operation.name} ${label}=${day}: ${response.statusCode}`);
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(rows).toBeGreaterThan(50);
  });

  it('OWN-D160-AC-11 [api] SEC-303: every array of every input schema has a limit that holds (the declared one, or a refusal of 1,501 items), and a body nested deeper than 8 levels is refused on every operation that takes one', async () => {
    const wrong: string[] = [];
    let arrays = 0;
    const walk = (schema: Json, at: string): void => {
      for (const key of ['anyOf', 'oneOf', 'allOf']) for (const branch of (schema[key] as Json[]) ?? []) walk(branch, at);
      if (schema.type === 'array') {
        arrays += 1;
        if (typeof schema.maxItems !== 'number') unbounded.add(at);
        walk((schema.items as Json) ?? {}, `${at}[]`);
      }
      for (const [key, value] of Object.entries((schema.properties as Json) ?? {})) walk(value as Json, `${at}.${key}`);
    };
    const unbounded = new Set<string>();
    for (const name of PRODUCTION_ENTITIES.names()) walk(jsonSchemaOfInput((PRODUCTION_ENTITIES.get(name) as { patchSchema: z.ZodType }).patchSchema), name);
    for (const operation of PRODUCTION_OPERATIONS) if (operation.input.body) walk(jsonSchemaOfInput(operation.input.body), operation.name);
    // no declared limit in the schema document: the limit is a refinement, shown by asking for more than any list may hold
    for (const at of unbounded) {
      const [name, path] = [at.slice(0, at.lastIndexOf('.')), at.slice(at.lastIndexOf('.') + 1)];
      const schema = PRODUCTION_ENTITIES.get(name)?.patchSchema ?? PRODUCTION_OPERATIONS.find((entry) => entry.name === name)?.input.body;
      const many = Array.from({ length: 1501 }, (_, index) => `per_${String(index).padStart(26, '0')}`);
      const verdict = (schema as z.ZodType).safeParse({ [path]: many });
      if (verdict.success || !verdict.error.issues.some((issue) => issue.path.join('.') === path)) wrong.push(`${at}: no limit`);
    }
    expect(arrays).toBeGreaterThan(20);
    let deep: unknown = 1;
    for (let level = 0; level < 12; level += 1) deep = { a: deep };
    let nested: unknown = 1;
    for (let level = 0; level < 12; level += 1) nested = [nested];
    for (const operation of PRODUCTION_OPERATIONS.filter((entry) => entry.input.body && !entry.rest.sessionOnly)) {
      const built = requestOf(operation);
      for (const value of [deep, nested]) {
        for (const key of Object.keys(operation.input.body?.shape ?? {})) {
          const response = await send({ ...built, payload: { ...(built.payload as Json), [key]: value } });
          if (response.statusCode !== 422 && response.statusCode !== 401) wrong.push(`${operation.name}.${key}: nested, ${response.statusCode}`);
        }
      }
    }
    const { services } = await buildSession();
    for (const value of [deep, nested]) {
      const response = await services('PATCH', '/users/me/preferences', { preferences: { x: value } });
      if (response.statusCode !== 422) wrong.push(`preferences: nested, ${response.statusCode}`);
    }
    expect(wrong).toEqual([]);
  });
});

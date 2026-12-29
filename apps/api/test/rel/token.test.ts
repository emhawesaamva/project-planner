import { afterAll, describe, expect, it } from 'vitest';
import { PRODUCTION_OPERATIONS } from '../../src/registry/index.ts';
import { createPrincipalResolver } from '../../src/http/principal.ts';
import { createServices } from '../../src/services/create-services.ts';
import { createTestDb, dropTestDbs } from '../support/testdb.ts';
import { buildTestApp } from '../support/test-app.ts';
import { migratedTestDb, testEntities } from '../support/test-entity.ts';
import { ITEM_TEST_OPERATIONS, BASE_TEST_OPERATIONS } from '../support/test-registry.ts';
import { randomSecrets, signIn } from '../support/access.ts';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { testItemCreate } from '../support/test-registry.ts';

afterAll(dropTestDbs);

const OPERATIONS = [...PRODUCTION_OPERATIONS, ...BASE_TEST_OPERATIONS, ...ITEM_TEST_OPERATIONS];
const bearer = (value: string) => ({ authorization: `Bearer ${value}` });

describe('API token', () => {
  it('REL-AC-05 [api] a bearer request reads and writes plan data as usr_owner; the audit record carries actor.name "API token" and channel api', async () => {
    const { token } = randomSecrets();
    const db = await migratedTestDb(await createTestDb('token'));
    const { app, close } = await buildTestApp({ db, realAccess: true, operations: OPERATIONS, entities: testEntities, env: { PP_API_TOKEN: token } });
    try {
      expect((await app.inject({ method: 'GET', url: '/api/v1/version', headers: bearer(token) })).statusCode).toBe(200);
      const written = await app.inject({ method: 'POST', url: '/api/v1/test/items', headers: bearer(token), payload: { title: 'by token', reason: 'created by the hub' } });
      expect(written.statusCode).toBe(201);
      const read = await app.inject({ method: 'GET', url: `/api/v1/test/items/${written.json().data.id}`, headers: bearer(token) });
      expect(read.statusCode).toBe(200);
      const audit = await db.collection('auditLog').findOne({ entityType: 'testItems' });
      expect(audit).toMatchObject({ channel: 'api', actor: { userId: 'usr_owner', tokenId: null, name: 'API token' }, reason: 'created by the hub' });
      const changeSet = await db.collection('changeSets').findOne({});
      expect(changeSet).toMatchObject({ channel: 'api', actor: { userId: 'usr_owner', tokenId: null, name: 'API token' } });

      // the /mcp leg (P12b): a write through the MCP adapter lands as usr_owner on channel mcp with the tool name in the audit record.
      // The tool name is borrowed from the catalogue (the adapter only lists catalogued tools); the operation is the test writer.
      const writer = { ...testItemCreate, mcp: { toolName: 'plan_summary', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false as const } } };
      const mcpBuilt = await buildTestApp({ db, realAccess: true, operations: [...OPERATIONS.filter((operation) => operation !== testItemCreate), writer as never], entities: testEntities, env: { PP_API_TOKEN: token } });
      try {
        const url = `${await mcpBuilt.app.listen({ host: '127.0.0.1', port: 0 })}/mcp`;
        const client = new Client({ name: 'rel-ac-05', version: '0.0.0' });
        await client.connect(new StreamableHTTPClientTransport(new URL(url), { authProvider: { token: async () => token } }));
        const result = await client.callTool({ name: 'plan_summary', arguments: { title: 'by mcp', reason: 'created over mcp' } });
        expect(result.isError ?? false).toBe(false);
        await client.close();
        const viaTool = await db.collection('auditLog').findOne({ channel: 'mcp' });
        expect(viaTool).toMatchObject({ channel: 'mcp', tool: 'plan_summary', actor: { userId: 'usr_owner', tokenId: null, name: 'API token' }, reason: 'created over mcp' });
      } finally {
        await mcpBuilt.app.close();
      }

      // the /mcp channel: resolved by the same resolver
      const services = createServices({ db, auth: { appPassword: null, apiToken: token, sessionSecret: 's'.repeat(40), cookieName: 'pp_session', cookieSecure: false, globalPerMin: 300 } });
      const resolve = createPrincipalResolver(services);
      const viaMcp = await resolve({ headers: bearer(token), raw: { url: '/mcp' } } as never);
      expect(viaMcp).toMatchObject({ access: { channel: 'mcp', userId: 'usr_owner' }, actor: { name: 'API token', userId: 'usr_owner', tokenId: null } });
    } finally {
      await close();
    }
  });

  it('REL-AC-06 [api] a wrong, empty or shorter bearer value is 401 invalid_token with the same body; with the token unset every bearer request is 401; a bearer value in the query string is rejected; the token cannot call auth.*', async () => {
    const { token, password } = randomSecrets();
    const db = await migratedTestDb(await createTestDb('token'));
    const { app, close } = await buildTestApp({ db, realAccess: true, env: { PP_API_TOKEN: token, PP_APP_PASSWORD: password } });
    const get = (headers: Record<string, string>, url = '/api/v1/version') => app.inject({ method: 'GET', url, headers: { ...headers, 'x-request-id': 'req_identical_body' } });
    try {
      const bodies = new Set<string>();
      for (const value of [`${token}x`, token.slice(0, -1), 'pp_short', '', ' ', 'usr_system', token.toUpperCase()]) {
        const response = await get({ authorization: `Bearer ${value}` });
        expect(response.statusCode, value.slice(0, 12)).toBe(401);
        expect(response.json()).toMatchObject({ code: 'invalid_token' });
        expect(response.headers['www-authenticate']).toBe('Bearer');
        bodies.add(response.body);
      }
      const other = await get({ authorization: `Basic ${token}` });
      expect([other.statusCode, other.json().code]).toEqual([401, 'invalid_token']);
      bodies.add(other.body);
      expect(bodies.size).toBe(1);
      expect((await get(bearer(token))).statusCode).toBe(200);

      // a bearer value in the query string is rejected, with or without a header, on any route
      expect((await get({}, `/api/v1/version?token=${token}`)).statusCode).toBe(401);
      expect((await get({}, `/api/v1/version?access_token=${token}`)).statusCode).toBe(401);
      expect((await get(bearer(token), `/api/v1/version?token=${token}`)).statusCode).toBe(401);

      // the token cannot call auth.* (all of them are session-only)
      const login = await app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: bearer(token), payload: { password } });
      expect([login.statusCode, login.json().code]).toEqual([403, 'session_required']);
      const session = await get(bearer(token), '/api/v1/auth/session');
      expect([session.statusCode, session.json().code]).toEqual([403, 'session_required']);
      const logout = await app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: bearer(token), payload: {} });
      expect([logout.statusCode, logout.json().code]).toEqual([403, 'session_required']);
      expect(await db.collection('sessions').countDocuments()).toBe(0);
    } finally {
      await close();
    }

    // with PP_API_TOKEN unset (the kill switch) every bearer request is 401, whatever it carries
    const off = await buildTestApp({ db: await migratedTestDb(await createTestDb('token')), realAccess: true, env: {} });
    try {
      for (const value of [token, 'pp_' + 'a'.repeat(32), '']) {
        const response = await off.app.inject({ method: 'GET', url: '/api/v1/version', headers: bearer(value) });
        expect([response.statusCode, response.json().code], value.slice(0, 8)).toEqual([401, 'invalid_token']);
      }
      const services = createServices({ db: off.db });
      const resolve = createPrincipalResolver(services);
      await expect(resolve({ headers: bearer(token), raw: { url: '/mcp' } } as never)).rejects.toMatchObject({ code: 'invalid_token' });
      // the /mcp route itself (P12b): a bearer with the token unset is 401 invalid_token, with WWW-Authenticate
      const route = await off.app.inject({ method: 'POST', url: '/mcp', headers: { ...bearer(token), 'content-type': 'application/json' }, payload: {} });
      expect([route.statusCode, route.json().code, route.headers['www-authenticate']]).toEqual([401, 'invalid_token', 'Bearer']);
      // /mcp never reads a cookie (SEC-053)
      expect(await resolve({ headers: { cookie: 'pp_session=anything' }, raw: { url: '/mcp' } } as never)).toBeNull();
    } finally {
      await off.close();
    }
  });

  it('REL-AC-08 [api] a token plan write without a reason of 5 to 500 characters is 422 reason_required and writes nothing; a session needs none; no write budget applies', async () => {
    const { token, password } = randomSecrets();
    const db = await migratedTestDb(await createTestDb('token'));
    const { app, close } = await buildTestApp({ db, realAccess: true, operations: OPERATIONS, entities: testEntities, env: { PP_API_TOKEN: token, PP_APP_PASSWORD: password } });
    const create = (headers: Record<string, string>, extra: Record<string, unknown> = {}, count = 1) =>
      app.inject({ method: 'POST', url: '/api/v1/test/changes', headers, payload: { operations: Array.from({ length: count }, (_, index) => ({ op: 'create', entity: 'testItems', data: { title: `item ${index}` } })), ...extra } });
    const items = () => db.collection('testItems').countDocuments();
    try {
      for (const extra of [{}, { reason: '' }, { reason: 'four' }, { reason: 'x'.repeat(501) }]) {
        const response = await create(bearer(token), extra);
        expect([response.statusCode, response.json().code], JSON.stringify(extra).slice(0, 20)).toEqual([422, 'reason_required']);
      }
      expect(await items()).toBe(0);
      expect(await db.collection('changeSets').countDocuments()).toBe(0);
      expect((await create(bearer(token), { reason: 'five!' })).statusCode).toBe(200);
      expect((await create(bearer(token), { reason: 'x'.repeat(500) })).statusCode).toBe(200);
      // no write budget: the 101st operation of a request and of a run succeeds (R4-ACCOUNTS owns budgets)
      const big = await create(bearer(token), { reason: 'a hundred and one' }, 101);
      expect(big.statusCode).toBe(200);
      expect(await items()).toBe(103);
      // a browser session needs no reason (the UI clause of REL-AC-08 itself is carried to R2-FORMS)
      const session = await signIn(app, password);
      const csrf = (await app.inject({ method: 'GET', url: '/api/v1/auth/session', headers: { cookie: session.cookie } })).json().data.csrf as string;
      const viaSession = await app.inject({ method: 'POST', url: '/api/v1/test/changes', headers: { cookie: session.cookie, 'x-pp-csrf': csrf, origin: 'http://localhost:3100' }, payload: { operations: [{ op: 'create', entity: 'testItems', data: { title: 'ui' } }] } });
      expect(viaSession.statusCode).toBe(200);
      expect(await db.collection('auditLog').findOne({ 'actor.name': 'Owner', entityType: 'testItems' })).toMatchObject({ channel: 'ui', reason: null });
    } finally {
      await close();
    }
  });
});

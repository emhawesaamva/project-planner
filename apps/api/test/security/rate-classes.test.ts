// SEC-210, SEC-215, SEC-344, API-080, API-081 (OWN-D158): the rate classes of R4-SECURITY, at the owner's values
// (OWN-D155: double those SEC-210 first wrote). Every app here is built with the limits switched on explicitly and on a
// clock the test moves, so the numbers proved are the production defaults and no test waits for a window.
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, describe, expect, it } from 'vitest';
import { RATE_DEFAULTS } from '../../src/config/limits.ts';
import { EnvValidationError, loadEnv } from '../../src/config/env.ts';
import { rateClassOf } from '../../src/http/rate-classes.ts';
import { PRODUCTION_OPERATIONS } from '../../src/registry/index.ts';
import { defineOperation } from '../../src/registry/types.ts';
import { runMigrations } from '../../src/db/migrations.ts';
import { createTestDb, dropTestDbs } from '../support/testdb.ts';
import { buildTestApp, testEnv } from '../support/test-app.ts';
import { migratedTestDb, testEntities } from '../support/test-entity.ts';
import { BASE_TEST_OPERATIONS, ITEM_TEST_OPERATIONS, testEcho } from '../support/test-registry.ts';
import { loadFixture } from '../../../../fixtures/synthetic/loader.ts';
import { TEST_MONGO_URI } from '../support/testdb.ts';
import { ORIGIN, TestClock, csrfOf, randomSecrets, signIn, writeHeaders } from '../support/access.ts';

afterAll(dropTestDbs);

const ON = { PP_RATE_LIMIT_ENABLED: 'true', PP_RATE_GLOBAL_PER_MIN: '6000' };
const codeOf = (response: LightMyRequestResponse): string | undefined => (response.json() as { code?: string }).code;
const headersOf = (response: LightMyRequestResponse): [string, string] => [String(response.headers['x-ratelimit-limit']), String(response.headers['x-ratelimit-remaining'])];

/** Sends `count` requests one after another and fails on the first that is not `status`. */
async function burst(count: number, send: () => Promise<LightMyRequestResponse>, status: number, label: string): Promise<LightMyRequestResponse> {
  let last: LightMyRequestResponse | undefined;
  for (let index = 1; index <= count; index += 1) {
    last = await send();
    if (last.statusCode !== status) throw new Error(`${label}: request ${index} of ${count} answered ${last.statusCode} ${last.body.slice(0, 200)}`);
  }
  return last as LightMyRequestResponse;
}

function expectLimited(response: LightMyRequestResponse, limit: number, label: string): void {
  expect([response.statusCode, codeOf(response)], label).toEqual([429, 'rate_limited']);
  expect(String(response.headers['content-type']), label).toContain('application/problem+json');
  const retry = Number(response.headers['retry-after']);
  expect(Number.isInteger(retry) && retry >= 1 && retry <= 60, `${label}: Retry-After ${String(response.headers['retry-after'])}`).toBe(true);
  expect((response.json() as { retryAfterSeconds: number }).retryAfterSeconds, label).toBe(retry);
  expect(headersOf(response), label).toEqual([String(limit), '0']);
  // SEC-340: the refusal carries the security headers of every API answer, and is never cached
  expect([response.headers['x-content-type-options'], response.headers['cache-control'], typeof response.headers['content-security-policy'], typeof response.headers['x-request-id']], label).toEqual(['nosniff', 'no-store', 'string', 'string']);
}

/** The test registry files every test operation as a read; here a mutating one is a write, as in the production registry. */
const TEST_ITEMS = ITEM_TEST_OPERATIONS.map((operation) => (operation.mutating ? { ...operation, rateLimit: 'write' as const } : operation));

async function restApp(label: string, env: Record<string, string> = {}) {
  const { password, token } = randomSecrets();
  const clock = new TestClock();
  const db = await migratedTestDb(await createTestDb(label));
  const built = await buildTestApp({ db, realAccess: true, clock, entities: testEntities, operations: [...PRODUCTION_OPERATIONS, ...BASE_TEST_OPERATIONS, ...TEST_ITEMS], env: { PP_APP_PASSWORD: password, PP_API_TOKEN: token, ...ON, ...env } });
  const bearer = { authorization: `Bearer ${token}` };
  return { ...built, clock, password, token, bearer };
}

/** SEC-210, SEC-215: the token's 8 requests in flight, REST and MCP together; the session has no such limit. */
async function inFlight(): Promise<void> {
  const { password, token } = randomSecrets();
  const waiting: Array<() => void> = [];
  const slow = defineOperation({
    ...testEcho,
    name: 'system.testSlow',
    summary: 'Answer when released (test only)',
    input: {},
    rest: { method: 'GET', path: '/test/slow', successStatus: 200 },
    examples: [{ name: 'slow', response: { data: { message: 'done' } } }],
    handler: () => new Promise((resolve) => waiting.push(() => resolve({ data: { message: 'done' } }))),
  });
  const db = await createTestDb('rateflight');
  await runMigrations(db);
  const { app, close } = await buildTestApp({ db, realAccess: true, clock: new TestClock(), operations: [...PRODUCTION_OPERATIONS, ...BASE_TEST_OPERATIONS, slow], env: { PP_APP_PASSWORD: password, PP_API_TOKEN: token, ...ON } });
  const bearer = { authorization: `Bearer ${token}` };
  const settle = async (count: number): Promise<void> => {
    for (let tries = 0; tries < 400 && waiting.length < count; tries += 1) await new Promise((resolve) => setTimeout(resolve, 5));
    expect(waiting.length).toBe(count);
  };
  try {
    const flying = Array.from({ length: 8 }, () => app.inject({ method: 'GET', url: '/api/v1/test/slow', headers: bearer }));
    await settle(8);
    const ninth = await app.inject({ method: 'GET', url: '/api/v1/version', headers: bearer });
    expect([ninth.statusCode, codeOf(ninth), ninth.headers['retry-after'], (ninth.json() as { retryAfterSeconds: number }).retryAfterSeconds]).toEqual([429, 'rate_limited', '1', 1]);
    expect(headersOf(ninth)).toEqual(['8', '0']);
    // MCP shares the slots: a ninth request on /mcp that is no tool call is the same 429
    const mcp = await app.inject({ method: 'POST', url: '/mcp', headers: { ...bearer, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' }, payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' } });
    expect([mcp.statusCode, codeOf(mcp), mcp.headers['retry-after']]).toEqual([429, 'rate_limited', '1']);
    // the session is not held by the token's slots, and has no in-flight limit of its own
    const { cookie } = await signIn(app, password);
    expect((await app.inject({ method: 'GET', url: '/api/v1/version', headers: { cookie } })).statusCode).toBe(200);
    const sessionFlying = Array.from({ length: 12 }, () => app.inject({ method: 'GET', url: '/api/v1/test/slow', headers: { cookie } }));
    await settle(20);
    // one request of the token ends (the first the server began, which need not be the first sent): its slot is free at once
    waiting.shift()?.();
    expect((await Promise.race(flying)).statusCode).toBe(200);
    const after = await app.inject({ method: 'GET', url: '/api/v1/version', headers: bearer });
    // the refused ninth was counted in no class: this is the first read counted besides the 8 slow ones (240 - 9 = 231 left)
    expect([after.statusCode, ...headersOf(after)]).toEqual([200, '240', '231']);
    // a request that fails gives its slot back too
    expect((await app.inject({ method: 'GET', url: '/api/v1/test/fail', headers: bearer })).statusCode).toBe(500);
    expect((await app.inject({ method: 'GET', url: '/api/v1/projects/no-such-project', headers: bearer })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/v1/version', headers: bearer })).statusCode).toBe(200);
    while (waiting.length > 0) waiting.shift()?.();
    for (const response of await Promise.all([...flying, ...sessionFlying])) expect(response.statusCode).toBe(200);
    // all eight slots are free again
    const again = Array.from({ length: 8 }, () => app.inject({ method: 'GET', url: '/api/v1/test/slow', headers: bearer }));
    await settle(8);
    while (waiting.length > 0) waiting.shift()?.();
    for (const response of await Promise.all(again)) expect(response.statusCode).toBe(200);
  } finally {
    while (waiting.length > 0) waiting.shift()?.();
    await close();
  }
}

describe('rate classes', () => {
  it('P01-AC-09 [api] rate limits per principal in a rolling minute on an injected clock: the token 240 reads, 60 writes and 20 heavy, the browser session 1200 reads, 240 writes and 40 heavy; each class and each caller has its own bucket; the answer over a limit is 429 rate_limited with Retry-After, retryAfterSeconds and the X-RateLimit headers of the class that applied; a refused write stores nothing and consumes no idempotency key; the token has at most 8 requests in flight; REST and MCP share the token\'s buckets; the per-address limit still holds on the public routes', async () => {
    const { app, clock, password, bearer, db, close } = await restApp('rateclasses');
    try {
      const read = (headers: Record<string, string>) => () => app.inject({ method: 'GET', url: '/api/v1/version', headers });
      const heavy = (headers: Record<string, string>) => () => app.inject({ method: 'GET', url: '/api/v1/search?q=nothing-here', headers });
      const write = (headers: Record<string, string>, key?: string) => () => app.inject({ method: 'POST', url: '/api/v1/test/items', headers: { ...headers, ...(key ? { 'idempotency-key': key } : {}) }, payload: { title: 'counted', reason: 'Counted by the rate-class test' } });

      // ---- the token ----
      const firstRead = await read(bearer)();
      expect([firstRead.statusCode, ...headersOf(firstRead)]).toEqual([200, '240', '239']);
      expect(Number(firstRead.headers['x-ratelimit-reset'])).toBe(Math.ceil((clock.now().getTime() + 60_000) / 1000)); // epoch seconds at which the window has refilled
      const lastRead = await burst(239, read(bearer), 200, 'token reads');
      expect(headersOf(lastRead)).toEqual(['240', '0']);
      expectLimited(await read(bearer)(), 240, 'the 241st read of the token');
      // API-080: MCP is the same bucket: with the reads used up over REST, a request on /mcp that is a read is refused too
      expectLimited(await app.inject({ method: 'POST', url: '/mcp', headers: { ...bearer, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' }, payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' } }), 240, 'a read over MCP after 240 over REST');
      // the classes are separate buckets: with the reads used up, writes and heavy calls are still answered
      const lastWrite = await burst(60, write(bearer), 201, 'token writes');
      expect(headersOf(lastWrite)).toEqual(['60', '0']);
      const items = await db.collection('testItems').countDocuments();
      expect(items).toBe(60);
      const refusedWrite = await write(bearer, 'key-of-a-refused-write')();
      expectLimited(refusedWrite, 60, 'the 61st write of the token');
      expect(await db.collection('testItems').countDocuments()).toBe(items); // SEC-215: nothing was written
      expect(await db.collection('idempotencyKeys').countDocuments({ key: 'key-of-a-refused-write' })).toBe(0); // and no key was consumed
      const lastHeavy = await burst(20, heavy(bearer), 200, 'token heavy');
      expect(headersOf(lastHeavy)).toEqual(['20', '0']);
      expectLimited(await heavy(bearer)(), 20, 'the 21st heavy call of the token');

      // ---- the browser session: its own row, untouched by what the token used ----
      const { cookie } = await signIn(app, password);
      const csrf = await csrfOf(app, cookie); // auth.session is a read of the session
      const session = { cookie };
      const sessionWrite = writeHeaders(cookie, csrf);
      const afterSession = await read(session)();
      expect([afterSession.statusCode, ...headersOf(afterSession)]).toEqual([200, '1200', '1198']);
      await burst(1198, read(session), 200, 'session reads');
      expectLimited(await read(session)(), 1200, 'the 1201st read of the session');
      await burst(240, write(sessionWrite), 201, 'session writes');
      expectLimited(await write(sessionWrite)(), 240, 'the 241st write of the session');
      await burst(40, heavy(session), 200, 'session heavy');
      expectLimited(await heavy(session)(), 40, 'the 41st heavy call of the session');
      // changes.preview (a POST that writes nothing) and plan.sizing are heavy calls, as SEC-210 lists them
      expectLimited(await app.inject({ method: 'POST', url: '/api/v1/changes/preview', headers: sessionWrite, payload: { operations: [] } }), 40, 'changes.preview is heavy');
      expectLimited(await app.inject({ method: 'GET', url: '/api/v1/plan/sizing/no-such-project', headers: session }), 40, 'plan.sizing is heavy');
      // a second session of the same owner has buckets of its own (the key is the session)
      const other = await signIn(app, password);
      expect((await read({ cookie: other.cookie })()).statusCode).toBe(200);
      // sign-in and sign-out are in no class: a session that used up every class can still sign out
      const out = await app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: sessionWrite });
      expect(out.statusCode).toBe(204);

      // ---- the window rolls: 59 s later nothing has refilled, at 60 s all of it has ----
      clock.advance(59_000);
      expect((await read(bearer)()).statusCode).toBe(429);
      expect(Number((await read(bearer)()).headers['retry-after'])).toBe(1);
      clock.advance(1_000);
      expect((await read(bearer)()).statusCode).toBe(200);
      expect((await heavy(bearer)()).statusCode).toBe(200);
      // the key of the refused write was never stored: the same key now creates, and is no replay
      const retried = await write(bearer, 'key-of-a-refused-write')();
      expect([retried.statusCode, retried.headers['idempotent-replayed']]).toEqual([201, undefined]);

      // ---- a request refused before it is counted uses nothing: a wrong token, a session write without the CSRF header ----
      expect((await app.inject({ method: 'GET', url: '/api/v1/version', headers: { authorization: 'Bearer pp_wrong' } })).statusCode).toBe(401);
      const noCsrf = await app.inject({ method: 'POST', url: '/api/v1/test/items', headers: { cookie: other.cookie, origin: ORIGIN }, payload: { title: 'refused', reason: 'Refused before it is counted' } });
      expect([noCsrf.statusCode, noCsrf.headers['x-ratelimit-limit']]).toEqual([403, '6000']); // only the global window was counted
    } finally {
      await close();
    }

    // ---- the per-address limit of the public routes is the global one and is not switched by the classes ----
    const publicApp = await restApp('ratepublic', { PP_RATE_GLOBAL_PER_MIN: '60', PP_TRUSTED_PROXY: '127.0.0.1' });
    try {
      const anonymous = () => publicApp.app.inject({ method: 'GET', url: '/api/v1/auth/session', remoteAddress: '198.51.100.44' });
      await burst(60, anonymous, 200, 'anonymous reads of a public route');
      expectLimited(await anonymous(), 60, 'the 61st request of one address');
      const health = await publicApp.app.inject({ method: 'GET', url: '/readyz', remoteAddress: '198.51.100.44' });
      expect(health.statusCode).toBe(429);
      expect((await publicApp.app.inject({ method: 'GET', url: '/api/v1/auth/session', remoteAddress: '198.51.100.45' })).statusCode).toBe(200);
    } finally {
      await publicApp.close();
    }
    await inFlight();
  }, 120_000);

  it('OWN-D158-AC-01 [api] SEC-210, SEC-215: the token has at most 8 requests in flight; the 9th answers 429 rate_limited with Retry-After 1 and is counted in no class; a slot is free again as soon as a request ends, also one that failed; the browser session has no such limit', async () => { await inFlight(); });

  it('OWN-D158-AC-02 [unit] SEC-210, SEC-344, OPS-007: the production defaults are the owner\'s values; PP_RATE_LIMIT_ENABLED=false is refused outside NODE_ENV=test; the PP_RATE_TOKEN_* variables lower the token\'s limits and are refused when they would raise them; the registry classes are those of SEC-210', () => {
    const production = { NODE_ENV: 'production', PP_PUBLIC_BASE_URL: 'https://plan.internal.test', PP_MONGODB_URI: 'mongodb://127.0.0.1:27017/?replicaSet=rs0', PP_MONGODB_USERNAME: 'app_user', PP_MONGODB_PASSWORD: 'db-password-for-tests-only', PP_SESSION_SECRET: 'a'.repeat(48), PP_TRUSTED_PROXY: '10.0.0.2', PP_APP_PASSWORD: 'p'.repeat(12) };
    const problems = (source: Record<string, string>): string[] => {
      try {
        loadEnv(source);
      } catch (error) {
        if (error instanceof EnvValidationError) return error.problems.map((problem) => problem.name);
        throw error;
      }
      return [];
    };
    expect(RATE_DEFAULTS).toEqual({ enabled: true, session: { read: 1200, write: 240, heavy: 40 }, token: { read: 240, write: 60, heavy: 20, concurrency: 8 } });
    expect(loadEnv(production).rateLimits).toEqual(RATE_DEFAULTS);
    expect(loadEnv({ ...production, NODE_ENV: 'development', PP_PUBLIC_BASE_URL: 'http://127.0.0.1:5173' }).rateLimits).toEqual(RATE_DEFAULTS);
    // the switch: off only in a test process
    expect(problems({ ...production, PP_RATE_LIMIT_ENABLED: 'false' })).toEqual(['PP_RATE_LIMIT_ENABLED']);
    expect(problems({ ...production, NODE_ENV: 'development', PP_PUBLIC_BASE_URL: 'http://127.0.0.1:5173', PP_RATE_LIMIT_ENABLED: 'false' })).toEqual(['PP_RATE_LIMIT_ENABLED']);
    expect(problems({ ...production, PP_RATE_LIMIT_ENABLED: 'off' })).toEqual(['PP_RATE_LIMIT_ENABLED']);
    expect(loadEnv({ ...production, PP_RATE_LIMIT_ENABLED: 'true' }).rateLimits.enabled).toBe(true);
    expect(testEnv().rateLimits.enabled).toBe(false); // the test helper's own default, and the only place it is off
    expect(testEnv({ PP_RATE_LIMIT_ENABLED: 'true' }).rateLimits).toEqual(RATE_DEFAULTS);
    // lower only
    expect(loadEnv({ ...production, PP_RATE_TOKEN_READ_PER_MIN: '100', PP_RATE_TOKEN_WRITE_PER_MIN: '10', PP_RATE_TOKEN_HEAVY_PER_MIN: '5', PP_RATE_TOKEN_CONCURRENCY: '2' }).rateLimits.token).toEqual({ read: 100, write: 10, heavy: 5, concurrency: 2 });
    for (const [name, bad] of [['PP_RATE_TOKEN_READ_PER_MIN', '241'], ['PP_RATE_TOKEN_WRITE_PER_MIN', '61'], ['PP_RATE_TOKEN_HEAVY_PER_MIN', '21'], ['PP_RATE_TOKEN_CONCURRENCY', '9'], ['PP_RATE_TOKEN_READ_PER_MIN', '0'], ['PP_RATE_TOKEN_HEAVY_PER_MIN', '2.5'], ['PP_RATE_TOKEN_CONCURRENCY', 'many']] as const) {
      expect(problems({ ...production, [name]: bad }), `${name}=${bad}`).toEqual([name]);
    }
    // the classes of the registry: heavy is exactly the list of SEC-210 that exists; a mutating operation is a write; sign-in and sign-out are in none
    const heavy = PRODUCTION_OPERATIONS.filter((operation) => rateClassOf(operation) === 'heavy').map((operation) => operation.name).sort();
    expect(heavy).toEqual(['changes.preview', 'plan.finishBy', 'plan.sizing', 'search.query']);
    expect(PRODUCTION_OPERATIONS.filter((operation) => rateClassOf(operation) === null).map((operation) => operation.name).sort()).toEqual(['auth.login', 'auth.logout']);
    for (const operation of PRODUCTION_OPERATIONS) {
      if (heavy.includes(operation.name) || rateClassOf(operation) === null) continue;
      expect(rateClassOf(operation), operation.name).toBe(operation.mutating ? 'write' : 'read');
    }
  });

  it('OWN-D158-AC-03 [api] SEC-210: a lowered token limit is the one enforced and named in the headers, and the session keeps its own', async () => {
    const { app, password, bearer, close } = await restApp('ratelowered', { PP_RATE_TOKEN_READ_PER_MIN: '3', PP_RATE_TOKEN_CONCURRENCY: '1' });
    try {
      const read = (headers: Record<string, string>) => () => app.inject({ method: 'GET', url: '/api/v1/version', headers });
      const third = await burst(3, read(bearer), 200, 'lowered reads');
      expect(headersOf(third)).toEqual(['3', '0']);
      expectLimited(await read(bearer)(), 3, 'the 4th read');
      const { cookie } = await signIn(app, password);
      expect(headersOf(await read({ cookie })())).toEqual(['1200', '1199']);
    } finally {
      await close();
    }
  });
  it('S12-6 [mcp] limits: given 60 mutating tool calls in one minute, the 61st is the tool error rate_limited with retryAfterSeconds, over HTTP 200 with the X-RateLimit headers of the write class, while read tools still answer; a dry run is a heavy call; REST and MCP share the token\'s buckets; a request that is no tool call answers HTTP 429 over the read limit; the refusal leaves the rate.limited log line with the tool and the class', async () => {
    const { token } = randomSecrets();
    const clock = new TestClock();
    const lines: string[] = [];
    const logStream = { write: (chunk: string) => { lines.push(chunk); return true; } } as unknown as NodeJS.WritableStream;
    const db = await createTestDb('ratemcp');
    await runMigrations(db);
    await loadFixture(db, { target: 'plan', uri: TEST_MONGO_URI, dbName: db.databaseName, nodeEnv: 'test' });
    const { app, close } = await buildTestApp({ db, realAccess: true, clock, logStream, env: { PP_API_TOKEN: token, PP_LOG_LEVEL: 'warn', ...ON } });
    const bearer = { authorization: `Bearer ${token}` };
    const rpc = (method: string, params?: unknown) => app.inject({ method: 'POST', url: '/mcp', headers: { ...bearer, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' }, payload: { jsonrpc: '2.0', id: 1, method, ...(params !== undefined ? { params } : {}) } });
    const tool = (name: string, args: Record<string, unknown>) => rpc('tools/call', { name, arguments: args });
    const resultOf = (response: LightMyRequestResponse) => (response.json() as { result: { isError?: boolean; structuredContent: Record<string, unknown> } }).result;
    try {
      // 60 mutating calls: each creates a project
      for (let index = 1; index <= 60; index += 1) {
        const made = await tool('create_project', { key: `rate-${index}`, title: `Rate ${index}`, reason: 'Owner asked for this on 2026-12-05' });
        if (made.statusCode !== 200 || resultOf(made).isError) throw new Error(`write ${index}: ${made.body.slice(0, 300)}`);
        if (index === 60) expect(headersOf(made)).toEqual(['60', '0']);
      }
      const created = await db.collection('projects').countDocuments({ key: /^rate-/ });
      expect(created).toBe(60);
      // the 61st: a tool error the model can read, not a transport failure
      const refused = await tool('create_project', { key: 'rate-61', title: 'Rate 61', reason: 'Owner asked for this on 2026-12-05' });
      expect(refused.statusCode).toBe(200);
      const error = resultOf(refused);
      expect([error.isError, error.structuredContent.code, error.structuredContent.status, error.structuredContent.retryAfterSeconds]).toEqual([true, 'rate_limited', 429, 60]);
      expect(headersOf(refused)).toEqual(['60', '0']);
      expect(await db.collection('projects').countDocuments({ key: /^rate-/ })).toBe(created);
      // the log line of the refusal: the tool, its operation and the class; no argument
      const logged = lines.map((line) => JSON.parse(line) as Record<string, unknown>).filter((record) => record.event === 'rate.limited');
      expect(logged).toHaveLength(1);
      expect(logged[0]).toMatchObject({ msg: 'security event', event: 'rate.limited', code: 'rate_limited', status: 429, method: 'POST', route: '/mcp', operation: 'projects.create', tool: 'create_project', principal: 'token', limit: 'write', retryAfterSeconds: 60 });
      expect(lines.join('').includes('rate-61')).toBe(false);
      // read tools still answer, in their own class
      const listed = await tool('list_projects', {});
      expect([listed.statusCode, resultOf(listed).isError ?? false, ...headersOf(listed)]).toEqual([200, false, '240', '239']);
      // REST shares the buckets: the token's REST write is refused too, as an HTTP 429
      const rest = await app.inject({ method: 'POST', url: '/api/v1/projects', headers: bearer, payload: { key: 'rate-rest', title: 'Rate REST' } });
      expect([rest.statusCode, codeOf(rest), ...headersOf(rest)]).toEqual([429, 'rate_limited', '60', '0']);
      // a dry run writes nothing and is a heavy call (MCP-053): 20 a minute, the 21st is refused while the write bucket is not touched
      for (let index = 1; index <= 20; index += 1) {
        const dry = await tool('create_project', { key: `dry-${index}`, title: `Dry ${index}`, reason: 'Owner asked for this on 2026-12-05', dryRun: true });
        if (dry.statusCode !== 200 || resultOf(dry).isError) throw new Error(`dry run ${index}: ${dry.body.slice(0, 300)}`);
        if (index === 20) expect(headersOf(dry)).toEqual(['20', '0']);
      }
      const dryRefused = await tool('create_project', { key: 'dry-21', title: 'Dry 21', reason: 'Owner asked for this on 2026-12-05', dryRun: true });
      expect([dryRefused.statusCode, resultOf(dryRefused).isError, resultOf(dryRefused).structuredContent.code, ...headersOf(dryRefused)]).toEqual([200, true, 'rate_limited', '20', '0']);
      expect((await tool('search', { q: 'rate' })).json()).toMatchObject({ result: { isError: true, structuredContent: { code: 'rate_limited' } } }); // search is heavy too
      // every other method is a read of the token: tools/list is counted, and over the limit it is HTTP 429 with Retry-After
      const list = await rpc('tools/list');
      expect([list.statusCode, ...headersOf(list)]).toEqual([200, '240', '238']);
      for (let index = 0; index < 238; index += 1) {
        const response = await app.inject({ method: 'GET', url: '/api/v1/version', headers: bearer });
        if (response.statusCode !== 200) throw new Error(`read ${index}: ${response.statusCode}`);
      }
      const over = await rpc('tools/list');
      expect([over.statusCode, codeOf(over), over.headers['retry-after'], ...headersOf(over)]).toEqual([429, 'rate_limited', '60', '240', '0']);
      const readRefused = await tool('list_projects', {});
      expect([readRefused.statusCode, resultOf(readRefused).structuredContent.code]).toEqual([200, 'rate_limited']);
      // a minute later everything answers again
      clock.advance(60_000);
      const again = await tool('create_project', { key: 'rate-61', title: 'Rate 61', reason: 'Owner asked for this on 2026-12-05' });
      expect([again.statusCode, resultOf(again).isError ?? false]).toEqual([200, false]);
      expect((await rpc('tools/list')).statusCode).toBe(200);
      expect(lines.join('').includes(token)).toBe(false);
    } finally {
      await close();
    }
  }, 120_000);
});

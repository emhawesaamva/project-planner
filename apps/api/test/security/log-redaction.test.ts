// SEC-430, SEC-431, SEC-631, OPS-400, OPS-401 (OWN-D154): the log-redaction audit. The canary values (a password, a token, a
// session cookie, a stored field value) are random per run and are searched for, as substrings, in every captured log line and
// every response; the security lines are compared key by key, so a new field cannot slip into one unseen.
import type { LightMyRequestResponse } from 'fastify';
import { z } from 'zod';
import { afterAll, describe, expect, it } from 'vitest';
import { describeError, scrubMessage } from '../../src/http/security-log.ts';
import { PRODUCTION_OPERATIONS } from '../../src/registry/index.ts';
import { defineOperation } from '../../src/registry/types.ts';
import { ORIGIN, csrfOf, randomSecrets, signIn, writeHeaders } from '../support/access.ts';
import { buildTestApp } from '../support/test-app.ts';
import { migratedTestDb, testEntities } from '../support/test-entity.ts';
import { BASE_TEST_OPERATIONS, ITEM_TEST_OPERATIONS } from '../support/test-registry.ts';
import { createTestDb, dropTestDbs } from '../support/testdb.ts';
import { startHarness } from '../p12/harness.ts';
import { rawExchange } from './raw-http.ts';

afterAll(dropTestDbs);

const FIELD_CANARY = `field-value-${Math.random().toString(36).slice(2)}-canary`;

/** An error shaped like the driver's duplicate-key error: the refused values are in the message and in four own properties. */
function driverError(secrets: string[]): Error {
  const [password = '', token = '', session = ''] = secrets;
  const error = new Error(`E11000 duplicate key error collection: pp_x.people index: email_1 dup key: { email: "${FIELD_CANARY}" } sent '${password}' with ${token}`) as Error & Record<string, unknown>;
  error.name = 'MongoServerError';
  error.code = 11000;
  error.codeName = 'DuplicateKey';
  error.keyValue = { email: FIELD_CANARY, password };
  error.errInfo = { details: { schemaRulesNotSatisfied: [{ consideredValue: FIELD_CANARY }] } };
  error.writeErrors = [{ op: { notes: `${FIELD_CANARY} ${token}` } }];
  error.errorResponse = { errmsg: `dup key: { email: "${FIELD_CANARY}" }`, cookie: session };
  error.cause = new Error(`inner ${FIELD_CANARY} ${session}`);
  return error;
}

function failingOperation(secrets: string[]) {
  return defineOperation({
    name: 'system.testDriverFail',
    area: 'system',
    summary: 'Throw a driver-shaped error (test only)',
    description: 'Fails with an error that carries stored values, to prove the log does not get them. Registered only in tests.',
    input: {},
    output: z.strictObject({}),
    outputKind: 'json',
    rest: { method: 'GET', path: '/test/driver-fail', successStatus: 200 },
    mcp: null,
    authz: { minRole: 'viewer', scopes: ['read'], group: 'G03', restricted: 'n/a' },
    mutating: false,
    planWrite: false,
    concurrency: 'none',
    idempotency: 'natural',
    audit: 'none',
    rateLimit: 'read',
    audience: 'n/a',
    asOf: false,
    examples: [{ name: 'never', response: { data: {} } }],
    since: '1.0',
    handler: async () => {
      throw driverError(secrets);
    },
  });
}

interface Capture {
  lines: string[];
  logStream: NodeJS.WritableStream;
  records(): Record<string, unknown>[];
}

function capture(): Capture {
  const lines: string[] = [];
  return {
    lines,
    logStream: { write: (chunk: string) => void lines.push(chunk) } as unknown as NodeJS.WritableStream,
    records: () => lines.flatMap((line) => line.split('\n').filter(Boolean)).map((line) => JSON.parse(line) as Record<string, unknown>),
  };
}

/** The keys of a log record besides the ones pino always writes. */
const ownKeys = (record: Record<string, unknown>): string[] => Object.keys(record).filter((key) => !['level', 'time', 'pid', 'hostname', 'msg'].includes(key)).sort();

describe('the log-redaction audit', () => {
  it('OWN-D154-AC-01 [api] SEC-631: the canary reaches the 5xx path: an unexpected driver error that carries a password, a token, a session cookie and a stored field value answers the bare 500 and leaves one error line with the request id, the error class, code and stack frames and none of those values; no log line at trace level names Authorization, Cookie or Set-Cookie', async () => {
    const { password, token } = randomSecrets();
    const log = capture();
    const db = await migratedTestDb(await createTestDb('logfail'));
    const secrets = [password, token, ''];
    const { app, close } = await buildTestApp({ db, realAccess: true, logStream: log.logStream, entities: testEntities, operations: [...PRODUCTION_OPERATIONS, ...BASE_TEST_OPERATIONS, ...ITEM_TEST_OPERATIONS, failingOperation(secrets)], env: { PP_APP_PASSWORD: password, PP_API_TOKEN: token, PP_LOG_LEVEL: 'trace' } });
    const bodies: string[] = [];
    const seen = async (promise: PromiseLike<LightMyRequestResponse>): Promise<LightMyRequestResponse> => {
      const response = await promise;
      bodies.push(response.body, JSON.stringify({ ...response.headers, 'set-cookie': undefined }));
      return response;
    };
    try {
      const { cookie } = await signIn(app, password);
      secrets[2] = cookie.split('=')[1] ?? '';
      expect(secrets[2].length).toBeGreaterThan(20);
      const csrf = await csrfOf(app, cookie);

      // the 5xx path, by the token and by the session: the driver-shaped error and the plain one of the test registry
      for (const headers of [{ authorization: `Bearer ${token}` }, { cookie }]) {
        for (const url of ['/api/v1/test/driver-fail', '/api/v1/test/fail']) {
          const failed = await seen(app.inject({ method: 'GET', url, headers }));
          expect([failed.statusCode, failed.headers['content-type']], url).toEqual([500, 'application/problem+json; charset=utf-8']);
          expect(failed.json()).toEqual({ type: 'about:blank', title: 'Internal error', status: 500, detail: 'An internal error occurred.', instance: url, code: 'internal', requestId: failed.headers['x-request-id'] });
        }
      }
      // requests whose headers, query and body carry the canaries, answered and refused
      await seen(app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: { origin: ORIGIN }, payload: { password: `${password}x` } }));
      await seen(app.inject({ method: 'GET', url: `/api/v1/version?token=${token}&password=${password}`, headers: { cookie } }));
      await seen(app.inject({ method: 'GET', url: '/api/v1/version', headers: { authorization: `Bearer ${token}x` } }));
      await seen(app.inject({ method: 'POST', url: '/api/v1/test/items', headers: writeHeaders(cookie, csrf), payload: { title: 'kept', note: FIELD_CANARY } }));
      await seen(app.inject({ method: 'POST', url: '/api/v1/test/items', headers: { cookie, origin: ORIGIN }, payload: { title: 'refused', note: FIELD_CANARY } }));
      await seen(app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: writeHeaders(cookie, csrf) }));
    } finally {
      await close();
    }

    const records = log.records();
    const errors = records.filter((record) => record.level === 50);
    expect(errors.map((record) => record.msg)).toEqual(['unhandled error', 'unhandled error', 'unhandled error', 'unhandled error']);
    const driver = errors[0] as { reqId: string; error: { type: string; code: number; codeName: string; message: string; stack: string[]; cause: string } };
    expect(ownKeys(driver)).toEqual(['error', 'reqId']);
    expect(Object.keys(driver.error).sort()).toEqual(['cause', 'code', 'codeName', 'message', 'stack', 'type']);
    expect([driver.error.type, driver.error.code, driver.error.codeName, driver.error.cause]).toEqual(['MongoServerError', 11000, 'DuplicateKey', 'Error']);
    expect(driver.error.message).toBe('E11000 duplicate key error collection: pp_x.people index: email_1 dup key: {…} sent "…" with [redacted]');
    expect(driver.error.stack.length).toBeGreaterThan(0);
    expect(driver.error.stack.every((frame) => frame.startsWith('at '))).toBe(true);
    expect(driver.reqId).toMatch(/^req_[0-9A-HJKMNP-TV-Z]{26}$/);
    // the plain error keeps what says where it broke
    expect((errors[1] as { error: { type: string; message: string } }).error).toMatchObject({ type: 'Error', message: 'boom: /etc/secret-path driver connection detail, collection auditLog' });

    const everything = `${log.lines.join('')}\n${bodies.join('\n')}`;
    expect(log.lines.length).toBeGreaterThan(20); // trace level: every request is logged
    for (const [name, value] of Object.entries({ password, token, sessionValue: secrets[2] ?? '' })) expect(everything.includes(value), name).toBe(false);
    // the stored field value is in the answer of the write that stored it, and in no log line
    expect(log.lines.join('').includes(FIELD_CANARY)).toBe(false);
    // SEC-631: the three header names appear in no log line, in any spelling
    for (const line of log.lines) expect(/authorization|cookie/i.test(line), line.slice(0, 200)).toBe(false);
    // OPS-400: the request line of the log is the route template, never the URL
    const incoming = records.filter((record) => record.msg === 'incoming request');
    expect(incoming.length).toBeGreaterThan(8);
    for (const record of incoming) expect(Object.keys(record.req as object).sort()).toEqual(['method', 'route']);
  });

  it('OWN-D154-AC-02 [api] SEC-431, OPS-401: a failed sign-in, a blocked sign-in, a refused token, a denied call and a rate-limit rejection each leave one warn line with exactly the fields event, code, status, method, route, operation and principal, plus reason, limit, throttle, retryAfterSeconds and the client address where they apply; a 401 without a credential, a 404, a 422 and an allowed write leave none; no line holds a secret', async () => {
    const { password, token } = randomSecrets();
    const log = capture();
    const db = await migratedTestDb(await createTestDb('logsec'));
    const { app, close } = await buildTestApp({ db, realAccess: true, logStream: log.logStream, entities: testEntities, operations: [...PRODUCTION_OPERATIONS, ...BASE_TEST_OPERATIONS, ...ITEM_TEST_OPERATIONS], env: { PP_APP_PASSWORD: password, PP_API_TOKEN: token, PP_LOG_LEVEL: 'warn', PP_RATE_GLOBAL_PER_MIN: '60' } });
    const security = (): Record<string, unknown>[] => log.records().filter((record) => record.msg === 'security event');
    const last = (): Record<string, unknown> => {
      const all = security();
      const { level, time, pid, hostname, msg, reqId, ...rest } = all[all.length - 1] ?? {};
      expect([level, msg, typeof time, typeof pid, typeof hostname]).toEqual([40, 'security event', 'number', 'number', 'string']);
      expect(reqId).toMatch(/^req_[0-9A-HJKMNP-TV-Z]{26}$/);
      return rest;
    };
    try {
      const { cookie } = await signIn(app, password, { remoteAddress: '198.51.100.20' });
      const csrf = await csrfOf(app, cookie);
      expect(security()).toEqual([]);

      // a failed sign-in: the address and what the throttle did with it
      const login = (remoteAddress: string, value: string) => app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: { origin: ORIGIN }, payload: { password: value }, remoteAddress });
      expect((await login('198.51.100.7', `${password}x`)).statusCode).toBe(401);
      expect(last()).toEqual({ event: 'auth.signin_failed', code: 'invalid_credentials', status: 401, method: 'POST', route: '/api/v1/auth/login', operation: 'auth.login', principal: 'anonymous', throttle: 'counted', ip: '198.51.100.7' });
      // the tenth failure is still counted; the eleventh attempt is blocked, right password or not
      for (let attempt = 2; attempt <= 10; attempt += 1) expect((await login('198.51.100.7', 'wrong-password-value')).statusCode).toBe(401);
      expect((await login('198.51.100.7', password)).statusCode).toBe(429);
      expect(last()).toEqual({ event: 'auth.signin_blocked', code: 'rate_limited', status: 429, method: 'POST', route: '/api/v1/auth/login', operation: 'auth.login', principal: 'anonymous', limit: 'signin', throttle: 'blocked', retryAfterSeconds: 900, ip: '198.51.100.7' });
      expect(security().filter((line) => line.event === 'auth.signin_failed')).toHaveLength(10);

      // a bearer value that is not the token
      expect((await app.inject({ method: 'GET', url: '/api/v1/projects', headers: { authorization: `Bearer ${token}x` }, remoteAddress: '198.51.100.8' })).statusCode).toBe(401);
      expect(last()).toEqual({ event: 'auth.token_rejected', code: 'invalid_token', status: 401, method: 'GET', route: '/api/v1/projects', operation: 'projects.list', principal: 'anonymous', ip: '198.51.100.8' });

      // denied calls (403): which check refused, the class of the caller, and no address
      const before = security().length;
      expect((await app.inject({ method: 'POST', url: '/api/v1/test/items', headers: { cookie, origin: ORIGIN }, payload: { title: 'x' }, remoteAddress: '198.51.100.9' })).statusCode).toBe(403);
      expect(last()).toEqual({ event: 'access.denied', code: 'csrf_failed', status: 403, method: 'POST', route: '/api/v1/test/items', operation: 'system.testItemCreate', principal: 'session', reason: 'csrf_token_invalid' });
      expect((await app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: { authorization: `Bearer ${token}` }, remoteAddress: '198.51.100.9' })).statusCode).toBe(403);
      expect(last()).toEqual({ event: 'access.denied', code: 'session_required', status: 403, method: 'POST', route: '/api/v1/auth/logout', operation: 'auth.logout', principal: 'token' });
      expect((await app.inject({ method: 'GET', url: '/api/v1/projects', headers: { cookie, host: 'other.example.test' }, remoteAddress: '198.51.100.9' })).statusCode).toBe(403);
      expect(last()).toEqual({ event: 'access.denied', code: 'forbidden', status: 403, method: 'GET', route: '/api/v1/projects', operation: 'projects.list', principal: 'anonymous', reason: 'host_not_allowed' });
      expect((await app.inject({ method: 'OPTIONS', url: '/api/v1/projects', headers: { origin: 'https://other.example.test' }, remoteAddress: '198.51.100.9' })).statusCode).toBe(403);
      expect(last()).toMatchObject({ event: 'access.denied', code: 'forbidden', reason: 'origin_not_allowed', principal: 'anonymous' });
      expect(security().length).toBe(before + 4);

      // not security events: no credential, an unknown record, a refused value, a write that is allowed
      const quiet = security().length;
      expect((await app.inject({ method: 'GET', url: '/api/v1/projects', remoteAddress: '198.51.100.9' })).statusCode).toBe(401);
      expect((await app.inject({ method: 'GET', url: '/api/v1/projects/no-such-project', headers: { cookie }, remoteAddress: '198.51.100.9' })).statusCode).toBe(404);
      expect((await app.inject({ method: 'GET', url: '/api/v1/projects?nonsense=1', headers: { cookie }, remoteAddress: '198.51.100.9' })).statusCode).toBe(422);
      expect((await app.inject({ method: 'POST', url: '/api/v1/test/items', headers: writeHeaders(cookie, csrf), payload: { title: 'allowed' }, remoteAddress: '198.51.100.9' })).statusCode).toBe(201);
      expect(security().length).toBe(quiet);

      // the global limit (60 a minute here): the rejection names the limit, the address and the wait
      let limited: LightMyRequestResponse | undefined;
      for (let request = 0; request < 61 && !limited; request += 1) {
        const response = await app.inject({ method: 'GET', url: '/api/v1/version', headers: { authorization: `Bearer ${token}` }, remoteAddress: '198.51.100.30' });
        if (response.statusCode === 429) limited = response;
      }
      expect(limited?.json().code).toBe('rate_limited');
      expect(last()).toEqual({ event: 'rate.limited', code: 'rate_limited', status: 429, method: 'GET', route: '/api/v1/version', operation: 'system.version', principal: 'anonymous', limit: 'global', retryAfterSeconds: 60, ip: '198.51.100.30' });
      // the problem body does not gain the log-only facts
      expect(Object.keys(limited?.json() as object).sort()).toEqual(['code', 'detail', 'instance', 'requestId', 'retryAfterSeconds', 'status', 'title', 'type']);
    } finally {
      await close();
    }
    const everything = log.lines.join('');
    expect(everything.includes(password)).toBe(false);
    expect(everything.includes(token)).toBe(false);
    expect(/authorization|cookie|wrong-password-value/i.test(everything)).toBe(false);
    // nothing but the security lines was logged at warn
    expect(log.records().every((record) => record.msg === 'security event')).toBe(true);
  });

  it('OWN-D154-AC-03 [mcp] OPS-401: a tool call that is refused (a delete without allowDeletes) leaves the warn line with the tool and its operation, and the line does not hold the arguments or the token', async () => {
    const log = capture();
    const h = await startHarness('logmcp', { PP_LOG_LEVEL: 'warn' }, { logStream: log.logStream });
    try {
      const client = await h.connect();
      const marker = `argument-${Math.random().toString(36).slice(2)}-canary`;
      const refused = await client.callTool({ name: 'delete_project', arguments: { projectRef: 'no-such-project', expectedVersion: 1, reason: marker } });
      expect(refused.isError).toBe(true);
      expect((refused.structuredContent as { code: string }).code).toBe('field_not_permitted');
      const lines = log.records().filter((record) => record.msg === 'security event');
      expect(lines).toHaveLength(1);
      const { level, time, pid, hostname, msg, reqId, ...line } = lines[0] ?? {};
      void time; void pid; void hostname; void msg;
      expect(level).toBe(40);
      expect(String(reqId)).toMatch(/^req_delete_project_/);
      expect(line).toEqual({ event: 'access.denied', code: 'field_not_permitted', status: 403, method: 'POST', route: '/mcp', operation: 'projects.delete', tool: 'delete_project', principal: 'token', reason: 'field_not_permitted' });
      expect(log.lines.join('').includes(marker)).toBe(false);
      expect(log.lines.join('').includes(h.token)).toBe(false);
    } finally {
      await h.close();
    }
  });

  it('OWN-D154-AC-04 [api] SEC-304, SEC-340: a request the HTTP parser refuses is answered on the socket as a problem document with the security headers and a request id, and its raw bytes (the headers among them) reach no log line at trace level', async () => {
    const { token } = randomSecrets();
    const log = capture();
    const { app, close } = await buildTestApp({ logStream: log.logStream, env: { PP_LOG_LEVEL: 'trace' } });
    try {
      await app.listen({ host: '127.0.0.1', port: 0 });
      const port = (app.server.address() as { port: number }).port;
      const cases: [string, string, number, string][] = [
        ['an unknown protocol version', `GET /api/v1/projects HTTP/9.9\r\nHost: localhost:3100\r\nAuthorization: Bearer ${token}\r\n\r\n`, 400, 'bad_request'],
        ['no request line', `NOT A REQUEST\r\nAuthorization: Bearer ${token}\r\n\r\n`, 400, 'bad_request'],
        ['a space in the path', `GET /api/v1/pro jects HTTP/1.1\r\nHost: localhost:3100\r\nAuthorization: Bearer ${token}\r\n\r\n`, 400, 'bad_request'],
        ['two Content-Length headers', `POST /api/v1/projects HTTP/1.1\r\nHost: localhost:3100\r\nAuthorization: Bearer ${token}\r\nContent-Length: 2\r\nContent-Length: 3\r\n\r\n{}`, 400, 'bad_request'],
        ['a header block over 16 KiB', `GET /api/v1/projects HTTP/1.1\r\nHost: localhost:3100\r\nAuthorization: Bearer ${token}\r\nX-Big: ${'b'.repeat(20_000)}\r\n\r\n`, 431, 'header_too_large'],
      ];
      for (const [name, text, status, code] of cases) {
        const { status: answered, headers, body } = await rawExchange(port, text);
        expect(answered, name).toBe(status);
        expect(headers['content-type'], name).toBe('application/problem+json; charset=utf-8');
        expect([headers['content-security-policy']?.startsWith("default-src 'none'"), headers['x-content-type-options'], headers['x-frame-options'], headers['referrer-policy'], headers['cache-control'], headers.connection], name).toEqual([true, 'nosniff', 'DENY', 'no-referrer', 'no-store', 'close']);
        const problem = JSON.parse(body) as Record<string, unknown>;
        expect(problem, name).toEqual({ type: `urn:pp:problem:${code}`, title: problem.title, status, detail: problem.detail, instance: '/', code, requestId: headers['x-request-id'] });
        expect(String(problem.requestId), name).toMatch(/^req_[0-9A-HJKMNP-TV-Z]{26}$/);
        expect(Number(headers['content-length']), name).toBe(Buffer.byteLength(body));
      }
    } finally {
      await close();
    }
    const clientErrors = log.records().filter((record) => record.msg === 'client error');
    expect(clientErrors).toHaveLength(5);
    for (const record of clientErrors) expect(Object.keys(record.error as object).sort()).toEqual(['code', 'message', 'stack', 'type']);
    const everything = log.lines.join('');
    expect(everything.includes(token)).toBe(false);
    expect(/authorization|rawPacket/i.test(everything)).toBe(false);
  });

  it('OWN-D154-AC-05 [unit] SEC-430: the description of an error keeps its class, code and stack frames and drops every quoted, braced, bracketed and token-shaped part of its message and every other property', () => {
    expect(scrubMessage('Cannot read properties of undefined (reading \'title\')')).toBe('Cannot read properties of undefined (reading "…")');
    expect(scrubMessage('Unexpected token \'p\', "password=hunter" is not valid JSON')).toBe('Unexpected token "…", "…" is not valid JSON');
    expect(scrubMessage('Document failed validation: { a: { b: "x" } } and [ 1, 2 ] end')).toBe('Document failed validation: {…} and […] end');
    expect(scrubMessage(`leaked pp_${'A'.repeat(43)} here`)).toBe('leaked [redacted] here');
    expect(scrubMessage('line one\nline two\u0000end')).toBe('line one line two end');
    expect(scrubMessage('x'.repeat(400))).toHaveLength(301);
    expect(scrubMessage('connect ECONNREFUSED 127.0.0.1:27017')).toBe('connect ECONNREFUSED 127.0.0.1:27017');

    const described = describeError(driverError(['pw-value-one', `pp_${'T'.repeat(40)}`, 'session-value-one']));
    expect(JSON.stringify(described)).not.toMatch(/pw-value-one|session-value-one|TTTT|canary/);
    expect(Object.keys(described).sort()).toEqual(['cause', 'code', 'codeName', 'message', 'stack', 'type']);
    expect(describeError('a string')).toEqual({ type: 'string', message: 'a value that is not an Error was thrown', stack: [] });
    expect(describeError({ password: 'x' })).toEqual({ type: 'object', message: 'a value that is not an Error was thrown', stack: [] });
    // a code or a name that is not a plain identifier is dropped, not logged
    const odd = Object.assign(new Error('x'), { code: 'has spaces and "quotes"', name: 'Bad Name!' });
    expect(describeError(odd)).toMatchObject({ type: 'Error', message: 'x' });
    expect(describeError(odd).code).toBeUndefined();
    expect(describeError(Object.assign(new Error('refused'), { code: 'ECONNREFUSED' })).code).toBe('ECONNREFUSED');
  });
});

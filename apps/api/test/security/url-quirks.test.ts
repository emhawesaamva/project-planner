// SEC-632, SEC-340, SEC-304, SEC-060 (OWN-D154): the routing-quirk table. Every spelling below is applied to the URL of EVERY
// operation of the registry (so a new operation is swept without a line here) and to `/mcp`, and sent on a socket exactly as
// written, without credentials and with the token. An odd spelling of a path is not that path: without credentials it answers
// 401 or 404, with the token 404, never data; the 404 is the same document for both callers; and every answer, whatever
// refused the request, is a problem document with the SEC-340 headers and a request id.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restUrl } from '../../src/http/routes.ts';
import { SECURITY_HEADERS } from '../../src/http/hooks.ts';
import { PRODUCTION_OPERATIONS } from '../../src/registry/index.ts';
import type { OperationDef } from '../../src/registry/types.ts';
import { csrfOf, randomSecrets, signIn } from '../support/access.ts';
import { buildTestApp } from '../support/test-app.ts';
import { createTestDb, dropTestDbs } from '../support/testdb.ts';
import { runMigrations } from '../../src/db/migrations.ts';
import { inBatches, rawExchange, rawRequest } from './raw-http.ts';
import type { RawRequest, RawResponse } from './raw-http.ts';

afterAll(dropTestDbs);

const MARKER = 'Quirk sweep marker project';
const { token, password } = randomSecrets();
const AUTH = { authorization: `Bearer ${token}` };

/**
 * The sweep sends some ten thousand requests, and the global limit (REL-116) counts them per client address on a clock that
 * does not move in tests: the requests arrive through the trusted proxy from an address that changes every 2 000 requests.
 */
let sent = 0;
function fromNextClient(request: RawRequest): RawRequest {
  sent += 1;
  return { ...request, headers: { 'x-forwarded-for': `198.51.100.${1 + (Math.floor(sent / 2000) % 250)}`, ...(request.headers ?? {}) } };
}

/** The URL of an operation with every path parameter filled in by a value that names nothing. */
const urlOf = (operation: OperationDef): string => restUrl(operation).replace(/\{[A-Za-z0-9_]+\}/g, 'x1');
const lastSlash = (url: string): number => url.lastIndexOf('/');

/** Spellings that are NOT the path: 401 or 404 without credentials, 404 with the token. */
const NOT_THE_PATH: Record<string, (url: string) => string> = {
  'a doubled leading slash': (url) => `/${url}`,
  'a doubled inner slash': (url) => `${url.slice(0, lastSlash(url))}//${url.slice(lastSlash(url) + 1)}`,
  'a trailing slash': (url) => `${url}/`,
  'two trailing slashes': (url) => `${url}//`,
  'a trailing dot': (url) => `${url}.`,
  'upper case': (url) => url.toUpperCase(),
  'a capital first letter': (url) => `/${url.charAt(1).toUpperCase()}${url.slice(2)}`,
  'a dot segment': (url) => `${url.slice(0, lastSlash(url))}/./${url.slice(lastSlash(url) + 1)}`,
  'a parent segment': (url) => `${url.slice(0, lastSlash(url))}/x/../${url.slice(lastSlash(url) + 1)}`,
  'an encoded parent segment': (url) => `${url.slice(0, lastSlash(url))}/x/%2e%2e/${url.slice(lastSlash(url) + 1)}`,
  'an encoded parent segment in capitals': (url) => `${url.slice(0, lastSlash(url))}/x/%2E%2E/${url.slice(lastSlash(url) + 1)}`,
  'a double-encoded parent segment': (url) => `${url.slice(0, lastSlash(url))}/x/%252e%252e/${url.slice(lastSlash(url) + 1)}`,
  'an encoded slash': (url) => `${url.slice(0, lastSlash(url))}%2f${url.slice(lastSlash(url) + 1)}`,
  'a trailing encoded slash': (url) => `${url}%2f`,
  'a NUL byte': (url) => `${url}%00`,
  'a NUL byte before the last segment': (url) => `${url.slice(0, lastSlash(url))}/%00${url.slice(lastSlash(url) + 1)}`,
  'a backslash': (url) => `${url.slice(0, lastSlash(url))}\\${url.slice(lastSlash(url) + 1)}`,
  'an encoded backslash': (url) => `${url.slice(0, lastSlash(url))}%5c${url.slice(lastSlash(url) + 1)}`,
  'a matrix parameter': (url) => `${url};x=1`,
  'a matrix parameter on a segment': (url) => `${url.slice(0, lastSlash(url))};x=1${url.slice(lastSlash(url))}`,
  'a trailing encoded space': (url) => `${url}%20`,
  'a trailing encoded tab': (url) => `${url}%09`,
  'a traversal back to itself': (url) => `${url}/..%2f..%2f${url.slice(1)}`,
};

/** Spellings the router refuses before any route: 400 for every caller, the same document. */
const MALFORMED: Record<string, (url: string) => string> = {
  'a percent sign with nothing after it': (url) => `${url}%`,
  'a percent sequence that is not hexadecimal': (url) => `${url}%zz`,
  'an overlong encoding of a slash': (url) => `${url.slice(0, lastSlash(url))}%c0%af${url.slice(lastSlash(url) + 1)}`,
  'a truncated multi-byte sequence': (url) => `${url}%e2%82`,
};

/** Spellings that ARE the path as the router reads it: the same answer as the plain URL (SEC-060). */
const THE_SAME_PATH: Record<string, (url: string) => string> = {
  'an encoded letter': (url) => `/%${url.charCodeAt(1).toString(16)}${url.slice(2)}`,
  'an empty query': (url) => `${url}?`,
  'the absolute form': (url) => `http://other.example.test${url}`,
};

interface Sweep {
  app: FastifyInstance;
  port: number;
  close(): Promise<void>;
}

/** A directory standing in for the built application: a page, an asset and two files that must never be served. */
const webRoot = mkdtempSync(join(tmpdir(), 'pp-quirks-'));
mkdirSync(join(webRoot, 'assets'));
mkdirSync(join(webRoot, '.git'));
writeFileSync(join(webRoot, 'index.html'), '<!doctype html><title>page</title>');
writeFileSync(join(webRoot, 'assets', 'app.js'), 'export {};');
writeFileSync(join(webRoot, '.env'), `HIDDEN=${MARKER}`);
writeFileSync(join(webRoot, '.git', 'config'), `hidden ${MARKER}`);
afterAll(() => rmSync(webRoot, { recursive: true, force: true }));

async function start(label: string): Promise<Sweep> {
  const db = await createTestDb(label);
  await runMigrations(db);
  const { app, close } = await buildTestApp({ db, realAccess: true, webRoot, env: { PP_API_TOKEN: token, PP_APP_PASSWORD: password, PP_RATE_GLOBAL_PER_MIN: '6000', PP_TRUSTED_PROXY: '127.0.0.1' } });
  const made = await app.inject({ method: 'POST', url: '/api/v1/projects', headers: AUTH, payload: { key: 'quirk-marker', title: MARKER, reason: 'The record the sweep must not show.' } });
  expect(made.statusCode).toBe(201);
  await app.listen({ host: '127.0.0.1', port: 0 });
  return { app, port: (app.server.address() as { port: number }).port, close };
}

const PROBLEM_KEYS = ['code', 'detail', 'instance', 'requestId', 'status', 'title', 'type'];

/** SEC-340, SEC-304: what every answer of the application carries, whatever refused the request. */
function expectControlled(response: RawResponse, label: string): void {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) expect(response.headers[name], `${label}: ${name}`).toBe(value);
  expect(response.headers['x-request-id'], `${label}: x-request-id`).toMatch(/^req_[0-9A-HJKMNP-TV-Z]{26}$/);
  expect([response.headers.server, response.headers['x-powered-by']], `${label}: server headers`).toEqual([undefined, undefined]);
  for (const name of Object.keys(response.headers)) expect(name.startsWith('access-control-'), `${label}: ${name}`).toBe(false);
  expect(response.body.includes(MARKER), `${label}: data`).toBe(false);
  expect(response.body.includes('quirk-marker'), `${label}: data`).toBe(false);
  expect(response.body.includes('"statusCode"'), `${label}: a framework body`).toBe(false);
  if (response.status >= 400 && response.body !== '') {
    expect(response.headers['content-type'], `${label}: content type`).toBe('application/problem+json; charset=utf-8');
    expect(response.headers['cache-control'], `${label}: cache`).toBe('no-store');
    const problem = JSON.parse(response.body) as Record<string, unknown>;
    expect(Object.keys(problem).filter((key) => key !== 'errors' && key !== 'retryAfterSeconds').sort(), label).toEqual(PROBLEM_KEYS);
    expect([problem.status, problem.requestId], label).toEqual([response.status, response.headers['x-request-id']]);
  }
}

const withoutId = (response: RawResponse): unknown => ({ ...(JSON.parse(response.body) as object), requestId: null });

describe('the routing-quirk table', () => {
  let sweep: Sweep;
  beforeAll(async () => {
    sweep = await start('quirks');
  });
  afterAll(async () => {
    await sweep?.close();
  });
  const send = (request: RawRequest): Promise<RawResponse> => rawRequest(sweep.port, fromNextClient(request));

  it('OWN-D154-AC-06 [api] SEC-632: for every operation of the registry, 23 spellings that are not its path (doubled, trailing and encoded slashes, dots and dot segments plain, encoded and double-encoded, upper and mixed case, a NUL, a backslash, a matrix parameter, a trailing space, a traversal) answer 401 or 404 without credentials and, with the token, 404 (or what the operation answers for a record that does not exist, where the spelling is only another value of a path parameter; 405 for a write whose spelling is another path), never a success, with no data, the same 404 document for both, and the SEC-340 headers', async () => {
    const tasks: (() => Promise<void>)[] = [];
    let swept = 0;
    let expected = 0;
    const unknownAnswers = new Map<string, Promise<RawResponse>>();
    for (const operation of PRODUCTION_OPERATIONS) {
      const url = urlOf(operation);
      for (const [name, spell] of Object.entries(NOT_THE_PATH)) {
        const target = spell(url);
        const label = `${operation.name}: ${name}`;
        expect(target, label).not.toBe(url);
        if (!target.startsWith('/')) continue; // a one-segment path whose only slash the spelling replaced is no request target (OWN-D154-AC-04 covers what the parser refuses)
        expected += 1;
        tasks.push(async () => {
          const body = operation.rest.method === 'GET' || operation.rest.method === 'DELETE' ? undefined : '{}';
          const hasParameter = restUrl(operation).includes('{');
          const unknown = await (unknownAnswers.get(operation.name) ?? send({ method: operation.rest.method, target: url, headers: AUTH, ...(body ? { body } : {}) }));
          unknownAnswers.set(operation.name, Promise.resolve(unknown));
          if (hasParameter) expect(unknown.status, `${operation.name}: an unknown record`).toBeGreaterThanOrEqual(400);
          const anonymous = await send({ method: operation.rest.method, target, ...(body ? { body } : {}) });
          const signedIn = await send({ method: operation.rest.method, target, headers: AUTH, ...(body ? { body } : {}) });
          expectControlled(anonymous, `${label} (anonymous)`);
          expectControlled(signedIn, `${label} (token)`);
          expect([401, 404], `${label} (anonymous) answered ${anonymous.status}`).toContain(anonymous.status);
          // with the token: the 404. A write may instead be told 405 where its odd spelling is one segment of another operation's
          // path (`POST /people/x1%2frestore` is `/people/{personId}`, which has no POST); a GET never is.
          // Where the path has a parameter, some spellings are only another value of it (`x1.`, `x1;x=1`): then the answer is the
          // operation's own for a record that does not exist (a PATCH without If-Match is 428 before any lookup). Never a success.
          const answer = [signedIn.status, (JSON.parse(signedIn.body) as { code: string }).code];
          expect(signedIn.status, `${label} (token)`).toBeGreaterThanOrEqual(400);
          const unknownRecord = hasParameter && answer[0] === unknown.status && answer[1] === (JSON.parse(unknown.body) as { code: string }).code;
          if (signedIn.status === 405 && operation.rest.method !== 'GET') expect([answer[1], signedIn.headers.allow?.includes(operation.rest.method)], `${label} (token)`).toEqual(['method_not_allowed', false]);
          else if (!unknownRecord) expect(answer, `${label} (token)`).toEqual([404, 'not_found']);
          if (anonymous.status === 404) expect(withoutId(anonymous), label).toEqual(withoutId(signedIn));
          else expect((JSON.parse(anonymous.body) as { code: string }).code, label).toBe('unauthenticated');
          swept += 1;
        });
      }
    }
    await inBatches(tasks);
    expect(swept).toBe(expected);
    expect(expected).toBeGreaterThan(PRODUCTION_OPERATIONS.length * (Object.keys(NOT_THE_PATH).length - 1));
    expect(PRODUCTION_OPERATIONS.length).toBeGreaterThan(90);
    // the plan is as it was: the sweep reached no handler
    const after = await sweep.app.inject({ method: 'GET', url: '/api/v1/projects/quirk-marker', headers: AUTH });
    expect([after.statusCode, after.json().data.title, after.json().data.version]).toEqual([200, MARKER, 1]);
  });

  it('OWN-D154-AC-07 [api] SEC-304, SEC-340: a URL the router cannot decode (a lone percent sign, a sequence that is not hexadecimal, an overlong or truncated encoding), on every operation, answers the 400 problem bad_request with the security headers and a request id, the same for every caller, and does not repeat the path in a framework body', async () => {
    const tasks: (() => Promise<void>)[] = [];
    for (const operation of PRODUCTION_OPERATIONS) {
      for (const [name, spell] of Object.entries(MALFORMED)) {
        const target = spell(urlOf(operation));
        const label = `${operation.name}: ${name}`;
        if (!target.startsWith('/')) continue;
        tasks.push(async () => {
          const anonymous = await send({ method: operation.rest.method, target });
          const signedIn = await send({ method: operation.rest.method, target, headers: AUTH });
          for (const [who, response] of [['anonymous', anonymous], ['token', signedIn]] as const) {
            expectControlled(response, `${label} (${who})`);
            expect(response.status, `${label} (${who})`).toBe(400);
            expect(JSON.parse(response.body), `${label} (${who})`).toMatchObject({ type: 'urn:pp:problem:bad_request', code: 'bad_request', title: 'Malformed request', detail: 'The request path is not valid.' });
          }
          expect(withoutId(anonymous), label).toEqual(withoutId(signedIn));
        });
      }
    }
    await inBatches(tasks);
    // outside the registry too: the page, a file and /mcp
    for (const target of ['/%', '/assets/%zz', '/mcp%zz', '/roadmap/%e2%82']) {
      const response = await send({ target, headers: { accept: 'text/html' } });
      expectControlled(response, target);
      expect([response.status, (JSON.parse(response.body) as { code: string }).code], target).toEqual([400, 'bad_request']);
    }
  });

  it('OWN-D154-AC-08 [api] SEC-060: a spelling the router reads as the path (an encoded letter, an empty query, the absolute form) is that path: the same answer as the plain URL for every operation, 401 without credentials where the operation is not public', async () => {
    const tasks: (() => Promise<void>)[] = [];
    for (const operation of PRODUCTION_OPERATIONS) {
      const url = urlOf(operation);
      const body = operation.rest.method === 'GET' || operation.rest.method === 'DELETE' ? undefined : '{}';
      const request = (target: string, headers: Record<string, string>): RawRequest => ({ method: operation.rest.method, target, headers, ...(body ? { body } : {}) });
      tasks.push(async () => {
        // a mutating operation is sent a body it refuses (an empty object where fields are required, an unknown id), so nothing is written
        const plainAnonymous = await send(request(url, {}));
        const plainSignedIn = await send(request(url, AUTH));
        if (!operation.rest.public) expect(plainAnonymous.status, operation.name).toBe(401);
        for (const [name, spell] of Object.entries(THE_SAME_PATH)) {
          const label = `${operation.name}: ${name}`;
          const anonymous = await send(request(spell(url), {}));
          const signedIn = await send(request(spell(url), AUTH));
          expectControlled(anonymous, `${label} (anonymous)`);
          expect([anonymous.status, anonymous.headers['content-type']], `${label} (anonymous)`).toEqual([plainAnonymous.status, plainAnonymous.headers['content-type']]);
          expect([signedIn.status, signedIn.headers['content-type']], `${label} (token)`).toEqual([plainSignedIn.status, plainSignedIn.headers['content-type']]);
          if (signedIn.status >= 400) expect((JSON.parse(signedIn.body) as { code: string }).code, label).toBe((JSON.parse(plainSignedIn.body) as { code: string }).code);
          // the limit and the cache rule of the path apply to its other spelling
          expect([anonymous.headers['cache-control'], anonymous.headers['x-ratelimit-limit'] !== undefined], label).toEqual([plainAnonymous.headers['cache-control'], plainAnonymous.headers['x-ratelimit-limit'] !== undefined]);
        }
      });
    }
    await inBatches(tasks, 4);
  });
});

describe('the routing-quirk table: methods, length and /mcp', () => {
  let sweep: Sweep;
  beforeAll(async () => {
    sweep = await start('quirks2');
  });
  afterAll(async () => {
    await sweep?.close();
  });
  const send = (request: RawRequest): Promise<RawResponse> => rawRequest(sweep.port, fromNextClient(request));

  it('OWN-D154-AC-09 [api] SEC-632, SEC-341: on every operation that is not public HEAD and TRACE without credentials answer 401, OPTIONS answers 403 with no Access-Control header for every caller, a method-override header changes nothing (the anonymous call stays 401 and a GET sent with an override to DELETE stays the GET), a long path is no resource and a path over 8 KiB answers 414', async () => {
    const tasks: (() => Promise<void>)[] = [];
    for (const operation of PRODUCTION_OPERATIONS) {
      const url = urlOf(operation);
      const guarded = !operation.rest.public;
      tasks.push(async () => {
        const head = await send({ method: 'HEAD', target: url });
        expectControlled(head, `${operation.name}: HEAD`);
        expect(head.body, `${operation.name}: HEAD`).toBe('');
        if (guarded) expect(head.status, `${operation.name}: HEAD`).toBe(401);
        const trace = await send({ method: 'TRACE', target: url });
        expectControlled(trace, `${operation.name}: TRACE`);
        expect(guarded ? [401] : [401, 404, 405], `${operation.name}: TRACE answered ${trace.status}`).toContain(trace.status);
        const preflights: Record<string, string>[] = [{}, AUTH, { origin: 'https://other.example.test', 'access-control-request-method': operation.rest.method }];
        for (const headers of preflights) {
          const options = await send({ method: 'OPTIONS', target: url, headers });
          expectControlled(options, `${operation.name}: OPTIONS`);
          expect([options.status, (JSON.parse(options.body) as { code: string }).code], `${operation.name}: OPTIONS`).toEqual([403, 'forbidden']);
        }
        const override = { 'x-http-method-override': 'GET', 'x-method-override': 'GET', 'x-http-method': 'GET' };
        if (guarded) {
          const anonymous = await send({ method: operation.rest.method === 'GET' ? 'POST' : operation.rest.method, target: url, headers: override, body: '{}' });
          expectControlled(anonymous, `${operation.name}: override`);
          expect(anonymous.status, `${operation.name}: override`).toBe(401);
        }
        if (operation.rest.method === 'GET') {
          const plain = await send({ target: url, headers: AUTH });
          const overridden = await send({ target: url, headers: { ...AUTH, 'x-http-method-override': 'DELETE', 'x-method-override': 'DELETE', 'x-http-method': 'DELETE' } });
          expect([overridden.status, overridden.headers['content-type']], `${operation.name}: override to DELETE`).toEqual([plain.status, plain.headers['content-type']]);
        }
        // a long path under the limit is no resource: 401 or 404 without credentials; with the token 404, or 414 where it is a path
        // parameter over 128 characters (API-012), or 405 where it is another operation's path
        const longAnonymous = await send({ method: operation.rest.method, target: `${url}/${'a'.repeat(4000)}` });
        const longSignedIn = await send({ method: operation.rest.method, target: `${url}/${'a'.repeat(4000)}`, headers: AUTH });
        expectControlled(longAnonymous, `${operation.name}: a long path (anonymous)`);
        expectControlled(longSignedIn, `${operation.name}: a long path (token)`);
        expect([401, 404], `${operation.name}: a long path (anonymous) answered ${longAnonymous.status}`).toContain(longAnonymous.status);
        expect([404, 405, 414], `${operation.name}: a long path (token) answered ${longSignedIn.status}`).toContain(longSignedIn.status);
        for (const headers of [{}, AUTH]) {
          const long = await send({ method: operation.rest.method, target: `${url}/${'a'.repeat(9000)}`, headers });
          expectControlled(long, `${operation.name}: over 8 KiB`);
          expect(restUrl(operation).startsWith('/api/') ? [414] : [404, 414], `${operation.name}: over 8 KiB answered ${long.status}`).toContain(long.status);
        }
      });
    }
    await inBatches(tasks, 8);
    // the override deleted nothing
    const after = await sweep.app.inject({ method: 'GET', url: '/api/v1/projects/quirk-marker', headers: AUTH });
    expect([after.statusCode, after.json().data.version]).toEqual([200, 1]);
  });

  it('OWN-D154-AC-10 [mcp] SEC-632: the same table under /mcp: a tools/list sent to an odd spelling of /mcp answers 401 or 404 without credentials and 404 with the token and lists no tool; a malformed one answers 400; the spellings the router reads as /mcp answer as /mcp does, and none of them, the absolute form included, takes a session cookie (SEC-053)', async () => {
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    const headers = { accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' };
    const call = (target: string, auth: Record<string, string>): Promise<RawResponse> => send({ method: 'POST', target, headers: { ...headers, ...auth }, body });
    const plain = await call('/mcp', AUTH);
    expect(plain.status).toBe(200);
    expect(plain.body).toContain('plan_summary');
    expect((await call('/mcp', {})).status).toBe(401);
    for (const [name, spell] of Object.entries(NOT_THE_PATH)) {
      const target = spell('/mcp');
      if (!target.startsWith('/')) continue;
      const anonymous = await call(target, {});
      const signedIn = await call(target, AUTH);
      expectControlled(anonymous, `/mcp: ${name} (anonymous)`);
      expectControlled(signedIn, `/mcp: ${name} (token)`);
      expect([401, 404], `/mcp: ${name} (anonymous) answered ${anonymous.status}`).toContain(anonymous.status);
      expect(signedIn.status, `/mcp: ${name} (token)`).toBe(404);
      expect(`${anonymous.body}${signedIn.body}`.includes('plan_summary'), `/mcp: ${name}`).toBe(false);
    }
    for (const [name, spell] of Object.entries(MALFORMED)) {
      if (!spell('/mcp').startsWith('/')) continue;
      const response = await call(spell('/mcp'), AUTH);
      expectControlled(response, `/mcp: ${name}`);
      expect(response.status, `/mcp: ${name}`).toBe(400);
    }
    for (const [name, spell] of Object.entries(THE_SAME_PATH)) {
      const anonymous = await call(spell('/mcp'), {});
      expect([anonymous.status, anonymous.headers['www-authenticate']], `/mcp: ${name} (anonymous)`).toEqual([401, 'Bearer']);
      const signedIn = await call(spell('/mcp'), AUTH);
      expect(signedIn.status, `/mcp: ${name} (token)`).toBe(200);
      expect(signedIn.body, `/mcp: ${name}`).toContain('plan_summary');
    }
    // SEC-053: a session cookie is no credential on /mcp, whatever the spelling: a signed-in browser session with its CSRF token is refused
    const { cookie } = await signIn(sweep.app, password);
    const csrf = await csrfOf(sweep.app, cookie);
    for (const target of ['/mcp', '/%6dcp', '/mcp?', 'http://other.example.test/mcp', 'http://localhost:3100/mcp', 'HTTP://LOCALHOST:3100/%6dcp']) {
      const withCookie = await call(target, { cookie, 'x-pp-csrf': csrf, 'sec-fetch-site': 'same-origin' });
      expect([withCookie.status, withCookie.headers['www-authenticate'], (JSON.parse(withCookie.body) as { code: string }).code], target).toEqual([401, 'Bearer', 'unauthenticated']);
      expect(withCookie.body.includes('plan_summary'), target).toBe(false);
    }
  });

  it('OWN-D154-AC-11 [api] SEC-345: an odd spelling outside /api is no file and no page: a traversal, a doubled slash, a NUL or a backslash answers the 404 problem even to a browser asking for a page, a dotfile is never served, and a GET of /healthz/ is 404, not "method not allowed"', async () => {
    for (const target of ['/../../etc/passwd', '/..%2f..%2f..%2fetc%2fpasswd', '/assets/../../package.json', '/assets/..%2f..%2fpackage.json', '//roadmap', '/roadmap//', '/roadmap%00', '/roadmap\\..\\x', '/./roadmap', '/.env', '/%2eenv', '/.git/config', `/${'a'.repeat(300)}`]) {
      for (const accept of ['text/html', 'application/json']) {
        const response = await send({ target, headers: { accept } });
        expectControlled(response, `${target} (${accept})`);
        expect([response.status, (JSON.parse(response.body) as { code: string }).code], `${target} (${accept})`).toEqual([404, 'not_found']);
      }
    }
    // the page and its asset are served, with the same headers
    const page = await send({ target: '/roadmap', headers: { accept: 'text/html' } });
    expect([page.status, page.headers['content-type'], page.headers['cache-control'], page.body]).toEqual([200, 'text/html; charset=utf-8', 'no-cache', '<!doctype html><title>page</title>']);
    const asset = await send({ target: '/assets/app.js' });
    expect([asset.status, asset.headers['cache-control']]).toEqual([200, 'public, max-age=31536000, immutable']);
    for (const served of [page, asset]) for (const [name, value] of Object.entries(SECURITY_HEADERS)) expect(served.headers[name], name).toBe(value);
    for (const target of ['/healthz/', '/readyz/']) {
      const response = await send({ target });
      expectControlled(response, target);
      expect([response.status, response.headers.allow], target).toEqual([404, undefined]);
      const post = await send({ method: 'POST', target, body: '{}' });
      expect([post.status, post.headers.allow], `POST ${target}`).toEqual([405, 'GET']);
    }
    // and the protocol errors are covered by OWN-D154-AC-04; a request with no Host header is refused by the HTTP server itself
    const noHost = await rawExchange(sweep.port, 'GET /api/v1/projects HTTP/1.1\r\nConnection: close\r\n\r\n');
    expect(noHost.status).toBe(400);
    expect(noHost.body.includes(MARKER)).toBe(false);
  });
});

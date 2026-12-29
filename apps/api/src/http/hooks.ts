// API-012, API-013, SEC-340, SEC-341, SEC-342: the headers and gates every response passes through. Applied in
// `onRequest`, so they are also present on the problem documents of failures that never reach a route.
import type { FastifyInstance } from 'fastify';
import { newRequestId } from '@pp/schema';
import type { Env } from '../config/env.ts';
import { API_VERSION } from '../api-version.ts';
import { DomainError } from '../problem/problem.ts';
import { isPlainPath, pathOf, routePathOf } from './path.ts';
import { newTimings, withTimings } from '../services/plan/timing.ts';
import type { Timings } from '../services/plan/timing.ts';

const CLIENT_REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/;

/** SEC-340. Exact policy of the specification; it never contains `unsafe-inline`, `unsafe-eval` or a host name. */
export const CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'";

export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'content-security-policy': CSP,
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
};

/** API-013: a client id of 8-64 `[A-Za-z0-9_-]` characters is echoed; anything else is replaced by `req_<ULID>`. */
export function requestIdFor(request: { headers: Record<string, string | string[] | undefined> }, generate: () => string = newRequestId): string {
  const sent = request.headers['x-request-id'];
  const value = Array.isArray(sent) ? sent[0] : sent;
  return typeof value === 'string' && CLIENT_REQUEST_ID.test(value) ? value : generate();
}


/** True for the paths whose responses are API responses: they get the SEC-340 headers and `no-store` (API-012). */
export function isApiPath(path: string): boolean {
  return path === '/api' || path.startsWith('/api/') || path === '/mcp' || path.startsWith('/mcp/') || path === '/healthz' || path === '/readyz';
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

function hostName(host: string): string {
  return host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : (host.split(':')[0] ?? host);
}

/** API-012, SEC-342: a Host outside PP_PUBLIC_HOSTNAMES is refused. Outside production the loopback names also pass. */
export function hostAllowed(env: Env, hostHeader: string | undefined): boolean {
  if (!hostHeader) return false;
  const host = hostHeader.toLowerCase();
  if (env.publicHostnames.some((allowed) => allowed.toLowerCase() === host || hostName(allowed).toLowerCase() === hostName(host))) return true;
  return env.nodeEnv !== 'production' && LOOPBACK.has(hostName(host));
}

/**
 * SEC-340, API-013 (OWN-D154): the headers of an answer that never reached the hooks below: the router refused the URL
 * (a percent sequence that cannot be decoded) or the HTTP parser refused the request. Such an answer is an API answer
 * whatever its path: it carries the request id, the version, the security headers and `no-store`.
 */
export function unroutedHeaders(env: Env, requestId: string): Record<string, string> {
  return {
    'x-request-id': requestId,
    'x-api-version': API_VERSION,
    ...SECURITY_HEADERS,
    'cache-control': 'no-store',
    ...(env.nodeEnv === 'production' ? { 'strict-transport-security': 'max-age=31536000' } : {}),
  };
}

const ONE_DECIMAL = (ms: number): string => (Math.round(ms * 10) / 10).toFixed(1);
const timingStore = new WeakMap<object, { start: number; timings: Timings }>();

/** API-181: `Server-Timing: app;dur=<ms>[, db;dur=<ms>][, engine;dur=<ms>]`, only when NODE_ENV is development or test and only on `/api/**`. */
function installServerTiming(app: FastifyInstance, env: Env): void {
  if (env.nodeEnv !== 'development' && env.nodeEnv !== 'test') return;
  app.addHook('onRequest', (request, _reply, done) => {
    const path = request.raw.url?.split('?')[0] ?? '/';
    if (!(path === '/api' || path.startsWith('/api/'))) return done();
    const timings = newTimings();
    timingStore.set(request, { start: performance.now(), timings });
    withTimings(timings, done);
  });
  app.addHook('onSend', async (request, reply, payload) => {
    const entry = timingStore.get(request);
    if (!entry) return payload;
    const parts = [`app;dur=${ONE_DECIMAL(performance.now() - entry.start)}`];
    if (entry.timings.usedDb) parts.push(`db;dur=${ONE_DECIMAL(entry.timings.db)}`);
    if (entry.timings.usedEngine) parts.push(`engine;dur=${ONE_DECIMAL(entry.timings.engine)}`);
    reply.header('server-timing', parts.join(', '));
    return payload;
  });
}

/** The headers of every answer. Registered first, so a refusal by any later hook carries them. */
export function installHooks(app: FastifyInstance, env: Env): void {
  installServerTiming(app, env);
  app.addHook('onRequest', async (request, reply) => {
    reply.header('x-request-id', request.id);
    reply.header('x-api-version', API_VERSION);
    const path = pathOf(request);
    const route = routePathOf(request);
    const api = isApiPath(path) || isApiPath(route); // by the decoded path and by the matched route (an encoded `/%61pi/...` is `/api/...`)
    // SEC-340: the SPA's own pages and assets carry the same policy; only the cache rule differs (set where the file is served).
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) reply.header(name, value);
    if (api) {
      reply.header('cache-control', 'no-store');
      if (env.nodeEnv === 'production') reply.header('strict-transport-security', 'max-age=31536000');
    }
  });
}

/**
 * The refusals that need no identity: an over-long request line, a preflight, a wrong Host, the MCP switch, a wrong Origin. Registered after
 * the count of the client address (`installAddressLimit`), because each refusal writes a log line (OWN-D167).
 */
export function installRequestChecks(app: FastifyInstance, env: Env): void {
  app.addHook('onRequest', async (request) => {
    const path = pathOf(request);
    const route = routePathOf(request);
    const api = isApiPath(path) || isApiPath(route);
    const mcp = [path, route].some((p) => p === '/mcp' || p.startsWith('/mcp/'));
    if (api) {
      // API-012: the request line has an 8 KiB limit (SEC-343); the header block is limited by the server (431).
      if ((request.raw.url?.length ?? 0) > 8192) {
        throw new DomainError('uri_too_long', { detail: 'The request line is longer than 8 KiB.' });
      }
    }
    // SEC-341: same-origin only. There is no CORS support, so a cross-origin preflight is refused outright.
    if (request.method === 'OPTIONS' && api) {
      throw new DomainError('forbidden', { detail: 'Cross-origin requests are not supported.', errors: [{ source: 'header', path: 'origin', code: 'origin_not_allowed', message: 'Origin is not allowed.' }] });
    }
    // SEC-342: DNS-rebinding protection. The liveness probe on loopback (the container health check) is exempt.
    const loopbackProbe = path === '/healthz' && (request.ip === '127.0.0.1' || request.ip === '::1' || request.ip === '::ffff:127.0.0.1');
    if (!loopbackProbe && api && !hostAllowed(env, request.headers.host)) {
      throw new DomainError('forbidden', { detail: 'This host name is not served.', errors: [{ source: 'header', path: 'host', code: 'host_not_allowed', message: 'Host is not allowed.' }] });
    }
    if (mcp) {
      // SEC-213 (c): the deployment kill switch.
      if (!env.mcpEnabled) throw new DomainError('mcp_disabled', { detail: 'MCP is switched off on this deployment.', headers: { 'retry-after': '300' } });
      // MCP-041, SEC-342: no Origin is accepted (non-browser clients); an Origin must be on the allow-list, and in development
      // any http://localhost:<port> (the browser Inspector). No Access-Control-Allow-* header is ever sent.
      const origin = request.headers.origin;
      if (origin !== undefined) {
        const devLocal = env.nodeEnv === 'development' && /^http:\/\/localhost(:\d+)?$/.test(origin);
        if (!devLocal && !env.mcpAllowedOrigins.includes(origin)) {
          throw new DomainError('forbidden', { detail: 'This origin is not allowed.', errors: [{ source: 'header', path: 'origin', code: 'origin_not_allowed', message: 'Origin is not allowed.' }] });
        }
      }
    }
  });
}


/** The route `@fastify/static` registers for everything no other route matched. */
const FILE_ROUTE = '/*';

/**
 * SEC-345, SEC-632 (OWN-D154): the file server answers only for a plain path outside `/api` and `/mcp`. Without this an
 * unknown or odd `/api` path (a dot segment, a doubled slash, a NUL, a backslash, an over-long name) fell through to
 * the file server, whose own refusal was a 400 for a signed-in caller where an unknown path is a 404. Registered after
 * the access hook, so a caller without credentials still gets the 401 of every `/api` path.
 */
export function installFileGuard(app: FastifyInstance): void {
  app.addHook('onRequest', async (request) => {
    if (routePathOf(request) !== FILE_ROUTE) return;
    const path = pathOf(request);
    if (isApiPath(path) || !isPlainPath(path)) throw new DomainError('not_found', { detail: 'No such resource.' });
  });
}

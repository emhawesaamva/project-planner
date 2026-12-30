// SEC-060, SEC-050..054, REL-111..116: the one root-scope `onRequest` hook that decides, before anything else, whether a
// request may proceed. Default deny: everything under `/api` and `/mcp` needs a principal unless it is a public registry
// operation (`rest.public`); there is no per-route opt-in and no per-plugin opt-out. It also refuses a
// credential in the query string, enforces CSRF for cookie writes before the body is parsed, and last counts the request in its rate class (`rate-classes.ts`). The global per-address limit is a hook of its own, before it.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Env } from '../config/env.ts';
import { DomainError } from '../problem/problem.ts';
import type { OperationDef } from '../registry/types.ts';
import { USR_SYSTEM } from '../services/context.ts';
import type { Principal } from '../services/context.ts';
import type { Services } from '../services/services.ts';
import { isMcpPath, pathOf, routePathOf } from './principal.ts';
import type { PrincipalResolver } from './routes.ts';
import { installRateRelease, openRateGate, rateClassOf } from './rate-classes.ts';

const principals = new WeakMap<FastifyRequest, Principal>();

/** The principal the access hook resolved for this request, if any. */
export function principalOf(request: FastifyRequest): Principal | undefined {
  return principals.get(request);
}

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
/** SEC-054: query-string names that carry a credential; such a request is refused whatever the route. */
const CREDENTIAL_PARAMS = new Set(['token', 'access_token', 'api_key', 'apikey', 'session', 'session_id', 'sessionid', 'bearer', 'authorization', 'password', 'csrf']);

export const isApiSpace = (path: string): boolean => path === '/api' || path.startsWith('/api/') || isMcpPath(path);

const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
/**
 * SEC-210, API-160 (OWN-D154): the two health routes are public and answer anyone, and `/readyz` asks the database, so they
 * count against the global per-address window like every `/api` and `/mcp` request. A caller on the loopback address is
 * not counted: that is the deploy script's readiness wait, the process manager and the test harness, which poll, and a
 * request that came through the reverse proxy never carries that address (PP_TRUSTED_PROXY).
 */
const isHealthPath = (path: string): boolean => path === '/healthz' || path === '/readyz';

function csrfFailure(path: string, code: string, message: string): DomainError {
  return new DomainError('csrf_failed', { detail: 'The request failed the CSRF check.', errors: [{ source: 'header', path, code, message }] });
}

/** SEC-050 item 1: a JSON body, or no body at all (sign-out sends none). */
function assertJson(request: FastifyRequest): void {
  const type = request.headers['content-type'];
  const hasBody = request.headers['transfer-encoding'] !== undefined || Number(request.headers['content-length'] ?? 0) > 0;
  if (type === undefined ? hasBody : (type.split(';')[0] ?? '').trim().toLowerCase() !== 'application/json') {
    throw csrfFailure('Content-Type', 'content_type_not_json', 'A cookie write must be application/json.');
  }
}

/** SEC-050 item 3: `Origin` equals the origin of `PP_PUBLIC_BASE_URL`; without it `Sec-Fetch-Site` is same-origin or none. */
function assertSameOrigin(request: FastifyRequest, env: Env): void {
  const origin = request.headers.origin;
  if (origin !== undefined) {
    if (origin !== new URL(env.publicBaseUrl).origin) throw csrfFailure('Origin', 'origin_not_allowed', 'The request comes from another origin.');
    return;
  }
  const site = request.headers['sec-fetch-site'];
  if (site !== 'same-origin' && site !== 'none') throw csrfFailure('Sec-Fetch-Site', 'origin_not_allowed', 'The request does not prove a same-origin source.');
}

/**
 * REL-116 / API-081: the global limit per client address. Registered straight after the headers and before every check that can refuse
 * a request, so a flood of anonymous or refused requests is limited like any other: a refused preflight, Host, Origin or credential in the query
 * was counted nowhere, and wrote a log line each (OWN-D167).
 */
export function installAddressLimit(app: FastifyInstance, services: Services): void {
  app.addHook('onRequest', async (request, reply) => {
    const paths = [pathOf(request), routePathOf(request)]; // SEC-060: by the decoded path, and by the route that matched
    const healthProbe = paths.some(isHealthPath) && !LOOPBACK_ADDRESSES.has(request.ip);
    if (!paths.some(isApiSpace) && !healthProbe) return;
    const hit = services.access.globalHit(request.ip);
    void reply.header('x-ratelimit-limit', String(hit.limit));
    void reply.header('x-ratelimit-remaining', String(hit.remaining));
    void reply.header('x-ratelimit-reset', String(hit.resetEpochSeconds));
    if (!hit.allowed) {
      throw new DomainError('rate_limited', { detail: 'Too many requests.', extra: { retryAfterSeconds: hit.retryAfterSeconds }, headers: { 'retry-after': String(hit.retryAfterSeconds) }, log: { limit: 'global' } });
    }
  });
}

export interface AccessDeps {
  env: Env;
  services: Services;
  operations: readonly OperationDef[];
  resolvePrincipal: PrincipalResolver;
}

export function installAccess(app: FastifyInstance, deps: AccessDeps): void {
  const byName = new Map(deps.operations.map((operation) => [operation.name, operation]));
  const { services } = deps;
  app.addHook('onRequest', async (request, reply) => {
    const path = pathOf(request);
    const apiSpace = isApiSpace(path) || isApiSpace(routePathOf(request)); // SEC-060: by the decoded path, and by the route that matched
    const operationName = (request.routeOptions?.config as { operation?: string } | undefined)?.operation;
    const operation = operationName ? byName.get(operationName) : undefined;

    if (apiSpace) {
      for (const name of Object.keys((request.query ?? {}) as Record<string, unknown>)) {
        if (CREDENTIAL_PARAMS.has(name.toLowerCase())) throw new DomainError('unauthenticated', { detail: 'Credentials are not accepted in the query string.' });
      }
    }
    // SEC-060: default deny. Static files and the SPA fallback (outside /api and /mcp) are the public rest; the health
    // routes and `auth.login|session` are public registry operations that still look at a presented credential.
    const isPublicOperation = operation?.rest.public === true;
    const needsPrincipal = apiSpace ? !isPublicOperation : operation !== undefined && !isPublicOperation;
    const looksAtCredential = needsPrincipal || (isPublicOperation && apiSpace);
    if (!looksAtCredential) return;

    const principal = await deps.resolvePrincipal(request);
    if (principal) {
      // SEC-123: nothing reachable over HTTP acts as usr_system or on a channel only in-process callers use.
      if (principal.access.userId === USR_SYSTEM || principal.actor.userId === USR_SYSTEM || principal.access.channel === 'system' || principal.access.channel === 'migration') {
        request.log.error('a principal resolver returned an in-process context; refused');
        throw new DomainError('unauthenticated', { detail: 'Authentication is required.' });
      }
      principals.set(request, principal); // before the refusal below, so its log line says who was refused (OPS-401)
      // REL-112 / API-017: the token never calls a session-only operation (all of `auth.*`).
      if (operation?.rest.sessionOnly && principal.credential?.kind === 'token') {
        throw new DomainError('session_required', { detail: 'This operation needs a browser session; the API token cannot call it.' });
      }
    } else if (needsPrincipal) {
      // The reference page is for a signed-in owner: a browser without a session is sent to the application, whose
      // sign-in view appears in place of the page (there is no /login route, REL-111).
      if (request.method === 'GET' && path.startsWith('/api/docs') && String(request.headers.accept ?? '').includes('text/html')) {
        return reply.redirect('/', 302);
      }
      // MCP-2.3 (P12-AC-08): `/mcp` without an Authorization header answers the bare Bearer challenge.
      throw new DomainError('unauthenticated', { detail: 'Authentication is required.', ...(isMcpPath(path) || isMcpPath(routePathOf(request)) ? { headers: { 'www-authenticate': 'Bearer' } } : {}) });
    }

    // SEC-050..053: a request with a bearer value never uses the cookie and needs no CSRF header.
    if (UNSAFE.has(request.method) && request.headers.authorization === undefined) {
      if (isPublicOperation) {
        // SEC-051: sign-in is subject to items 1 and 3 (login CSRF).
        assertJson(request);
        assertSameOrigin(request, deps.env);
      } else if (principal?.credential?.kind === 'session') {
        assertJson(request);
        const sent = request.headers['x-pp-csrf'];
        if (typeof sent !== 'string' || !services.access.csrfMatches(principal.credential.token, sent)) {
          throw csrfFailure('X-PP-CSRF', 'csrf_token_invalid', 'The X-PP-CSRF header is missing or wrong.');
        }
        assertSameOrigin(request, deps.env);
      }
    }

    // SEC-210, SEC-215 (OWN-D158): a request that got this far is counted in its class, in the caller's own buckets.
    // `POST /mcp` is counted by the MCP adapter, which can read what the request asks for.
    if (principal && apiSpace && services.access.rate.enabled) {
      const gate = openRateGate(request, reply, principal, services);
      const isMcpCall = request.method === 'POST' && routePathOf(request) === '/mcp';
      if (!isMcpCall) {
        const rateClass = operation ? rateClassOf(operation) : UNSAFE.has(request.method) ? 'write' : 'read';
        if (rateClass !== null) gate.count(rateClass);
      }
    }
    return undefined;
  });
  installRateRelease(app, services, deps.env.timeLimits);
}

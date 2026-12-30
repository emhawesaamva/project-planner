// The Fastify application factory. Every REST route comes from the operation registry (API-001): the factory generates
// them, installs the headers, the problem-document handlers and the principal seam, and serves the built SPA.
// `GET /healthz` (`system.live`) never touches the database (P00-AC-13).
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import type { Db } from 'mongodb';
import type { Env } from './config/env.ts';
import { CONNECTION_IDLE_MS } from './config/limits.ts';
import { DomainError } from './problem/problem.ts';
import { PRODUCTION_OPERATIONS } from './registry/index.ts';
import type { OperationDef } from './registry/types.ts';
import { newRequestId } from '@pp/schema';
import { installFileGuard, installHooks, installRequestChecks, requestIdFor, unroutedHeaders } from './http/hooks.ts';
import { installAccess, installAddressLimit } from './http/access.ts';
import { createPrincipalResolver } from './http/principal.ts';
import { authConfigFromEnv, serviceConfigFromEnv } from './services/auth/config.ts';
import { clientErrorResponse, installProblemHandlers, sendProblem } from './http/problem-handlers.ts';
import { describeError } from './http/security-log.ts';
import { isApiPath } from './http/hooks.ts';
import { isPlainPath, pathOf } from './http/path.ts';
import { fastifyPath, registerRegistryRoutes, restUrl } from './http/routes.ts';
import type { PrincipalResolver } from './http/routes.ts';
import { createServices } from './services/create-services.ts';
import { fixedClock } from './services/clock.ts';
import type { Services } from './services/services.ts';
import type { EventCounters } from './services/event-counters.ts';
import { registerDocumentation } from './openapi/routes.ts';
import { mountPpMcp, mountMcp } from './mcp/adapter.ts';
import type { McpServerFactory } from './mcp/adapter.ts';

export interface RouteEntry {
  method: string;
  url: string;
  /** The registry operation the route was generated from; absent for the routes API-004 allows. */
  operation: string | null;
}

declare module 'fastify' {
  interface FastifyInstance {
    /** OPS-410: where a security log line and an unexpected error are counted for `system.status`. */
    eventCounters: EventCounters;
    /** Every route registered, for the registry contract test (API-001). */
    routeTable: RouteEntry[];
  }
}

export interface AppDeps {
  env: Env;
  /** The database handle (the client connects lazily, so the process starts with the database down). */
  db: Db;
  /** Directory of the built SPA; default is apps/web/dist next to this package. */
  webRoot?: string;
  /**
   * The operations to serve. The default is the production registry. Tests add test-only operations here, never in
   * production code (canon gap 19: a test double registered only in test code).
   */
  operations?: readonly OperationDef[];
  /** Resolves the caller. The default is the real one (session cookie or the single token, REL-111, REL-112). */
  resolvePrincipal?: PrincipalResolver;
  /** Destination of the application log; a test captures it (the canary of REL-AC-10). Defaults to stdout. */
  logStream?: NodeJS.WritableStream;
  /** A prepared service layer (tests inject a fixed clock); built from `db` and `env` when absent. */
  services?: Services;
  /** Test only (the P12a spike stub): replaces the registry-generated server factory of `/mcp`. Production never sets it. */
  mcpFactory?: McpServerFactory;
}

const DEFAULT_WEB_ROOT = fileURLToPath(new URL('../../web/dist', import.meta.url));

/** `/projects/{projectRef}/milestones` as a matcher over concrete request paths (for the 405 answer). */
function pathMatcher(operation: OperationDef): RegExp {
  const escaped = restUrl(operation).replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{[A-Za-z0-9_]+\}/g, '[^/]+');
  return new RegExp(`^${escaped}/?$`);
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { env, db } = deps;
  const operations = deps.operations ?? PRODUCTION_OPERATIONS;
  const services =
    deps.services ??
    createServices({ db, clock: env.testNow ? fixedClock(env.testNow) : undefined, config: serviceConfigFromEnv(env), auth: authConfigFromEnv(env) });

  const app = Fastify({
    logger: {
      level: env.logLevel,
      ...(deps.logStream ? { stream: deps.logStream } : {}),
      redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
      // OPS-400: the log records the route template, never the raw URL.
      serializers: {
        req(request: FastifyRequest) {
          return { method: request.method, route: request.routeOptions?.url ?? null };
        },
      },
    },
    // API-013: a valid client id is echoed, anything else replaced by `req_<ULID>`.
    genReqId: (request) => requestIdFor(request, newRequestId),
    requestIdHeader: false,
    // SEC-343: 1 MiB by default, 30 s / 10 s / 5 s timeouts, 16 KiB of headers.
    bodyLimit: 1024 * 1024,
    requestTimeout: 30_000,
    connectionTimeout: CONNECTION_IDLE_MS,
    keepAliveTimeout: 5_000,
    routerOptions: { maxParamLength: 8192 },
    http: { maxHeaderSize: 16 * 1024 },
    // REL-116: the client address is the one the trusted reverse proxy forwards (PP_TRUSTED_PROXY); without it, the socket's.
    trustProxy: env.trustedProxy ?? false,
    // SEC-304, SEC-340 (OWN-D154): a URL the router refuses (a percent sequence that cannot be decoded, a parameter over the
    // limit) never reaches a hook. Without this the framework answered with its own JSON, which repeated the path and had
    // neither the security headers nor the request id.
    frameworkErrors: (error, request, reply) => {
      for (const [name, value] of Object.entries(unroutedHeaders(env, request.id))) void reply.header(name, value);
      if (error.code === 'FST_ERR_BAD_URL') return void sendProblem(request, reply, new DomainError('bad_request', { detail: 'The request path is not valid.' }));
      if (error.code === 'FST_ERR_MAX_PARAM_LENGTH') return void sendProblem(request, reply, new DomainError('uri_too_long', { detail: 'A path parameter is too long.' }));
      request.log.error({ error: describeError(error) }, 'framework error');
      services.eventCounts.record('error');
      return void sendProblem(request, reply, new DomainError('internal', { detail: 'An internal error occurred.' }));
    },
    // The same for a request the HTTP parser refuses (malformed, header block over 16 KiB, timed out): no request object exists,
    // so the answer is written to the socket, as a problem document with the same headers. Behind the reverse proxy only a
    // caller on the server itself can cause one.
    clientErrorHandler: (error, socket) => {
      if (error.code === 'ECONNRESET' || socket.destroyed) return;
      const requestId = newRequestId();
      app.log.trace({ reqId: requestId, error: describeError(error) }, 'client error');
      if (socket.writable) socket.write(clientErrorResponse(error.code, requestId, unroutedHeaders(env, requestId)));
      socket.destroy(error);
    },
  });

  app.decorate('eventCounters', services.eventCounts);
  const routeTable: RouteEntry[] = [];
  app.decorate('routeTable', routeTable);
  app.addHook('onRoute', (route) => {
    const config = route.config as { operation?: string } | undefined;
    for (const method of Array.isArray(route.method) ? route.method : [route.method]) {
      routeTable.push({ method, url: route.url, operation: config?.operation ?? null });
    }
  });

  // The order matters (OWN-D167): headers, the count of the client address, the checks that need no identity, access.
  installHooks(app, env);
  installAddressLimit(app, services);
  installRequestChecks(app, env);
  // SEC-060: the single default-deny hook, registered once at the root before any route.
  const resolvePrincipal = deps.resolvePrincipal ?? createPrincipalResolver(services);
  installAccess(app, { env, services, operations, resolvePrincipal });
  installFileGuard(app);
  // API-010: bodies are application/json only; Fastify's built-in text/plain parser would let other types through.
  app.removeContentTypeParser('text/plain');
  // A DELETE has no body. Many clients still name the JSON type on it: with nothing in it that is a request without a body, not broken JSON (OWN-D162).
  // Everything else goes to Fastify's own parser, which refuses `__proto__` and `constructor` keys (SEC-302).
  const parseJson = app.getDefaultJsonParser('error', 'error');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (request, body, done) => {
    if (request.method === 'DELETE' && body === '') done(null, undefined);
    else parseJson(request, body as string, done);
  });

  const webRoot = deps.webRoot ?? DEFAULT_WEB_ROOT;
  const hasSpa = existsSync(webRoot);
  const matchers = operations.map((operation) => ({ matcher: pathMatcher(operation), method: operation.rest.method }));
  installProblemHandlers(app, (request) => {
    const path = (request.raw.url ?? '').split('?')[0] ?? '';
    const allowed = [...new Set(matchers.filter((entry) => entry.matcher.test(path)).map((entry) => entry.method))];
    // A method the path does have is no "method not allowed": the path differs from the route by a trailing slash, and is unknown.
    if (allowed.length > 0 && !allowed.includes(request.method as (typeof allowed)[number])) {
      return new DomainError('method_not_allowed', { detail: 'This method is not allowed on this path.', headers: { allow: allowed.join(', ') } });
    }
    return new DomainError('not_found', { detail: 'No such resource.' });
  }, async (request, reply) => {
    // SEC-345: the SPA's client-side routes (`/roadmap`, `/settings/users`, ...) answer the page; the app shows its own not-found state.
    const path = pathOf(request); // decoded: `/%61pi/...` is never answered with the page
    const wantsPage = String(request.headers.accept ?? '').includes('text/html');
    if (!hasSpa || request.method !== 'GET' || !wantsPage || isApiPath(path) || !isPlainPath(path) || path.startsWith('/__test/')) return false;
    await reply.header('cache-control', 'no-cache').sendFile('index.html');
    return true;
  });

  // The registry is the one source of routes (API-001); the contract test lists everything that is not generated.
  registerRegistryRoutes(app, operations, { env, services });

  // MCP-001: `POST /mcp` (API-004: the one route that is not a registry operation); tools are generated from the registry.
  if (deps.mcpFactory) mountMcp(app, { factory: deps.mcpFactory, publicBaseUrl: env.publicBaseUrl });
  else mountPpMcp(app, { env, services, operations });

  // API-004: the two documentation routes are the only routes besides the registry's, SPA files and MCP.
  await registerDocumentation(app, operations);

  // Test-only write path for the isolation scenario S00-2 (canon gap 19: a test double registered only when
  // NODE_ENV=test; it is not an operation, is not in the registry and is never registered in production).
  if (env.nodeEnv === 'test') {
    const markers = db.collection<{ _id: string; value: string }>('testMarkers');
    app.post<{ Body: { value: string } }>(
      '/__test/markers',
      { schema: { body: { type: 'object', required: ['value'], additionalProperties: false, properties: { value: { type: 'string', maxLength: 100 } } } } },
      async (request, reply) => {
        await markers.insertOne({ _id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, value: request.body.value });
        return reply.code(201).send({ ok: true });
      },
    );
    app.get('/__test/markers', async () => ({ markers: (await markers.find().toArray()).map((m) => m.value) }));
  }

  if (hasSpa) {
    // SEC-345 (no listing, no dotfiles) and SEC-340 (cache): hashed assets are immutable, index.html is revalidated.
    await app.register(fastifyStatic, {
      root: webRoot,
      prefix: '/',
      dotfiles: 'ignore', // SEC-345: never served; 'ignore' answers 404 like a missing file, which the reserved PRM route of MCP-026 needs
      index: ['index.html'],
      cacheControl: false,
      setHeaders: (reply, filePath) => {
        void reply.header('cache-control', filePath.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });
  }

  return app;
}

export { fastifyPath };

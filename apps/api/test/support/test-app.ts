// Builds the application against a throw-away database with test-only operations and a test principal resolver.
// Nothing here is imported by production code (canon gap 19, CV-12: a test double, not a feature flag).
import type { FastifyInstance } from 'fastify';
import type { Db } from 'mongodb';
import type { McpServerFactory } from '@modelcontextprotocol/server';
import { buildApp } from '../../src/app.ts';
import { loadEnv } from '../../src/config/env.ts';
import type { Env } from '../../src/config/env.ts';
import type { TimeLimits } from '../../src/config/limits.ts';
import { PRODUCTION_OPERATIONS } from '../../src/registry/index.ts';
import type { OperationDef } from '../../src/registry/types.ts';
import type { PrincipalResolver } from '../../src/http/routes.ts';
import type { Principal } from '../../src/services/context.ts';
import { createServices } from '../../src/services/create-services.ts';
import type { Services } from '../../src/services/services.ts';
import type { Clock } from '../../src/services/clock.ts';
import type { EntityRegistry } from '../../src/services/changes/entity-def.ts';
import { fixedClock } from '../../src/services/clock.ts';
import { authConfigFromEnv, serviceConfigFromEnv } from '../../src/services/auth/config.ts';
import { createTestDb, TEST_MONGO_URI } from './testdb.ts';
import type { LoadHooks } from '../../src/services/plan/data.ts';

export function testEnv(overrides: Record<string, string> = {}): Env {
  return loadEnv({
    NODE_ENV: 'test',
    PP_PUBLIC_BASE_URL: 'http://localhost:3100',
    PP_MONGODB_URI: TEST_MONGO_URI,
    PP_SESSION_SECRET: 'p'.repeat(48),
    PP_LOG_LEVEL: 'silent',
    // SEC-344: the tests run on a clock that stands still, so a window would never refill. The rate-class tests switch it on,
    // and an app a test builds as production or development has the limits on, as it must.
    ...((overrides.NODE_ENV ?? 'test') === 'test' ? { PP_RATE_LIMIT_ENABLED: 'false' } : {}),
    ...overrides,
  });
}

/** The one identity of simple access mode (REL-115), as a principal the test resolver hands out. */
export const OWNER_PRINCIPAL: Principal = {
  access: { userId: 'usr_owner', role: 'owner', tokenId: null, scopes: new Set(['read', 'propose', 'status', 'plan:write', 'admin']), includeRestricted: true, restrictedProjectIds: 'all', channel: 'ui' },
  actor: { userId: 'usr_owner', tokenId: null, name: 'Owner', tool: null },
};

/** `x-test-principal: owner` signs the request in as the owner; any other value, or none, is anonymous. */
export const headerResolver: PrincipalResolver = async (request) => {
  const who = request.headers['x-test-principal'];
  if (who === 'owner') return OWNER_PRINCIPAL;
  // The same identity reaching the API with a token: its idempotency scope is the token id, not the user id (API-048).
  if (who === 'token') return { access: { ...OWNER_PRINCIPAL.access, tokenId: 'tok_01JD5K8Q2M7R4T9W3XAB6C0DEF', channel: 'api' }, actor: { ...OWNER_PRINCIPAL.actor, tokenId: 'tok_01JD5K8Q2M7R4T9W3XAB6C0DEF', name: 'API token' } };
  return null;
};

export const AS_OWNER = { 'x-test-principal': 'owner' } as const;
export const AS_TOKEN = { 'x-test-principal': 'token' } as const;

export interface TestApp {
  app: FastifyInstance;
  /** The service layer the app runs on, for tests that call a service directly. */
  services: Services;
  db: Db;
  env: Env;
  close(): Promise<void>;
}

export interface TestAppOptions {
  operations?: readonly OperationDef[];
  resolvePrincipal?: PrincipalResolver;
  env?: Record<string, string>;
  db?: Db;
  clock?: Clock;
  entities?: EntityRegistry;
  /** Use the real principal resolver (session cookie and token) instead of the test header resolver. */
  realAccess?: boolean;
  logStream?: NodeJS.WritableStream;
  /** Shorter time limits than a deployment can set (owner 2026-12-30). */
  timeLimits?: Partial<TimeLimits>;
  /** A directory standing in for the built SPA (SEC-345). */
  webRoot?: string;
  /** Runs between two collection reads of a plan read model (P05-AC-27). */
  planHooks?: LoadHooks;
  /** Replaces the constant-time comparison so a test can count it (REL-AC-02). */
  compare?: (candidate: string, configured: string) => boolean;
  /** Test only: mounts extra routes after the application is built and before it is ready (the MCP spike stub, P12a). */
  beforeReady?: (app: FastifyInstance) => void | Promise<void>;
  /** Test only: replaces the registry-generated MCP server factory (the P12a stub). */
  mcpFactory?: McpServerFactory;
}

export async function buildTestApp(options: TestAppOptions = {}): Promise<TestApp> {
  const db = options.db ?? (await createTestDb('app'));
  const base = testEnv(options.env);
  const env: Env = { ...base, timeLimits: { ...base.timeLimits, ...options.timeLimits } };
  const services = createServices({ db, clock: options.clock ?? fixedClock(new Date('2026-12-04T15:04:05.123Z')), config: { ...serviceConfigFromEnv(env), nodeEnv: 'test' }, auth: { ...authConfigFromEnv(env), ...(options.compare ? { compare: options.compare } : {}) }, ...(options.entities ? { entities: options.entities } : {}), ...(options.planHooks ? { planHooks: options.planHooks } : {}) });
  const app = await buildApp({
    env,
    db,
    services,
    operations: options.operations ?? PRODUCTION_OPERATIONS,
    ...(options.realAccess ? {} : { resolvePrincipal: options.resolvePrincipal ?? headerResolver }),
    ...(options.logStream ? { logStream: options.logStream } : {}),
    ...(options.webRoot ? { webRoot: options.webRoot } : {}),
    ...(options.mcpFactory ? { mcpFactory: options.mcpFactory } : {}),
  });
  if (options.beforeReady) await options.beforeReady(app);
  await app.ready();
  return { app, services, db, env, close: () => app.close() };
}

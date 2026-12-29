// Helpers for the reference-data tests (P2): a migrated throw-away database, the production registry, and a small
// request function. The header resolver stands in for the credential layer (the real one is tested in R1-ACCESS).
import type { Db } from 'mongodb';
import { runMigrations } from '../../src/db/migrations.ts';
import { AS_OWNER, AS_TOKEN, buildTestApp, headerResolver, OWNER_PRINCIPAL } from './test-app.ts';
import type { PrincipalResolver } from '../../src/http/routes.ts';
import type { TestApp } from './test-app.ts';
import { createTestDb } from './testdb.ts';
import type { LoadHooks } from '../../src/services/plan/data.ts';
import type { Clock } from '../../src/services/clock.ts';

export interface Call {
  token?: boolean;
  body?: unknown;
  query?: Record<string, string>;
  ifMatch?: number | string;
  key?: string;
  headers?: Record<string, string>;
}

/** `x-test-principal: other` is a signed-in caller who is not the owner (simple access mode refuses it everywhere, REL-117). */
export const AS_OTHER = { 'x-test-principal': 'other' } as const;
export const AS_NOBODY = { 'x-test-principal': 'none' } as const;
/** Test-only roles for the read-model redaction tests: a viewer, and a planner who may see the projects named in `x-test-restricted` (comma list of ids). */
export const AS_VIEWER = { 'x-test-principal': 'viewer' } as const;
export const asPlanner = (restrictedIds: readonly string[] = []): Record<string, string> => ({ 'x-test-principal': 'planner', 'x-test-restricted': restrictedIds.join(',') });
const resolver: PrincipalResolver = async (request) => {
  const who = request.headers['x-test-principal'];
  if (who === 'other') return { access: { ...OWNER_PRINCIPAL.access, userId: 'usr_guest', role: 'viewer', scopes: new Set(['read']) }, actor: { userId: 'usr_guest', tokenId: null, name: 'Guest', tool: null } };
  // the read-model tests act as `usr_owner` with another role: `authorize()` still admits only the owner id in Releases 1-3
  if (who === 'viewer') return { access: { ...OWNER_PRINCIPAL.access, role: 'viewer', scopes: new Set(['read']), includeRestricted: false, restrictedProjectIds: new Set() }, actor: OWNER_PRINCIPAL.actor };
  if (who === 'planner') {
    const ids = String(request.headers['x-test-restricted'] ?? '').split(',').filter((id) => id !== '');
    return { access: { ...OWNER_PRINCIPAL.access, role: 'planner', includeRestricted: false, restrictedProjectIds: new Set(ids) }, actor: OWNER_PRINCIPAL.actor };
  }
  return headerResolver(request);
};

export interface Ref extends TestApp {
  /** `body` is `any` on purpose: the tests read response members by path and assert them one by one. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  call(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, options?: Call): Promise<{ status: number; body: any; headers: Record<string, unknown> }>;
}

export async function refApp(options: { db?: Db; label?: string; planHooks?: LoadHooks; env?: Record<string, string>; clock?: Clock } = {}): Promise<Ref> {
  const db = options.db ?? (await createTestDb(options.label ?? 'ref'));
  await runMigrations(db);
  const test = await buildTestApp({ db, resolvePrincipal: resolver, ...(options.clock ? { clock: options.clock } : {}), ...(options.env ? { env: options.env } : {}), ...(options.planHooks ? { planHooks: options.planHooks } : {}) });
  return {
    ...test,
    async call(method, url, options = {}) {
      const response = await test.app.inject({
        method,
        url: `/api/v1${url}`,
        query: options.query ?? {},
        headers: {
          ...(options.token ? AS_TOKEN : AS_OWNER),
          ...(options.ifMatch !== undefined ? { 'if-match': typeof options.ifMatch === 'number' ? `"${options.ifMatch}"` : options.ifMatch } : {}),
          ...(options.key ? { 'idempotency-key': options.key } : {}),
          ...(options.headers ?? {}),
        },
        ...(options.body !== undefined ? { payload: options.body as object } : {}),
      });
      const parse = (): unknown => {
        try {
          return response.body ? JSON.parse(response.body) : null;
        } catch {
          return response.body;
        }
      };
      return { status: response.statusCode, body: parse(), headers: response.headers };
    },
  };
}

/** The version a read answers in its `ETag`. */
export const etagOf = (headers: Record<string, unknown>): number => Number(String(headers.etag).replaceAll('"', ''));

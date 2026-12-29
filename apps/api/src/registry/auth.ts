// REL-111: the three authentication operations of simple access mode. No other `auth.*` operation exists (REL-115).
// The credential check itself is in the access layer (`http/access.ts`, `services/auth/access-control.ts`); these
// handlers only call it and shape the answer. Their authorization group is G00/G01; role and scope are recorded and unused.
import { z } from 'zod';
import { defineOperation } from './types.ts';
import type { OperationDef } from './types.ts';
import { ownerPrincipal } from '../services/context.ts';
import { clearCookie, sessionCookie } from '../http/cookies.ts';

const problem = (code: string, status: number, title: string, detail: string, instance: string) => ({
  type: `urn:pp:problem:${code}`,
  title,
  status,
  detail,
  instance,
  code,
  requestId: 'req_01JD5K8Q2M7R4T9W3XAB6C0DEF',
});

const common = {
  area: 'auth' as const,
  mcp: null,
  planWrite: false,
  concurrency: 'none' as const,
  // Sign-in and sign-out hold the session id: they never take an Idempotency-Key, so it can never be stored in a record.
  idempotency: 'none' as const,
  rateLimit: 'auth' as const,
  audience: 'n/a' as const,
  asOf: false,
  since: '1.0',
};

/** POST /auth/login: the single password (REL-111 (2)). 204 with the cookie, 401 `invalid_credentials`, 429 `rate_limited`. */
export const authLogin: OperationDef = defineOperation({
  ...common,
  name: 'auth.login',
  summary: 'Sign in with the web password',
  description:
    'Compares the password with `PP_APP_PASSWORD` in constant time. On success a server-side session is created and the response is 204 with the session cookie (`HttpOnly`, `SameSite=Lax`, `Secure` over https). Any failure is the same 401 `invalid_credentials`. After 10 failures from one address in 15 minutes the address is answered 429 `rate_limited` for 15 minutes. Read the CSRF token with `auth.session`.',
  input: { body: z.strictObject({ password: z.string() }) },
  output: z.null(),
  outputKind: 'none',
  rest: { method: 'POST', path: '/auth/login', successStatus: 204, public: true, sessionOnly: true },
  authz: { minRole: 'viewer', scopes: [], group: 'G00', restricted: 'n/a' },
  mutating: true,
  audit: { entities: ['sessions'], actions: ['create'] },
  examples: [
    { name: 'signed in', request: { body: { password: '<the web password>' } }, response: null },
    { name: 'wrong password', status: 401, response: problem('invalid_credentials', 401, 'Invalid email or password', 'Password is incorrect.', '/api/v1/auth/login') },
    { name: 'throttled', status: 429, response: { ...problem('rate_limited', 429, 'Too many requests', 'Too many sign-in attempts. Try again later.', '/api/v1/auth/login'), retryAfterSeconds: 900 } },
  ],
  problemStatuses: [401, 429],
  handler: async (ctx, input) => {
    const client = ctx.client?.ip ?? 'unknown';
    const token = await ctx.services.access.signIn(client, String(input.body.password), ctx.client?.userAgent ?? null, ctx.session);
    const name = (await ctx.services.users.displayName(ctx.access, 'usr_owner')) ?? 'Owner';
    const owner = ownerPrincipal('ui', name, { kind: 'session', token });
    await ctx.services.auth.signedIn({ access: owner.access, actor: owner.actor, requestId: ctx.requestId, session: ctx.session });
    return { data: null, headers: { 'set-cookie': sessionCookie(ctx.services.access.cookie, token) } };
  },
});

const SessionUser = z.strictObject({ id: z.literal('usr_owner'), name: z.string(), role: z.literal('owner') });
const SessionInfo = z.strictObject({ authenticated: z.boolean(), user: SessionUser.optional(), csrf: z.string().optional() });

/** GET /auth/session: who the cookie is (REL-111 (4)); anonymous callers get `authenticated: false`. */
export const authSession: OperationDef = defineOperation({
  ...common,
  name: 'auth.session',
  summary: 'Read the current session',
  description: 'Returns `{ authenticated, user?, csrf? }`. `csrf` is the value for the `X-PP-CSRF` header of every write made with the cookie. Public: with no valid session the answer is `authenticated: false`. The API token cannot call it (403 `session_required`).',
  input: {},
  output: SessionInfo,
  outputKind: 'json',
  rest: { method: 'GET', path: '/auth/session', successStatus: 200, public: true, sessionOnly: true },
  authz: { minRole: 'viewer', scopes: [], group: 'G00', restricted: 'n/a' },
  mutating: false,
  audit: 'none',
  rateLimit: 'read',
  examples: [
    { name: 'signed in', response: { data: { authenticated: true, user: { id: 'usr_owner', name: 'Owner', role: 'owner' }, csrf: 'Zm9yLWRvY3VtZW50YXRpb24tb25seQ' } } },
    { name: 'anonymous', response: { data: { authenticated: false } } },
  ],
  handler: async (ctx) => {
    if (ctx.credential?.kind !== 'session') return { data: { authenticated: false } };
    return { data: await ctx.services.auth.describe({ access: ctx.access, actor: ctx.actor, requestId: ctx.requestId, credential: ctx.credential }) };
  },
});

/** POST /auth/logout: deletes the session row and clears the cookie (REL-111 (4)). */
export const authLogout: OperationDef = defineOperation({
  ...common,
  name: 'auth.logout',
  summary: 'Sign out',
  description: 'Deletes the session row and clears the cookie; the old cookie is 401 afterwards. Send `{}` as the body. Cookie writes need the `X-PP-CSRF` header.',
  input: { body: z.strictObject({}) },
  output: z.null(),
  outputKind: 'none',
  rest: { method: 'POST', path: '/auth/logout', successStatus: 204, sessionOnly: true },
  authz: { minRole: 'viewer', scopes: [], group: 'G01', restricted: 'n/a' },
  mutating: true,
  audit: { entities: ['sessions'], actions: ['delete'] },
  examples: [
    { name: 'signed out', request: { body: {} }, response: null },
    { name: 'csrf missing', status: 403, response: problem('csrf_failed', 403, 'CSRF check failed', 'The X-PP-CSRF header is missing or wrong.', '/api/v1/auth/logout') },
  ],
  handler: async (ctx) => {
    await ctx.services.auth.logout({ access: ctx.access, actor: ctx.actor, requestId: ctx.requestId, credential: ctx.credential, session: ctx.session });
    return { data: null, headers: { 'set-cookie': clearCookie(ctx.services.access.cookie) } };
  },
});

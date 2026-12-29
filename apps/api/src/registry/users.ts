// REL-115, DM-117: the only `users.*` operations of simple access mode. Both act on the one identity (`me` is a literal).
import { z } from 'zod';
import { defineOperation } from './types.ts';
import type { OperationDef } from './types.ts';

const Preferences = z.strictObject({ preferences: z.record(z.string(), z.unknown()) });
const common = { area: 'users' as const, mcp: null, planWrite: false, concurrency: 'none' as const, audience: 'n/a' as const, asOf: false, since: '1.0', outputKind: 'json' as const };

export const usersPreferencesGet: OperationDef = defineOperation({
  ...common,
  name: 'users.preferences.get',
  summary: 'Read your display preferences',
  description: 'Returns the caller\'s free-form preferences object (`me` is a literal, never a user id).',
  input: {},
  output: Preferences,
  rest: { method: 'GET', path: '/users/me/preferences', successStatus: 200 },
  authz: { minRole: 'viewer', scopes: ['read'], group: 'G03', restricted: 'n/a' },
  mutating: false,
  idempotency: 'natural',
  audit: 'none',
  rateLimit: 'read',
  examples: [{ name: 'preferences', response: { data: { preferences: { startPage: 'roadmap' } } } }],
  handler: async (ctx) => ({ data: { preferences: await ctx.services.preferences.get({ access: ctx.access, actor: ctx.actor }) } }),
});

export const usersPreferencesUpdate: OperationDef = defineOperation({
  ...common,
  name: 'users.preferences.update',
  summary: 'Merge into your display preferences',
  description:
    'A top-level key of `preferences` replaces the stored key; `null` removes it. At most 16 KiB after the merge, keys of at most 64 characters with no `$` prefix and no dot, at most one write per second. No version, no audit record, no feed record. Session only.',
  input: { body: z.strictObject({ preferences: z.record(z.string().max(64), z.unknown()) }) },
  output: Preferences,
  rest: { method: 'PATCH', path: '/users/me/preferences', successStatus: 200, sessionOnly: true },
  authz: { minRole: 'viewer', scopes: [], group: 'G01', restricted: 'n/a' },
  mutating: true,
  idempotency: 'natural',
  // DM-117: the one write that is neither audited nor a change set; the registry lint lists it as the exemption.
  audit: 'none',
  rateLimit: 'write',
  examples: [
    { name: 'merge', request: { body: { preferences: { startPage: 'roadmap', staleNote: null } } }, response: { data: { preferences: { startPage: 'roadmap' } }, warnings: [], changeSetId: null } },
  ],
  problemStatuses: [422],
  handler: async (ctx, input) => ({ data: { preferences: await ctx.services.preferences.update({ access: ctx.access, actor: ctx.actor, session: ctx.session }, input.body.preferences as Record<string, unknown>) } }),
});

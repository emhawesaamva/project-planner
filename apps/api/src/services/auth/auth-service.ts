// REL-111 (4), SEC-411: what an authenticated caller can do about their own session. Each entry point authorises once
// (REL-117, REL-AC-12). Sign-in itself (before any identity exists) is in `access-control.ts`.
import type { ClientSession } from 'mongodb';
import type { IdFactory } from '@pp/schema';
import type { UserRepository } from '../../repositories/users.ts';
import type { AuditRepository } from '../changes/audit-repository.ts';
import { authorize } from '../authorize.ts';
import type { Clock } from '../clock.ts';
import type { AccessContext, Actor, Credential } from '../context.ts';
import type { AccessControl } from './access-control.ts';

export interface AuthContext {
  access: AccessContext;
  actor: Actor;
  requestId: string;
  credential?: Credential | undefined;
  session?: ClientSession | undefined;
}

export interface SessionDescription {
  authenticated: true;
  user: { id: string; name: string; role: 'owner' };
  csrf?: string;
}

export interface AuthService {
  /** Audits a successful sign-in (SEC-411: a successful owner login is an audit record of entity type `sessions`). */
  signedIn(ctx: AuthContext): Promise<void>;
  /** REL-111 (4): deletes the caller's session row and audits it. A token has no session to delete. */
  logout(ctx: AuthContext): Promise<void>;
  /** REL-111 (4): the caller as `auth.session` reports it. */
  describe(ctx: AuthContext): Promise<SessionDescription>;
}

export function createAuthService(deps: { access: AccessControl; audit: AuditRepository; users: UserRepository; ids: IdFactory; clock: Clock }): AuthService {
  const event = (ctx: AuthContext, action: 'create' | 'delete') => ({
    _id: deps.ids.next('aud'),
    at: deps.clock.now(),
    actor: { userId: ctx.actor.userId, tokenId: null, name: ctx.actor.name },
    channel: ctx.access.channel,
    requestId: ctx.requestId,
    tool: null,
    changeSetId: null,
    entityType: 'sessions',
    entityId: ctx.actor.userId,
    projectId: null,
    action,
    diff: [],
    detail: null,
    reason: null,
    proposalId: null,
    cascade: false,
    versionAfter: null,
  });
  return {
    async signedIn(ctx) {
      authorize(ctx.actor, 'auth.login');
      await deps.audit.insertMany([event(ctx, 'create')], ctx.session ? { session: ctx.session } : {});
    },
    async logout(ctx) {
      authorize(ctx.actor, 'auth.logout');
      if (ctx.credential?.kind === 'session') await deps.access.sessions.remove(ctx.credential.token, ctx.session);
      await deps.audit.insertMany([event(ctx, 'delete')], ctx.session ? { session: ctx.session } : {});
    },
    async describe(ctx) {
      authorize(ctx.actor, 'auth.session');
      const name = (await deps.users.displayName(ctx.access, ctx.actor.userId)) ?? ctx.actor.name;
      return {
        authenticated: true,
        user: { id: ctx.actor.userId, name, role: 'owner' },
        ...(ctx.credential?.kind === 'session' ? { csrf: deps.access.csrf(ctx.credential.token) } : {}),
      };
    },
  };
}

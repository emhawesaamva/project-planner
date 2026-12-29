// DM-117, API-140 (users.preferences.*): the owner's free-form display preferences. A top-level key of the patch
// replaces the stored key and `null` removes it; at most 16 KiB serialised; at most one write per second per user;
// no version bump, no audit record, no feed record.
import type { ClientSession } from 'mongodb';
import { DomainError, validationError } from '../problem/problem.ts';
import type { ProblemError } from '../problem/problem.ts';
import type { Preferences, UserRepository } from '../repositories/users.ts';
import { badKey } from '../http/input-guard.ts';
import { authorize } from './authorize.ts';
import type { Clock } from './clock.ts';
import type { AccessContext, Actor } from './context.ts';

export interface PreferencesContext {
  access: AccessContext;
  actor: Actor;
  session?: ClientSession | undefined;
}

export interface PreferencesService {
  get(ctx: PreferencesContext): Promise<Preferences>;
  update(ctx: PreferencesContext, patch: Record<string, unknown>): Promise<Preferences>;
}

export const MAX_PREFERENCES_BYTES = 16 * 1024;
const MAX_KEY_LENGTH = 64;
const MIN_WRITE_GAP_MS = 1000;

/** SEC-302, DM-117: the keys of the object and of every object in it are `[A-Za-z0-9_-]{1,64}` and no reserved word (it is stored as a document). */
const KEY = new RegExp(`^[A-Za-z0-9_-]{1,${MAX_KEY_LENGTH}}$`);
const fine = (value: unknown): boolean =>
  value === null || typeof value !== 'object' || (Array.isArray(value) ? value.every(fine) : Object.entries(value).every(([key, item]) => KEY.test(key) && !badKey(key) && fine(item)));

function keyErrors(patch: Record<string, unknown>): ProblemError[] {
  // the key itself is user text: never echo it
  return fine(patch) ? [] : [{ source: 'body', path: '/preferences', code: 'invalid_key', message: 'A key is not 1 to 64 letters, digits, dashes or underscores, or is a reserved word.' }];
}

export function createPreferencesService(deps: { users: UserRepository; clock: Clock }): PreferencesService {
  const lastWrite = new Map<string, number>();
  // One write at a time per process: the read-merge-write below is not atomic in the database.
  let queue: Promise<unknown> = Promise.resolve();
  return {
    async get(ctx) {
      authorize(ctx.actor, 'users.preferences.get');
      return (await deps.users.getPreferences(ctx.access, ctx.actor.userId)) ?? {};
    },
    async update(ctx, patch) {
      authorize(ctx.actor, 'users.preferences.update');
      const run = async (): Promise<Preferences> => {
        const errors = keyErrors(patch);
        if (errors.length > 0) throw validationError(errors);
        const now = deps.clock.now().getTime();
        const previous = lastWrite.get(ctx.actor.userId);
        if (previous !== undefined && now - previous < MIN_WRITE_GAP_MS) {
          const wait = Math.max(1, Math.ceil((MIN_WRITE_GAP_MS - (now - previous)) / 1000));
          throw new DomainError('rate_limited', { detail: 'Preferences can be written once per second.', extra: { retryAfterSeconds: wait }, headers: { 'retry-after': String(wait) } });
        }
        const merged = new Map(Object.entries((await deps.users.getPreferences(ctx.access, ctx.actor.userId)) ?? {}));
        for (const [key, value] of Object.entries(patch)) {
          if (value === null) merged.delete(key);
          else merged.set(key, value);
        }
        const result = Object.fromEntries(merged);
        if (Buffer.byteLength(JSON.stringify(result), 'utf8') > MAX_PREFERENCES_BYTES) {
          throw validationError([{ source: 'body', path: '/preferences', code: 'too_big', message: 'The merged preferences would exceed 16 KiB.' }]);
        }
        await deps.users.setPreferences(ctx.access, ctx.actor.userId, result);
        lastWrite.set(ctx.actor.userId, now);
        return result;
      };
      const next = queue.then(run, run);
      queue = next.catch(() => undefined);
      return await next;
    },
  };
}

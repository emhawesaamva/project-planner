// REL-111..116: what simple access mode needs before a caller has an identity: the password and token comparisons, the
// sign-in throttle, the global per-IP window, the session store and the CSRF token derivation. It is the authentication
// layer, not a service entry point: nobody is authorised yet, so it does not call `authorize()` (the meta-test of
// REL-AC-12 lists it as the one exempt interface). Secrets live only inside this closure; nothing here logs (the HTTP
// layer writes the one line of a refusal, `http/security-log.ts`, from the problem this layer throws).
import type { ClientSession, Db } from 'mongodb';
import { DomainError } from '../../problem/problem.ts';
import type { Clock } from '../clock.ts';
import { USR_OWNER } from '../context.ts';
import { credentialMarkOf, csrfTokenFor, randomDummy, secretEquals, sessionIdOf } from './crypto.ts';
import { RATE_DEFAULTS, RATE_WINDOW_MS } from '../../config/limits.ts';
import type { RateLimits } from '../../config/limits.ts';
import { createClassLimiter, createSignInThrottle, createSlidingWindow } from './limits.ts';
import type { ClassLimiter, SlidingWindow } from './limits.ts';
import { createSessionStore } from './sessions.ts';
import type { SessionStore } from './sessions.ts';

export interface AuthConfig {
  /** `PP_APP_PASSWORD`; null when unset, in which case every sign-in fails (fail closed). */
  appPassword: string | null;
  /** `PP_API_TOKEN`; null when unset or empty: the kill switch of REL-112. */
  apiToken: string | null;
  sessionSecret: string;
  cookieName: string;
  cookieSecure: boolean;
  /** `PP_RATE_GLOBAL_PER_MIN`. */
  globalPerMin: number;
  /** SEC-210 (OWN-D158): the per-class limits; the defaults when absent. */
  rateLimits?: RateLimits;
  /** The comparison; injectable so a test can count calls (REL-AC-02). Defaults to the constant-time one. */
  compare?: (candidate: string, configured: string) => boolean;
}

export const NO_ACCESS: AuthConfig = { appPassword: null, apiToken: null, sessionSecret: randomDummy(), cookieName: 'pp_session', cookieSecure: false, globalPerMin: 300 };

export interface AccessControl {
  readonly cookie: { readonly name: string; readonly secure: boolean };
  readonly sessions: SessionStore;
  /** REL-111 (2): checks the password, applies the throttle, creates the session; returns the cookie value. */
  signIn(client: string, password: string, userAgent: string | null, session?: ClientSession): Promise<string>;
  /** REL-112, REL-114: true when the bearer value is the configured token; always runs one comparison. */
  tokenMatches(value: string): boolean;
  csrf(sessionToken: string): string;
  csrfMatches(sessionToken: string, candidate: string): boolean;
  /** REL-116: counts one request of `client` against the global window. */
  globalHit(client: string): ReturnType<SlidingWindow['hit']>;
  /** SEC-210 (OWN-D158): the buckets of the rate classes and the token's in-flight count. */
  readonly rate: ClassLimiter;
  /** The limits in force, for `system.status` (OPS-007). */
  readonly rateLimits: RateLimits;
  /** The key of a session's buckets: a digest of the cookie value, so the value itself is held nowhere. */
  rateKeyOf(sessionToken: string): string;
}

const THROTTLE = { maxFailures: 10, windowMs: 15 * 60_000, blockMs: 15 * 60_000 } as const;

export function createAccessControl(db: Db, clock: Clock, config: AuthConfig): AccessControl {
  const compare = config.compare ?? secretEquals;
  // OWN-D158: a session is bound to the password it was made under; a changed password ends every session of the old one.
  const sessions = createSessionStore(db, clock, credentialMarkOf(config.appPassword));
  const throttle = createSignInThrottle(clock, THROTTLE);
  const window = createSlidingWindow(clock, config.globalPerMin, 60_000);
  const rateLimits = config.rateLimits ?? RATE_DEFAULTS;
  const rate = createClassLimiter(clock, rateLimits, RATE_WINDOW_MS);
  // A random value no input can equal: compared when nothing is configured, so timing does not reveal that it is unset.
  const dummy = randomDummy();
  return {
    cookie: { name: config.cookieName, secure: config.cookieSecure },
    sessions,
    async signIn(client, password, userAgent, session) {
      const state = throttle.check(client);
      if (state.blocked) {
        throw new DomainError('rate_limited', {
          detail: 'Too many sign-in attempts. Try again later.',
          extra: { retryAfterSeconds: state.retryAfterSeconds },
          headers: { 'retry-after': String(state.retryAfterSeconds) },
          log: { limit: 'signin' },
        });
      }
      // The comparison runs for every attempt (REL-114), whatever was configured or typed.
      const equal = compare(password, config.appPassword ?? dummy);
      if (!equal || config.appPassword === null) {
        throttle.failure(client);
        throw new DomainError('invalid_credentials', { detail: 'Password is incorrect.' });
      }
      throttle.success(client);
      return sessions.create(USR_OWNER, userAgent, session);
    },
    tokenMatches(value) {
      const equal = compare(value, config.apiToken ?? dummy);
      return equal && config.apiToken !== null;
    },
    csrf: (sessionToken) => csrfTokenFor(sessionToken, config.sessionSecret),
    csrfMatches: (sessionToken, candidate) => secretEquals(candidate, csrfTokenFor(sessionToken, config.sessionSecret)),
    globalHit: (client) => window.hit(client),
    rate,
    rateLimits,
    rateKeyOf: (sessionToken) => sessionIdOf(sessionToken),
  };
}

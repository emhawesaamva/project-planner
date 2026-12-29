// SEC-210, API-080 (OWN-D158): the rate classes and their numbers. Per principal, in a rolling 60 s window; REST and MCP
// share one set of buckets. The values are the owner's (OWN-D155): double those SEC-210 first wrote. A deployment may
// lower the token's by its four variables (config/env.ts); raising any of them is a change of this file.
export const RATE_WINDOW_MS = 60_000;

/** The classes a request is counted in. The registry's `auth` class is counted in none (sign-in has its own throttle). */
export const RATE_CLASSES = ['read', 'write', 'heavy'] as const;
export type RateClass = (typeof RATE_CLASSES)[number];

/** How the caller is known: the browser session or the one token. Each has its own row and its own buckets. */
export type RateKind = 'session' | 'token';

export interface ClassLimits {
  read: number;
  write: number;
  heavy: number;
}

export interface RateLimits {
  /** `PP_RATE_LIMIT_ENABLED`; false is accepted only when NODE_ENV=test (SEC-344). The global per-address limit is not switched by it. */
  enabled: boolean;
  session: ClassLimits;
  /** `concurrency`: requests of the token in flight at one time. */
  token: ClassLimits & { concurrency: number };
}

export const RATE_DEFAULTS: RateLimits = {
  enabled: true,
  session: { read: 1200, write: 240, heavy: 40 },
  token: { read: 240, write: 60, heavy: 20, concurrency: 8 },
};

/** The variables that lower the token's row, with the member each one sets. */
export const RATE_TOKEN_VARS = [
  { name: 'PP_RATE_TOKEN_READ_PER_MIN', member: 'read' },
  { name: 'PP_RATE_TOKEN_WRITE_PER_MIN', member: 'write' },
  { name: 'PP_RATE_TOKEN_HEAVY_PER_MIN', member: 'heavy' },
  { name: 'PP_RATE_TOKEN_CONCURRENCY', member: 'concurrency' },
] as const;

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

/** How long a connection may be silent before it is closed (SEC-343). An answer later than this reaches nobody. */
export const CONNECTION_IDLE_MS = 10_000;

/**
 * The time limits of a request and of its database calls (owner 2026-12-30). A request is answered with 504 `time_limit_exceeded`
 * at `answerMs`. Its work may go on until `workMs`, as the client may ask again with the same key; after that no database call is
 * begun and nothing is committed. `workMs` stays below the lease of an idempotency key (30 s), so a second try never runs beside the first.
 */
export interface TimeLimits {
  answerMs: number;
  workMs: number;
  /** One database call: the wait for a connection, and the wait for its answer. */
  databaseMs: number;
  /** A handler that has still not ended this long after `workMs` is given up: no database call of its own can be under way any more. */
  graceMs: number;
}
export const SERVER_SELECTION_MS = 5_000;
export const SOCKET_MARGIN_MS = 1_000;

export function timeLimitsOf(seconds: { request: number; database: number }): TimeLimits {
  const workMs = seconds.request * 1_000;
  const databaseMs = seconds.database * 1_000;
  // the longest one call can take (find the server, wait for a connection, connect, wait for the answer), which the driver tries twice;
  // after the call under way can come the end of its transaction and the return of its idempotency key
  const oneCallMs = 2 * (SERVER_SELECTION_MS + 3 * databaseMs + SOCKET_MARGIN_MS);
  return { answerMs: Math.min(workMs, CONNECTION_IDLE_MS - 1_000), workMs, databaseMs, graceMs: 3 * oneCallMs };
}

/** The variables that set them, in seconds, with the values they may take. */
export const TIME_VARS = {
  request: { name: 'PP_REQUEST_TIMEOUT_SECONDS', min: 1, max: 25, default: 25 },
  database: { name: 'PP_DB_TIMEOUT_SECONDS', min: 1, max: 25, default: 10 },
} as const;

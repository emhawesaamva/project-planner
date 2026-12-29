// REL-116: the two limits of simple access mode, kept in process memory on the injected clock (so tests control time).
// The api runs as one process; a restart forgets the counters, which only ever makes the limit more lenient by one window.
// Keys are client IP strings held in memory only and never stored. The log names one only on the line of a failed sign-in
// or of a rate-limit rejection (SEC-431, OWN-D154; `http/security-log.ts`).
import type { Clock } from '../clock.ts';

const SWEEP_EVERY_MS = 60_000;

/** A sliding window of `limit` hits per `windowMs` per key (API-080: rolling 60 s). */
export interface SlidingWindow {
  hit(key: string): { allowed: boolean; limit: number; remaining: number; resetEpochSeconds: number; retryAfterSeconds: number };
}

export function createSlidingWindow(clock: Clock, limit: number, windowMs: number): SlidingWindow {
  const hits = new Map<string, number[]>();
  let lastSweep = clock.now().getTime();
  return {
    hit(key) {
      const now = clock.now().getTime();
      if (now - lastSweep >= SWEEP_EVERY_MS || hits.size > 50_000) {
        for (const [name, times] of hits) if ((times[times.length - 1] ?? 0) <= now - windowMs) hits.delete(name);
        lastSweep = now;
      }
      const times = (hits.get(key) ?? []).filter((at) => at > now - windowMs);
      const allowed = times.length < limit;
      if (allowed) times.push(now);
      hits.set(key, times);
      const oldest = times[0] ?? now;
      const resetAt = oldest + windowMs;
      return {
        allowed,
        limit,
        remaining: Math.max(0, limit - times.length),
        resetEpochSeconds: Math.ceil(resetAt / 1000),
        retryAfterSeconds: Math.max(1, Math.ceil((resetAt - now) / 1000)),
      };
    },
  };
}

/** After `maxFailures` failures within `windowMs` from one key, that key is blocked for `blockMs` (REL-116). */
export interface SignInThrottle {
  /** `retryAfterSeconds` is set while the key is blocked. */
  check(key: string): { blocked: false } | { blocked: true; retryAfterSeconds: number };
  failure(key: string): void;
  success(key: string): void;
}

interface Attempts {
  failures: number;
  windowStart: number;
  blockedUntil: number;
}

export function createSignInThrottle(clock: Clock, options: { maxFailures: number; windowMs: number; blockMs: number }): SignInThrottle {
  const attempts = new Map<string, Attempts>();
  let lastSweep = clock.now().getTime();
  const sweep = (now: number): void => {
    if (now - lastSweep < SWEEP_EVERY_MS && attempts.size <= 50_000) return;
    for (const [key, entry] of attempts) if (entry.blockedUntil <= now && entry.windowStart + options.windowMs <= now) attempts.delete(key);
    lastSweep = now;
  };
  return {
    check(key) {
      const now = clock.now().getTime();
      sweep(now);
      const entry = attempts.get(key);
      if (entry && entry.blockedUntil > now) return { blocked: true, retryAfterSeconds: Math.max(1, Math.ceil((entry.blockedUntil - now) / 1000)) };
      return { blocked: false };
    },
    failure(key) {
      const now = clock.now().getTime();
      let entry = attempts.get(key);
      const blockOver = entry !== undefined && entry.blockedUntil > 0 && entry.blockedUntil <= now;
      const windowOver = entry !== undefined && entry.windowStart + options.windowMs <= now;
      if (!entry || blockOver || windowOver) {
        entry = { failures: 0, windowStart: now, blockedUntil: 0 };
        attempts.set(key, entry);
      }
      entry.failures += 1;
      if (entry.failures >= options.maxFailures) entry.blockedUntil = now + options.blockMs;
    },
    success(key) {
      attempts.delete(key);
    },
  };
}

export type WindowHit = ReturnType<SlidingWindow['hit']>;

/**
 * SEC-210 (OWN-D158): the buckets of the rate classes. One sliding window per kind of caller and class, keyed by the
 * caller (the session, or the one token), and a count of the token's requests in flight. In memory, like the global window.
 */
export interface ClassLimiter {
  readonly enabled: boolean;
  /** Counts one request of `key` in its class; `allowed` false when the class is used up (nothing is counted then). */
  hit(kind: 'session' | 'token', key: string, rateClass: 'read' | 'write' | 'heavy'): WindowHit;
  /** Takes a slot of the token's in-flight limit; false when all are taken. A taken slot is given back with `leave`. */
  enter(key: string): boolean;
  leave(key: string): void;
  /** The requests of `key` in flight now. */
  inFlight(key: string): number;
}

export function createClassLimiter(
  clock: Clock,
  limits: { enabled: boolean; session: { read: number; write: number; heavy: number }; token: { read: number; write: number; heavy: number; concurrency: number } },
  windowMs: number,
): ClassLimiter {
  const windows = {
    session: { read: createSlidingWindow(clock, limits.session.read, windowMs), write: createSlidingWindow(clock, limits.session.write, windowMs), heavy: createSlidingWindow(clock, limits.session.heavy, windowMs) },
    token: { read: createSlidingWindow(clock, limits.token.read, windowMs), write: createSlidingWindow(clock, limits.token.write, windowMs), heavy: createSlidingWindow(clock, limits.token.heavy, windowMs) },
  };
  const flying = new Map<string, number>();
  return {
    enabled: limits.enabled,
    hit: (kind, key, rateClass) => windows[kind][rateClass].hit(key),
    enter(key) {
      const now = flying.get(key) ?? 0;
      if (now >= limits.token.concurrency) return false;
      flying.set(key, now + 1);
      return true;
    },
    leave(key) {
      const now = flying.get(key) ?? 0;
      if (now <= 1) flying.delete(key);
      else flying.set(key, now - 1);
    },
    inFlight: (key) => flying.get(key) ?? 0,
  };
}

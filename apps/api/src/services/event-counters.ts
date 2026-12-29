// OPS-410 (OWN-D158): the 24-hour counts of the System page. Every security log line (`http/security-log.ts`) and every
// unexpected error is counted here as it is logged, by the hour, in memory: a restart starts the count again, and
// `since` says from when it runs. Nothing but a number per kind is held: no address, no route, no message.
import type { Clock } from './clock.ts';

export const COUNTED_EVENTS = ['auth.signin_failed', 'auth.signin_blocked', 'auth.token_rejected', 'access.denied', 'rate.limited', 'error'] as const;
export type CountedEvent = (typeof COUNTED_EVENTS)[number];

const HOUR_MS = 3_600_000;
const WINDOW_HOURS = 24;

export interface EventCounts {
  /** From when the counts run: the start of the process, or 24 hours ago when it has run for longer. */
  since: string;
  failedLogins: number;
  throttledLogins: number;
  refusedTokens: number;
  rateLimitHits: number;
  forbidden: number;
  errors: number;
}

export interface EventCounters {
  record(event: CountedEvent): void;
  last24h(): EventCounts;
}

export function createEventCounters(clock: Clock): EventCounters {
  const startedAt = clock.now().getTime();
  const hours = new Map<number, Partial<Record<CountedEvent, number>>>();
  const prune = (hour: number): void => {
    for (const key of hours.keys()) if (key <= hour - WINDOW_HOURS) hours.delete(key);
  };
  return {
    record(event) {
      const hour = Math.floor(clock.now().getTime() / HOUR_MS);
      prune(hour);
      const bucket = hours.get(hour) ?? {};
      bucket[event] = (bucket[event] ?? 0) + 1;
      hours.set(hour, bucket);
    },
    last24h() {
      const now = clock.now().getTime();
      const hour = Math.floor(now / HOUR_MS);
      prune(hour);
      const sum = (event: CountedEvent): number => [...hours.values()].reduce((total, bucket) => total + (bucket[event] ?? 0), 0);
      // whole hours are kept, so the window is the current hour and the 23 before it
      const windowStart = (hour - WINDOW_HOURS + 1) * HOUR_MS;
      return {
        since: new Date(Math.max(startedAt, windowStart)).toISOString(),
        failedLogins: sum('auth.signin_failed'),
        throttledLogins: sum('auth.signin_blocked'),
        refusedTokens: sum('auth.token_rejected'),
        rateLimitHits: sum('rate.limited'),
        forbidden: sum('access.denied'),
        errors: sum('error'),
      };
    },
  };
}

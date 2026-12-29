// OWN-D161: the pace of the heavy calls of the page (`changes.preview`, `plan.sizing`, `plan.finishBy`). A browser session may make 40 a minute (SEC-210), and the
// server counts each one sent, answered or aborted. The page takes an allowance of its own that stays under it: a few at once, as fast as they are asked,
// then one at a time. One allowance for all of them, whatever screen or dialog asks. After a 429 nothing is asked until its wait is over (P1, OWN-D68).
import type { Query } from '@tanstack/react-query';
import { afterRateLimit, isRateLimited } from './client.ts';
import { ApiError } from './errors.ts';

/** So many are sent without a wait after a quiet time, and one more each `HEAVY_GAP_MS`: at most 34 in any minute, which leaves room for search. */
export const HEAVY_BURST = 10;
export const HEAVY_GAP_MS = 2500;

export interface Allowance {
  /** How long until `calls` more may be sent (0: now). */
  wait(now: number, calls?: number): number;
  take(now: number): void;
  /** After a 429: what was saved up is gone, so the calls that waited for its end are not all sent at once. */
  spend(now: number): void;
}
export function createAllowance(burst = HEAVY_BURST, gap = HEAVY_GAP_MS): Allowance {
  let left = burst;
  let at = 0;
  const refill = (now: number): void => { left = Math.min(burst, left + Math.max(0, now - at) / gap); at = now; };
  return {
    wait(now, calls = 1) { refill(now); return left >= calls ? 0 : Math.ceil((calls - left) * gap); },
    take(now) { refill(now); left -= 1; },
    spend(now) { refill(now); left = Math.min(left, 1); },
  };
}
const page = createAllowance();

/** Whether `calls` heavy calls would be sent at once. */
export const heavyReady = (calls: number): boolean => !isRateLimited() && page.wait(performance.now(), calls) === 0;

/** How long after a failed re-read the same figures are asked for again. */
export const CATCH_UP_MS = 5000;
/**
 * Whether figures on screen are old because their re-read failed (no connection, a server error, a 429 that outlasted its tries). A refusal that would be the
 * same again (a project that is gone) is not one: the page says it in its own way.
 */
export const failedBehind = ({ data, error }: { data?: unknown; error: unknown }): boolean =>
  data !== undefined && error !== null && (!(error instanceof ApiError) || error.status === 0 || error.status === 429 || error.status >= 500);
/** The `refetchInterval` of a heavy read: old figures catch up by themselves, whatever happened to their re-read. */
export const catchUp = (query: Pick<Query, 'state'>): number | false => (failedBehind(query.state) ? CATCH_UP_MS : false);

/** Resolves when `start` calls back, or at once when the signal aborts; `start` returns what cancels it. */
const until = (start: (done: () => void) => () => void, signal: AbortSignal): Promise<void> => new Promise((resolve) => {
  const done = (): void => { signal.removeEventListener('abort', stop); resolve(); };
  const cancel = start(done);
  const stop = (): void => { cancel(); resolve(); };
  signal.addEventListener('abort', stop, { once: true });
});

export interface TurnOptions {
  /** Ends the wait: the call is not wanted any more, and it takes nothing of the allowance. */
  signal: AbortSignal;
  /** A wait of the caller's own, in ms from `now`; asked again before the call is sent. */
  delay?: (now: number) => number;
  /** Told each time the call waits for the end of a 429. */
  onLimited?: () => void;
}
/** Waits until a heavy call may be sent and counts it: send it right after. Throws when the signal aborts. */
export async function heavyTurn({ signal, delay = () => 0, onLimited }: TurnOptions): Promise<void> {
  for (;;) {
    signal.throwIfAborted();
    if (isRateLimited()) {
      onLimited?.();
      await until(afterRateLimit, signal);
      page.spend(performance.now());
      continue;
    }
    const now = performance.now();
    const wait = Math.max(delay(now), page.wait(now));
    if (wait <= 0) { page.take(now); return; }
    await until((done) => { const timer = setTimeout(done, wait); return () => clearTimeout(timer); }, signal);
  }
}

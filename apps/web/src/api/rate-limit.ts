// P1 (OWN-D68, UI-909): what the web app does after a 429 "Too many requests". The server counts a request before it reads it, so a refused one never
// ran and sending it again is safe. A write waits `Retry-After` and is sent again by itself, a few times, then the form says so and keeps its input
// (`retryRateLimited`). A read does the same through the query client (`retryRead`), so a read overtaken by a newer one stops trying. Pure, timers injected.
import { ApiError } from './errors.ts';

/** How many times one request is sent again. */
export const MAX_RETRIES = 5;
/** The longest single wait: the server's window is 60 s, so its `Retry-After` is never longer. A longer one is not waited for. */
export const MAX_WAIT_SECONDS = 60;
/** The longest a write waits altogether. */
export const MAX_TOTAL_WAIT_SECONDS = 120;
const DEFAULT_WAIT_SECONDS = 5;

/** The wait a refusal asks for in whole seconds; null when the error is not one that is tried again (a used-up write budget is not). */
export function retryWait(error: unknown): number | null {
  if (!(error instanceof ApiError) || error.status !== 429 || error.code === 'write_budget_exceeded') return null;
  const seconds = Math.max(1, Math.ceil(error.retryAfterSeconds ?? DEFAULT_WAIT_SECONDS));
  return seconds <= MAX_WAIT_SECONDS ? seconds : null;
}

/** The query client's `retry` and `retryDelay`: only a 429 is tried again, one second after the writes that wait for the same moment. */
export const retryRead = (failures: number, error: unknown): boolean => failures < MAX_RETRIES && retryWait(error) !== null;
export const retryReadDelay = (_failures: number, error: unknown): number => ((retryWait(error) ?? DEFAULT_WAIT_SECONDS) + 1) * 1000;

/** The wait was ended by the planner (Cancel, or the input was changed): nothing was sent again. `refusal` is the 429 it was waiting on. */
export class RetryStopped extends Error {
  readonly refusal: unknown;
  constructor(refusal: unknown) {
    super('The wait was stopped');
    this.name = 'RetryStopped';
    this.refusal = refusal;
  }
}

/** Resolves after `ms`, or at once when the signal aborts. Counted in timers, not in clock differences. */
const pause = (ms: number, signal: AbortSignal | undefined): Promise<void> => new Promise((resolve) => {
  if (signal?.aborted) { resolve(); return; }
  const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', done); resolve(); };
  const timer = setTimeout(done, ms);
  signal?.addEventListener('abort', done);
});

export interface RetryOptions {
  /** Told the seconds left, once a second while a refused write waits, and null when it is sent again. */
  onWait: (seconds: number | null) => void;
  /** Ends the wait; a request already sent is not taken back. */
  signal?: AbortSignal;
}

/** Sends one write, and again after each 429's wait. Throws the last refusal when it gives up, any other error at once, `RetryStopped` when stopped. */
export async function retryRateLimited<T>(work: () => Promise<T>, { onWait, signal }: RetryOptions): Promise<T> {
  let waited = 0;
  for (let tries = 0; ; tries += 1) {
    try {
      return await work();
    } catch (error) {
      const wait = retryWait(error);
      if (wait === null || tries >= MAX_RETRIES || waited + wait > MAX_TOTAL_WAIT_SECONDS) throw error;
      waited += wait;
      for (let left = wait; left > 0; left -= 1) {
        if (signal?.aborted) throw new RetryStopped(error);
        onWait(left);
        await pause(1000, signal);
      }
      if (signal?.aborted) throw new RetryStopped(error);
      onWait(null);
    }
  }
}

/** What every screen says while something it asked waits for the end of a 429; a dialog adds what cannot be done until then. */
export const LIMITED_TEXT = 'Too many requests in the last minute. This is asked again by itself, within a minute.';

export const waitingText = (seconds: number): string => `Too many requests. Trying again in ${seconds} s.`;

/** Runs the pieces of work given to it one after the other, whatever each one ends with: two writes of one record never carry the same version. */
export function createTurns(): <T>(work: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve();
  return (work) => {
    const mine = last.then(work);
    last = mine.catch(() => undefined);
    return mine;
  };
}

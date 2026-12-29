// API-181: the `db` and `engine` parts of `Server-Timing`. A request's store is opened by the HTTP hooks (development and test
// only); the services add the time they spend in MongoDB reads and in `packages/engine`, so the header can list them when used.
import { AsyncLocalStorage } from 'node:async_hooks';

export interface Timings { db: number; engine: number; usedDb: boolean; usedEngine: boolean }
const storage = new AsyncLocalStorage<Timings>();

export const newTimings = (): Timings => ({ db: 0, engine: 0, usedDb: false, usedEngine: false });
/** Runs `next` (the rest of the request) with `timings` as the request's store. */
export const withTimings = (timings: Timings, next: () => void): void => void storage.run(timings, next);
export const currentTimings = (): Timings | undefined => storage.getStore();

/** Runs `work` and adds its wall time to the `db` or `engine` bucket of the current request (nothing when no request is timed). */
export async function timed<T>(kind: 'db' | 'engine', work: () => Promise<T> | T): Promise<T> {
  const store = storage.getStore();
  if (!store) return work();
  const start = performance.now();
  try {
    return await work();
  } finally {
    store[kind] += performance.now() - start;
    if (kind === 'db') store.usedDb = true; else store.usedEngine = true;
  }
}

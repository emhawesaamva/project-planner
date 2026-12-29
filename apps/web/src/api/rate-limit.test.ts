// P1 (OWN-D68): the 429 rules of the web app: a refused write is sent again after its wait, a bounded number of times; reads through the query client.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { ApiError } from './errors.ts';
import { rateLimited } from './events.ts';
import { createQueryClient } from './queries.ts';
import { MAX_RETRIES, RetryStopped, createTurns, retryRateLimited, retryRead, retryReadDelay, retryWait, waitingText } from './rate-limit.ts';
import { isStaleAfterWrite, refreshAfterWrite } from './writes.ts';

const limited = (seconds: number | null, code = 'rate_limited') => new ApiError(429, { code }, null, seconds);
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

/** Work that is refused `times` times, then answers. */
function refusing(times: number, seconds: number | null) {
  let calls = 0;
  return { calls: () => calls, work: async () => { calls += 1; if (calls <= times) throw limited(seconds); return `answer ${calls}`; } };
}

describe('a write that is answered 429 (P1)', () => {
  it('waits Retry-After, counts down and is sent again; the answer is the one of the accepted request', async () => {
    const server = refusing(2, 3);
    const seen: (number | null)[] = [];
    const done = retryRateLimited(server.work, { onWait: (seconds) => seen.push(seconds) });
    await vi.advanceTimersByTimeAsync(2_999);
    expect(server.calls()).toBe(1); // not before the wait is over
    await vi.advanceTimersByTimeAsync(3_001);
    expect(await done).toBe('answer 3');
    expect(seen).toEqual([3, 2, 1, null, 3, 2, 1, null]);
    expect(waitingText(3)).toBe('Too many requests. Trying again in 3 s.');
  });

  it('gives up after a small number of tries, and at once when the wait is longer than the page waits; the 429 is thrown for the form to show', async () => {
    const always = refusing(99, 1);
    const end = expect(retryRateLimited(always.work, { onWait: () => undefined })).rejects.toMatchObject({ status: 429 });
    await vi.advanceTimersByTimeAsync(60_000);
    await end;
    expect(always.calls()).toBe(1 + MAX_RETRIES);
    const long = refusing(99, 61);
    await expect(retryRateLimited(long.work, { onWait: () => undefined })).rejects.toMatchObject({ status: 429 });
    expect(long.calls()).toBe(1);
    const full = refusing(99, 60); // two waits of a full window are the most a planner is asked for
    const last = expect(retryRateLimited(full.work, { onWait: () => undefined })).rejects.toMatchObject({ status: 429 });
    await vi.advanceTimersByTimeAsync(300_000);
    await last;
    expect(full.calls()).toBe(3);
  });

  it('sends nothing again after any other failure: a lost connection or a 5xx may have run', async () => {
    for (const status of [0, 409, 422, 500, 503]) {
      let calls = 0;
      await expect(retryRateLimited(async () => { calls += 1; throw new ApiError(status, null, null, 1); }, { onWait: () => undefined })).rejects.toMatchObject({ status });
      expect(calls).toBe(1);
    }
    expect(retryWait(limited(1, 'write_budget_exceeded'))).toBeNull();
    expect(retryWait(limited(null))).toBe(5);
    expect(retryWait(limited(0))).toBe(1);
  });

  it('stopped during the wait, it sends nothing and hands back the refusal', async () => {
    const server = refusing(1, 30);
    const controller = new AbortController();
    const end = retryRateLimited(server.work, { onWait: () => undefined, signal: controller.signal }).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(5_000);
    controller.abort('edit');
    const error = await end;
    expect(error).toBeInstanceOf(RetryStopped);
    expect((error as RetryStopped).refusal).toMatchObject({ status: 429 });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(server.calls()).toBe(1);
  });
});

describe('writes of one group take turns (P1)', () => {
  it('the second starts when the first has ended, also when the first failed', async () => {
    const turns = createTurns();
    const log: string[] = [];
    const first = turns(async () => { log.push('a'); await new Promise((resolve) => setTimeout(resolve, 1_000)); log.push('a ends'); throw new Error('refused'); }).catch(() => undefined);
    const second = turns(async () => { log.push('b'); return 2; });
    await vi.advanceTimersByTimeAsync(1_000);
    await first;
    expect(await second).toBe(2);
    expect(log).toEqual(['a', 'a ends', 'b']);
  });
});

describe('reads after a 429 and after a write (P1)', () => {
  it('a query waits and asks again, keeps its data meanwhile, and one overtaken by a newer read stops asking', async () => {
    expect(retryRead(0, limited(3))).toBe(true);
    expect(retryRead(MAX_RETRIES, limited(3))).toBe(false);
    expect(retryRead(0, new ApiError(500, null, null, null))).toBe(false);
    expect(retryReadDelay(1, limited(3))).toBe(4_000);
    const client = createQueryClient();
    let calls = 0;
    let refuse = false;
    const observer = new QueryObserver(client, { queryKey: ['project-page', 'x'], queryFn: async () => { calls += 1; if (refuse) throw limited(3); return calls; } });
    const leave = observer.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(10);
    refuse = true;
    void refreshAfterWrite(client);
    await vi.advanceTimersByTimeAsync(1_000);
    void refreshAfterWrite(client);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(calls).toBe(3);
    expect(observer.getCurrentResult()).toMatchObject({ data: 1, isError: false });
    refuse = false;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(calls).toBe(4); // one retry, not one for each of the two re-reads
    expect(observer.getCurrentResult().data).toBe(4);
    leave();
    client.clear();
  });

  it('a write re-reads what it can alter: not the session, and not the reference reads on screen', () => {
    const query = (key: string, active: boolean) => ({ queryKey: [key], isActive: () => active });
    for (const key of ['project-page', 'project-plan', 'project-sizing', 'project-tracker', 'roadmap']) expect(isStaleAfterWrite(query(key, true)), key).toBe(true);
    for (const key of ['settings', 'today', 'filter-options', 'project-target', 'project-options']) {
      expect(isStaleAfterWrite(query(key, true)), key).toBe(false);
      expect(isStaleAfterWrite(query(key, false)), key).toBe(true); // off screen: read again on the next visit, at no cost now
    }
    expect(isStaleAfterWrite(query('session', true))).toBe(false);
    expect(isStaleAfterWrite(query('session', false))).toBe(false);
  });

  it('a dialog stops waiting for the re-read when it is answered 429; a field in place waits for it', async () => {
    const client = new QueryClient();
    let answer: () => void = () => undefined;
    client.invalidateQueries = () => new Promise<void>((resolve) => { answer = resolve; });
    let dialog = false;
    let field = false;
    void refreshAfterWrite(client, { untilLimited: true }).then(() => { dialog = true; });
    await vi.advanceTimersByTimeAsync(10);
    expect(dialog).toBe(false);
    void refreshAfterWrite(client).then(() => { field = true; });
    rateLimited.emit({ retryAfterSeconds: 3 });
    await vi.advanceTimersByTimeAsync(10);
    expect([dialog, field]).toEqual([true, false]);
    answer();
    await vi.advanceTimersByTimeAsync(10);
    expect(field).toBe(true);
  });
});

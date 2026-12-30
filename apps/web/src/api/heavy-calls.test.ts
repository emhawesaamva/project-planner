// OWN-D161: the allowance of the heavy calls of the page against the 40 a minute of a browser session (SEC-210), and what a save waits for.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryObserver, environmentManager } from '@tanstack/react-query';
import { ApiError } from './errors.ts';
import { CATCH_UP_MS, HEAVY_BURST, catchUp, createAllowance, failedBehind, heavyReady, heavyTurn } from './heavy-calls.ts';
import { createQueryClient } from './queries.ts';
import { refreshAfterWrite } from './writes.ts';

/** When each call is sent if one is wanted every `every` ms: a wanted call replaces the one that still waits, as a new question does. */
function sentAt(every: number, span: number): number[] {
  const allowance = createAllowance();
  const sent: number[] = [];
  for (let asked = 0; asked < span; asked += every) {
    let now = asked + 300;
    while (now <= asked + every) {
      const wait = allowance.wait(now);
      if (wait === 0) { allowance.take(now); sent.push(now); break; }
      now += wait;
    }
  }
  return sent;
}
const mostInAMinute = (sent: readonly number[]): number => Math.max(0, ...sent.map((from) => sent.filter((at) => at >= from && at < from + 60_000).length));

describe('the allowance of heavy calls (OWN-D161)', () => {
  it('OWN-D161-AC-01 [unit] at no pace are more than 35 sent in any minute, and the first ones wait for nothing', () => {
    for (let every = 300; every <= 5_000; every += 13) expect(mostInAMinute(sentAt(every, 180_000)), `one every ${every} ms`).toBeLessThanOrEqual(35);
    expect(sentAt(1_000, 5_000)).toEqual([300, 1_300, 2_300, 3_300, 4_300]);
    expect(mostInAMinute(sentAt(1_000, 180_000))).toBeGreaterThan(25); // and it is not starved
  });
  it('OWN-D161-AC-01 [unit] calls wanted all at once are spaced once the allowance is used, a quiet time fills it again, and after a 429 one is left', () => {
    const allowance = createAllowance(2, 1000);
    expect([allowance.wait(0), allowance.wait(0, 2), allowance.wait(0, 3)]).toEqual([0, 0, 1000]);
    allowance.take(0);
    allowance.take(0);
    expect(allowance.wait(0)).toBe(1000);
    expect(allowance.wait(600)).toBe(400);
    expect(allowance.wait(1000)).toBe(0);
    expect(allowance.wait(60_000, 3)).toBe(1000); // never more than the two
    allowance.spend(60_000);
    expect([allowance.wait(60_000), allowance.wait(60_000, 2)]).toEqual([0, 1000]);
  });
});

describe('the re-read of the figures after quick saves (OWN-D161)', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'Date'] }); environmentManager.setIsServer(() => false); }); // as in a browser: an interval runs
  afterEach(() => { vi.useRealTimers(); environmentManager.setIsServer(() => true); });

  it('OWN-D161-AC-02 [unit] twenty saves one a second: each re-reads the page, the figures are read a few times only, no save waits for them, and the last read comes after the last save', async () => {
    await vi.advanceTimersByTimeAsync(60_000);
    const client = createQueryClient();
    let saves = 0;
    let pages = 0;
    const figures: number[] = [];
    const page = new QueryObserver(client, { queryKey: ['project-page', 'x'], queryFn: () => { pages += 1; return pages; } });
    const sizing = new QueryObserver(client, { queryKey: ['project-sizing', 'x'], queryFn: async ({ signal }) => { await heavyTurn({ signal }); figures.push(saves); return saves; } });
    const leave = [page.subscribe(() => undefined), sizing.subscribe(() => undefined)];
    await vi.advanceTimersByTimeAsync(1_000);
    for (let at = 0; at < 20; at += 1) {
      saves += 1;
      let over = false;
      void refreshAfterWrite(client).then(() => { over = true; });
      await vi.advanceTimersByTimeAsync(50);
      expect(over, `save ${saves}`).toBe(true);
      await vi.advanceTimersByTimeAsync(950);
    }
    expect(pages).toBe(21);
    expect(figures.length).toBeLessThanOrEqual(1 + HEAVY_BURST + 8);
    expect(heavyReady(HEAVY_BURST)).toBe(false);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(figures.at(-1)).toBe(20);
    expect(sizing.getCurrentResult()).toMatchObject({ data: 20, isFetching: false });
    for (const stop of leave) stop();
    client.clear();
  });

  it('owner 2026-12-30 [unit] the first read of the figures, slower than the saves that go on every second, comes in and is shown; the figures after the last save follow, and no save waits for them', async () => {
    heavyReady(1); // the clock of this test starts again at 0
    await vi.advanceTimersByTimeAsync(60_000);
    const client = createQueryClient();
    let saves = 0;
    let sent = 0;
    const sizing = new QueryObserver(client, { queryKey: ['project-sizing', 'z'], queryFn: async ({ signal }) => {
      await heavyTurn({ signal });
      sent += 1;
      const seen = saves;
      await new Promise((resolve) => { setTimeout(resolve, 1_500); });
      return seen;
    } });
    const leave = sizing.subscribe(() => undefined);
    let firstShown: number | null = null;
    for (let at = 0; at < 10; at += 1) {
      await vi.advanceTimersByTimeAsync(1_000);
      saves += 1;
      let over = false;
      void refreshAfterWrite(client).then(() => { over = true; });
      await vi.advanceTimersByTimeAsync(50);
      if (sizing.getCurrentResult().data === undefined) expect(over, `save ${saves}`).toBe(true);
      else firstShown ??= saves;
    }
    expect(firstShown, 'the figures are on screen by the second save').toBeLessThanOrEqual(2);
    expect(sizing.getCurrentResult().isFetching).toBe(true); // marked as old while newer ones are read (`Behind`)
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sizing.getCurrentResult()).toMatchObject({ data: 10, isFetching: false });
    expect(sent).toBeLessThanOrEqual(12);
    leave();
    client.clear();
  });

  it('OWN-D161-AC-02 [unit] figures whose re-read failed are asked for again by themselves until they are in; a refusal that would be the same again is not', async () => {
    heavyReady(1); // the clock of this test starts again at 0
    await vi.advanceTimersByTimeAsync(60_000);
    const client = createQueryClient();
    let reads = 0;
    const observer = new QueryObserver(client, { queryKey: ['project-sizing', 'y'], refetchInterval: catchUp, queryFn: async ({ signal }) => { await heavyTurn({ signal }); reads += 1; if (reads === 2 || reads === 3) throw new ApiError(500, null, null, null); return reads; } });
    const leave = observer.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(100);
    await refreshAfterWrite(client);
    expect(observer.getCurrentResult()).toMatchObject({ data: 1, isError: true });
    expect(failedBehind(observer.getCurrentResult())).toBe(true);
    await vi.advanceTimersByTimeAsync(2 * CATCH_UP_MS + 100);
    expect(observer.getCurrentResult()).toMatchObject({ data: 4, isError: false });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(reads).toBe(4); // and no more once they are in
    for (const status of [0, 429, 500, 503]) expect(failedBehind({ data: 1, error: new ApiError(status, null, null, null) }), String(status)).toBe(true);
    for (const status of [403, 404, 422]) expect(failedBehind({ data: 1, error: new ApiError(status, null, null, null) }), String(status)).toBe(false);
    leave();
    client.clear();
  });

  it('OWN-D161-AC-01 [unit] a call that is not wanted any more while it waits is not sent and takes nothing', async () => {
    heavyReady(1); // the clock of this test starts again at 0
    await vi.advanceTimersByTimeAsync(60_000);
    const never = new AbortController().signal;
    for (let at = 0; at < HEAVY_BURST; at += 1) await heavyTurn({ signal: never });
    const dropped = new AbortController();
    let sent = false;
    const turn = heavyTurn({ signal: dropped.signal }).then(() => { sent = true; }, () => 'dropped');
    dropped.abort();
    await expect(turn).resolves.toBe('dropped');
    expect(sent).toBe(false);
    await vi.advanceTimersByTimeAsync(2_500);
    expect(heavyReady(1)).toBe(true);
  });
});

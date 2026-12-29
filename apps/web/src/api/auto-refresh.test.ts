// OWN-D17: the decision logic of the small auto-refresh, driven by a fake timer and a fake change feed.
import { describe, expect, it } from 'vitest';
import { Refresher, POLL_INTERVAL_MS, MAX_BACKOFF_MS, FOCUS_GAP_MS, TODAY_SLOT_MS, todaySlot } from './auto-refresh.ts';
import type { FeedAnswer } from './auto-refresh.ts';
import { ApiError } from './errors.ts';

function harness(script: (call: number, cursor: string | null) => FeedAnswer | ApiError) {
  const state = { visible: true, now: 0, timers: [] as { id: number; at: number; run: () => void }[], nextId: 1, reads: [] as (string | null)[], invalidations: 0, gate: null as Promise<void> | null };
  const refresher = new Refresher({
    readFeed: async (cursor) => {
      state.reads.push(cursor);
      if (state.gate) await state.gate;
      const answer = script(state.reads.length, cursor);
      if (answer instanceof ApiError) throw answer;
      return answer;
    },
    invalidate: () => { state.invalidations += 1; },
    visible: () => state.visible,
    now: () => state.now,
    setTimer: (run, ms) => { const id = state.nextId++; state.timers.push({ id, at: state.now + ms, run }); return id; },
    clearTimer: (handle) => { state.timers = state.timers.filter((timer) => timer.id !== handle); },
  });
  /** Moves the clock to the next timer, runs it, and lets the check finish. */
  const tick = async () => {
    const next = [...state.timers].sort((a, b) => a.at - b.at)[0];
    expect(next, 'a timer is waiting').toBeDefined();
    state.timers = state.timers.filter((timer) => timer.id !== next?.id);
    state.now = next?.at ?? state.now;
    next?.run();
    await settle();
  };
  const settle = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); };
  return { state, refresher, tick, settle, waiting: () => state.timers.map((timer) => timer.at - state.now) };
}

const same = (cursor: string): FeedAnswer => ({ cursor, changed: false });
const problem = (status: number) => new ApiError(status, { title: 'x' }, null, null);

describe('auto-refresh (OWN-D17)', () => {
  it('OWN-D17 [unit] the first check only takes the starting position; a new change invalidates once, an unchanged feed nothing', async () => {
    const h = harness((call) => (call === 3 ? { cursor: 'c3', changed: true } : same(`c${call}`)));
    h.refresher.start();
    await h.settle();
    expect(h.state.reads).toEqual([null]);
    expect(h.state.invalidations).toBe(0);
    expect(h.waiting()).toEqual([POLL_INTERVAL_MS]);
    await h.tick(); // nothing new
    expect(h.state.invalidations).toBe(0);
    await h.tick(); // a change
    expect(h.state.invalidations).toBe(1);
    await h.tick(); // the cursor moved past it: nothing new again
    expect(h.state.reads).toEqual([null, 'c1', 'c2', 'c3']);
    expect(h.state.invalidations).toBe(1);
  });

  it('OWN-D17 [unit] a hidden tab sends no request and keeps no timer; becoming visible checks at once and an earlier change is picked up', async () => {
    const h = harness((call) => (call === 2 ? { cursor: 'c2', changed: true } : same(`c${call}`)));
    h.refresher.start();
    await h.settle();
    h.state.visible = false;
    h.refresher.onVisibility();
    expect(h.waiting()).toEqual([]);
    h.refresher.onFocus();
    await h.settle();
    expect(h.state.reads).toHaveLength(1);
    h.state.visible = true;
    h.refresher.onVisibility();
    await h.settle();
    expect(h.state.reads).toHaveLength(2);
    expect(h.state.invalidations).toBe(1);
    expect(h.waiting()).toEqual([POLL_INTERVAL_MS]);
  });

  it('OWN-D17 [unit] a tab that becomes hidden while a check is out sends no more requests and holds the invalidation until it is visible again', async () => {
    const h = harness((call) => (call === 2 ? { cursor: 'c2', changed: true } : same(`c${call}`)));
    h.refresher.start();
    await h.settle();
    let release: () => void = () => undefined;
    h.state.gate = new Promise<void>((resolve) => { release = resolve; });
    await h.tick(); // the check is waiting on the gate
    h.state.visible = false;
    h.refresher.onVisibility();
    release();
    h.state.gate = null;
    await h.settle();
    expect(h.state.invalidations).toBe(0);
    expect(h.waiting()).toEqual([]);
    h.state.visible = true;
    h.refresher.onVisibility();
    await h.settle();
    expect(h.state.invalidations).toBe(1);
  });

  it('OWN-D17 [unit] checks never overlap: a focus or visibility event while one is out starts no second request', async () => {
    const h = harness(() => same('c'));
    h.refresher.start();
    await h.settle();
    let release: () => void = () => undefined;
    h.state.gate = new Promise<void>((resolve) => { release = resolve; });
    await h.tick();
    h.state.now += FOCUS_GAP_MS * 2;
    h.refresher.onFocus();
    h.refresher.onVisibility();
    expect(h.state.reads).toHaveLength(2);
    release();
    await h.settle();
    expect(h.state.reads).toHaveLength(2);
  });

  it('OWN-D17 [unit] a window focus right after a check does not check again; later it does', async () => {
    const h = harness(() => same('c'));
    h.refresher.start();
    await h.settle();
    h.state.now += FOCUS_GAP_MS - 1;
    h.refresher.onFocus();
    await h.settle();
    expect(h.state.reads).toHaveLength(1);
    h.state.now += 2;
    h.refresher.onFocus();
    await h.settle();
    expect(h.state.reads).toHaveLength(2);
  });

  it('OWN-D17 [unit] after an error the wait doubles up to five minutes and a success resets it; an error never invalidates', async () => {
    const h = harness((call) => (call >= 2 && call <= 8 ? problem(503) : same(`c${call}`)));
    h.refresher.start();
    await h.settle();
    const waits: number[] = [];
    for (let i = 0; i < 8; i += 1) { await h.tick(); waits.push(h.waiting()[0] ?? -1); }
    expect(waits.slice(0, 6)).toEqual([60_000, 120_000, 240_000, MAX_BACKOFF_MS, MAX_BACKOFF_MS, MAX_BACKOFF_MS]);
    expect(waits[7]).toBe(POLL_INTERVAL_MS); // the 8th check (call 9) succeeded
    expect(h.state.invalidations).toBe(0);
  });

  it('OWN-D17 [unit] a 401 stops the poll (no timer, no retry); signing in again resumes it from the same cursor', async () => {
    const h = harness((call) => (call === 2 ? problem(401) : same(`c${call}`)));
    h.refresher.start();
    await h.settle();
    await h.tick();
    expect(h.refresher.stopped).toBe('unauthorized');
    expect(h.waiting()).toEqual([]);
    h.refresher.onVisibility();
    h.refresher.onFocus();
    await h.settle();
    expect(h.state.reads).toHaveLength(2);
    h.refresher.resume();
    await h.settle();
    expect(h.state.reads).toEqual([null, 'c1', 'c1']);
    expect(h.waiting()).toEqual([POLL_INTERVAL_MS]);
  });

  it('OWN-D17 [unit] a 403 stops the poll for good; a 422 (cursor refused) starts again from the newest change and re-reads the page once', async () => {
    const forbidden = harness((call) => (call === 2 ? problem(403) : same('c')));
    forbidden.refresher.start();
    await forbidden.settle();
    await forbidden.tick();
    expect(forbidden.refresher.stopped).toBe('forbidden');
    forbidden.refresher.resume();
    expect(forbidden.waiting()).toEqual([]);

    const refused = harness((call) => (call === 2 ? problem(422) : same(`c${call}`)));
    refused.refresher.start();
    await refused.settle();
    await refused.tick();
    expect(refused.state.invalidations).toBe(1);
    await refused.tick();
    expect(refused.state.reads).toEqual([null, 'c1', null]);
    expect(refused.state.invalidations).toBe(1);
  });

  it('OWN-D17 [unit] a poll that starts hidden waits for the tab; stop clears the timer', async () => {
    const h = harness(() => same('c'));
    h.state.visible = false;
    h.refresher.start();
    await h.settle();
    expect(h.state.reads).toHaveLength(0);
    h.state.visible = true;
    h.refresher.onVisibility();
    await h.settle();
    expect(h.state.reads).toHaveLength(1);
    h.refresher.stop();
    expect(h.waiting()).toEqual([]);
  });
});

describe('UC-35 a tab left open across midnight', () => {
  const MINUTE = 60_000;
  /** A poll with a quiet feed, a server whose today is `server.today`, and screens that show `shown.today` until they are re-read. */
  function overnight(start: number) {
    const state = { now: start, visible: true, timers: [] as { id: number; at: number; run: () => void }[], nextId: 1, invalidations: 0, todayReads: 0, failToday: false };
    const server = { today: '2026-12-21' };
    const shown: { today: string | null } = { today: '2026-12-21' };
    const refresher = new Refresher({
      readFeed: async (cursor) => ({ cursor: cursor ?? 'c0', changed: false }),
      invalidate: () => { state.invalidations += 1; shown.today = server.today; }, // every screen re-reads, the header's date with them
      visible: () => state.visible,
      now: () => state.now,
      setTimer: (run, ms) => { const id = state.nextId++; state.timers.push({ id, at: state.now + ms, run }); return id; },
      clearTimer: (handle) => { state.timers = state.timers.filter((timer) => timer.id !== handle); },
      readToday: async () => { state.todayReads += 1; if (state.failToday) throw new ApiError(503, { title: 'x' }, null, null); return server.today; },
      shownToday: () => shown.today,
    });
    const settle = async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); };
    const tick = async () => {
      const next = [...state.timers].sort((a, b) => a.at - b.at)[0];
      expect(next, 'a timer is waiting').toBeDefined();
      state.timers = state.timers.filter((timer) => timer.id !== next?.id);
      state.now = next?.at ?? state.now;
      next?.run();
      await settle();
    };
    return { state, server, shown, refresher, settle, tick };
  }

  it('UC-35-AC-01 [unit] with no plan change, the first check after the server day changes re-reads every screen once; the date shown moves without a reload', async () => {
    const h = overnight(100 * TODAY_SLOT_MS + 14 * MINUTE); // one minute before a quarter-hour: 23:59 in the settings timezone
    h.refresher.start();
    await h.settle();
    await h.tick(); // 30 s later, still the same quarter-hour: the day is not asked for
    expect(h.state.todayReads).toBe(0);
    h.server.today = '2026-12-22'; // midnight passes on the server
    await h.tick(); // the next check is in a new quarter-hour: asked, differs, re-read
    expect(h.state.todayReads).toBe(1);
    expect(h.state.invalidations).toBe(1);
    expect(h.shown.today).toBe('2026-12-22');
    await h.tick();
    await h.tick();
    expect(h.state.todayReads, 'not asked again in the same quarter-hour').toBe(1);
    expect(h.state.invalidations).toBe(1);
  });

  it('UC-35-AC-01 [unit] the day is asked for once per quarter-hour and nothing is re-read while it is the one shown', async () => {
    const h = overnight(200 * TODAY_SLOT_MS);
    h.refresher.start();
    await h.settle();
    for (let i = 0; i < 61; i += 1) await h.tick(); // 30.5 minutes of 30 s checks: two quarter-hour boundaries
    expect(h.state.todayReads).toBe(2);
    expect(h.state.invalidations).toBe(0);
    expect(todaySlot(900_000 - 1)).toBe(0);
    expect(todaySlot(900_000)).toBe(1);
  });

  it('UC-35-AC-01 [unit] a tab hidden overnight asks on its return, and re-reads then; a failed read of the day is asked again at the next check', async () => {
    const h = overnight(300 * TODAY_SLOT_MS);
    h.refresher.start();
    await h.settle();
    h.state.visible = false;
    h.refresher.onVisibility();
    h.state.now += 9 * 60 * MINUTE; // nine hours later
    h.server.today = '2026-12-22';
    h.state.failToday = true;
    h.state.visible = true;
    h.refresher.onVisibility();
    await h.settle();
    expect(h.state.todayReads).toBe(1);
    expect(h.state.invalidations, 'the read of the day failed: nothing is re-read yet').toBe(0);
    h.state.failToday = false;
    await h.tick();
    expect(h.state.todayReads).toBe(2);
    expect(h.state.invalidations).toBe(1);
    expect(h.shown.today).toBe('2026-12-22');
  });

  it('UC-35-AC-01 [unit] a plan change found by the same check re-reads once, not twice; screens that show no date yet are left alone', async () => {
    const state = { now: 400 * TODAY_SLOT_MS + 14.8 * MINUTE, invalidations: 0, todayReads: 0, timers: [] as (() => void)[] };
    let call = 0;
    const refresher = new Refresher({
      readFeed: async () => { call += 1; return { cursor: `c${call}`, changed: call === 2 }; },
      invalidate: () => { state.invalidations += 1; },
      visible: () => true,
      now: () => state.now,
      setTimer: (run) => { state.timers.push(run); return run; },
      clearTimer: (handle) => { state.timers = state.timers.filter((timer) => timer !== handle); },
      readToday: async () => { state.todayReads += 1; return '2026-12-22'; },
      shownToday: () => (call < 3 ? '2026-12-21' : null),
    });
    const settle = async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); };
    refresher.start();
    await settle();
    state.now += 30_000; // a new quarter-hour, and the feed reports a change
    state.timers.shift()?.();
    await settle();
    expect(state.invalidations).toBe(1);
    expect(state.todayReads, 'the re-read brings the new day: it is not asked for separately').toBe(0);
    state.now += TODAY_SLOT_MS;
    state.timers.shift()?.();
    await settle();
    expect(state.todayReads, 'no date on screen: nothing to compare').toBe(0);
    expect(state.invalidations).toBe(1);
  });
});

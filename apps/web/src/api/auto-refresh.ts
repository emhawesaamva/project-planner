// OWN-D17 (2026-12-15): the small auto-refresh. The web app asks the change feed (`changes.feed`) about every 30 seconds while the
// tab is visible whether a change newer than the last one seen exists; only then does it invalidate the page's queries, so they
// re-fetch in the background (the old data stays on screen). No live push. The decision logic is here, free of React and of the
// browser, so a unit test can drive it with a fake timer and a fake feed; `useAutoRefresh` wires it to the window, the query
// client and the API.
// UC-35: a tab left open overnight sees no plan change, yet everything dated from today is a day old (the header date, the today line,
// "late by N days", End dates). So the same poll also asks the server for its today, compares it with the one on screen, and re-reads
// every screen when they differ. The server's day can only change on a quarter-hour of the clock (every timezone offset is a multiple of
// 15 minutes), so the question is asked once per quarter-hour the tab is seen in, not on every check.
import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Query, QueryClient } from '@tanstack/react-query';
import { api, unwrap } from './client';
import { TODAY_QUERY_KEY, readServerToday } from './queries.ts';
import { ApiError } from './errors';
import { sessionRestored } from './events';

/** Time between two checks of the change feed while the tab is visible (OWN-D17). */
export const POLL_INTERVAL_MS = 30_000;
/** After a failed check the wait doubles on each failure up to this (5 minutes); a success resets it. */
export const MAX_BACKOFF_MS = 300_000;
/** A window `focus` within this long of the last check does not check again (focus and visibility changes arrive together). */
export const FOCUS_GAP_MS = 5_000;
/** UC-35: the server's today is asked for once in each of these stretches of the clock (a calendar day starts on a quarter-hour in every timezone). */
export const TODAY_SLOT_MS = 900_000;

/** The quarter-hour of the clock a moment falls in. */
export const todaySlot = (now: number): number => Math.floor(now / TODAY_SLOT_MS);

/** What one read of the feed found: the cursor to ask from next time, and whether anything newer than the asked-from cursor exists. */
export interface FeedAnswer { cursor: string; changed: boolean }

export interface RefresherDeps {
  /** One cheap read of the feed after `cursor` (`null` = start from the newest change). Throws an `ApiError` on failure. */
  readFeed(cursor: string | null): Promise<FeedAnswer>;
  /** Marks the page's queries stale so the active ones re-fetch. Called once per detected change. */
  invalidate(): void;
  visible(): boolean;
  now(): number;
  setTimer(run: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  intervalMs?: number;
  /** UC-35: the server's today (`YYYY-MM-DD`, in the settings timezone). Without it the day is never compared. */
  readToday?(): Promise<string>;
  /** UC-35: the today the screens are showing (the header's), or null while none is. */
  shownToday?(): string | null;
}

export type StopReason = 'unauthorized' | 'forbidden';

/** The poll. Never two checks at once; the next one is scheduled when the previous has finished. */
export class Refresher {
  private cursor: string | null = null;
  private timer: unknown = null;
  private inFlight = false;
  private running = false;
  private pendingInvalidate = false;
  private lastCheckAt = Number.NEGATIVE_INFINITY;
  /** The quarter-hour in which today was last compared (or the poll started: a page that has just loaded shows the right day). */
  private todaySlotSeen: number | null = null;
  private delay: number;
  stopped: StopReason | null = null;

  private readonly deps: RefresherDeps;

  constructor(deps: RefresherDeps) {
    this.deps = deps;
    this.delay = deps.intervalMs ?? POLL_INTERVAL_MS;
  }

  private get base(): number { return this.deps.intervalMs ?? POLL_INTERVAL_MS; }

  /** Starts polling: one immediate check (it only takes the starting position), then one every interval while visible. */
  start(): void {
    if (this.running) return;
    this.running = true;
    this.stopped = null;
    this.delay = this.base;
    this.todaySlotSeen = todaySlot(this.deps.now());
    if (this.deps.visible()) void this.check();
  }

  stop(): void {
    this.running = false;
    this.cancelTimer();
  }

  /** The document became hidden or visible: no timer while hidden; on return one check at once, and the invalidation a hidden check held back. */
  onVisibility(): void {
    if (!this.running) return;
    if (!this.deps.visible()) { this.cancelTimer(); return; }
    this.flush();
    if (this.stopped === null) void this.check();
  }

  /** The window got focus while visible (alt-tab between windows): a check, unless one just ran. */
  onFocus(): void {
    if (!this.running || this.stopped !== null || !this.deps.visible()) return;
    if (this.deps.now() - this.lastCheckAt < FOCUS_GAP_MS) return;
    void this.check();
  }

  /** Signed in again after a 401: polling resumes with the cursor kept, so a change made meanwhile is still found. */
  resume(): void {
    if (!this.running || this.stopped !== 'unauthorized') return;
    this.stopped = null;
    this.delay = this.base;
    if (this.deps.visible()) void this.check();
  }

  private cancelTimer(): void {
    if (this.timer !== null) this.deps.clearTimer(this.timer);
    this.timer = null;
  }

  private schedule(): void {
    this.cancelTimer();
    if (!this.running || this.stopped !== null || !this.deps.visible()) return;
    this.timer = this.deps.setTimer(() => { this.timer = null; void this.check(); }, this.delay);
  }

  private flush(): void {
    if (!this.pendingInvalidate) return;
    this.pendingInvalidate = false;
    this.deps.invalidate();
  }

  private async check(): Promise<void> {
    if (this.inFlight || !this.running || this.stopped !== null) return;
    this.cancelTimer();
    this.inFlight = true;
    this.lastCheckAt = this.deps.now();
    try {
      const answer = await this.deps.readFeed(this.cursor);
      const first = this.cursor === null;
      this.cursor = answer.cursor;
      this.delay = this.base;
      if (!first && answer.changed) {
        // one invalidation per detected change; a tab hidden meanwhile holds it until it is visible again
        this.pendingInvalidate = true;
        this.todaySlotSeen = todaySlot(this.deps.now()); // the re-read brings the new today with it
        if (this.deps.visible()) this.flush();
      } else if (await this.dayChanged()) {
        // UC-35: no plan change, but the server's day is not the one on screen: every screen is read again
        this.pendingInvalidate = true;
        if (this.deps.visible()) this.flush();
      }
    } catch (error) {
      const status = error instanceof ApiError ? error.status : 0;
      if (status === 401) this.stopped = 'unauthorized'; // the app's own handling (the sign-in dialog) takes over; `resume` follows it
      else if (status === 403) this.stopped = 'forbidden'; // this session may not read the feed (a presentation audience, a role): no retry loop
      else if (status === 422) { this.cursor = null; this.pendingInvalidate = true; } // the cursor is no longer valid: start again, and re-read once to be safe
      else this.delay = Math.min(this.delay * 2, MAX_BACKOFF_MS);
      if (this.deps.visible()) this.flush();
    } finally {
      this.inFlight = false;
      this.schedule();
    }
  }

  /**
   * UC-35: whether the server's today differs from the one shown. Asked once per quarter-hour of the clock; a failed read or a screen that
   * shows no date yet leaves the question open for the next check (the feed read decides the back-off, not this one).
   */
  private async dayChanged(): Promise<boolean> {
    const { readToday, shownToday } = this.deps;
    if (!readToday || !shownToday) return false;
    const slot = todaySlot(this.deps.now());
    if (slot === this.todaySlotSeen) return false;
    const shown = shownToday();
    if (shown === null) return false;
    let today: string;
    try {
      today = await readToday();
    } catch {
      return false;
    }
    this.todaySlotSeen = slot;
    return today !== shown;
  }
}

/**
 * Marks the reads that match stale and asks for the ones on screen again: after it, no answer to a question that was sent before is shown or kept as fresh.
 * OWN-D173: `invalidateQueries` alone lets two such reads go on: the first one of a query that has no data yet (the list of a filter just typed), and one of a
 * screen that was left. Either could have been read before the save, and its old answer took the mark away again. They are dropped first.
 */
export function readAgain(queryClient: QueryClient, matches: (query: Query) => boolean): Promise<void> {
  void queryClient.cancelQueries({ predicate: (query) => query.state.fetchStatus !== 'idle' && (query.state.data === undefined || !query.isActive()) && matches(query) && !isFirstFigures(query) });
  for (const query of queryClient.getQueryCache().findAll({ predicate: (one) => matches(one) && isFirstFigures(one) })) readOnceIn(queryClient, query);
  return queryClient.invalidateQueries({ predicate: (query) => matches(query) && !isFirstFigures(query) });
}

/**
 * Owner 2026-12-30: the first read of a project's figures (`plan.sizing`) while it is under way. It takes its turn among the heavy calls and may be slower than the
 * time between two saves; dropped at each save it never came in, and the page showed no figures until the saves stopped.
 */
const isFirstFigures = (query: Query): boolean => query.queryKey[0] === 'project-sizing' && query.state.data === undefined && query.state.fetchStatus !== 'idle' && query.isActive();
const awaited = new WeakSet<Query>();
/** Lets that read come in and then asks once more, however many saves were made meanwhile: what it showed is marked as old until the new figures are in (`Behind`). */
function readOnceIn(queryClient: QueryClient, query: Query): void {
  if (awaited.has(query)) return;
  awaited.add(query);
  const stop = queryClient.getQueryCache().subscribe((event) => {
    if (event.query !== query || (event.type !== 'removed' && query.state.fetchStatus !== 'idle')) return;
    stop();
    awaited.delete(query);
    if (event.type !== 'removed') queueMicrotask(() => { void queryClient.invalidateQueries({ predicate: (one) => one === query }); });
  });
}

/** Marks every query stale except the session (it has its own lifetime); the active ones re-fetch, the others on their next use. */
export function invalidatePageQueries(queryClient: QueryClient): void {
  void readAgain(queryClient, isPageQuery);
}

/** Every cached read but the session (OWN-D17, OWN-D26): the predicate of `invalidatePageQueries` and of `refreshAfterWrite`. */
export const isPageQuery = (query: { queryKey: readonly unknown[] }): boolean => query.queryKey[0] !== 'session';

/**
 * `changes.feed` from a cursor: `after=latest` for the first call returns no items and the newest position; later calls return
 * at most one item and the cursor past it. `includeOwn=true` so a change made in another tab of the same user counts too (the
 * own writes of this tab cost one extra re-fetch of the page). `X-PP-Background: 1` marks it a poll (API-185).
 */
export async function readChangeFeed(cursor: string | null): Promise<FeedAnswer> {
  const body = await unwrap(api.GET('/changes/feed', {
    params: { query: { after: cursor ?? 'latest', limit: '1', detail: 'none', includeOwn: 'true' } },
    headers: { 'X-PP-Background': '1' },
  }));
  const items = (body as { data?: unknown }).data;
  const page = (body as { page?: { nextCursor?: string; hasMore?: boolean } }).page;
  if (typeof page?.nextCursor !== 'string') throw new ApiError(500, { title: 'Missing cursor', detail: 'The server sent no feed cursor.' }, null, null);
  return { cursor: page.nextCursor, changed: (Array.isArray(items) && items.length > 0) || page.hasMore === true };
}

/** Mounted once in the signed-in shell. */
export function useAutoRefresh(): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    const refresher = new Refresher({
      readFeed: readChangeFeed,
      invalidate: () => invalidatePageQueries(queryClient),
      readToday: () => readServerToday(true),
      shownToday: () => { const shown = queryClient.getQueryData<string>(TODAY_QUERY_KEY); return typeof shown === 'string' ? shown : null; },
      visible: () => document.visibilityState !== 'hidden',
      now: () => Date.now(),
      setTimer: (run, ms) => setTimeout(run, ms),
      clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    });
    const onVisibility = () => refresher.onVisibility();
    const onFocus = () => refresher.onFocus();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);
    const unsubscribe = sessionRestored.subscribe(() => refresher.resume());
    refresher.start();
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
      unsubscribe();
      refresher.stop();
    };
  }, [queryClient]);
}

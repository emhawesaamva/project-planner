// OWN-D26 (2026-12-16): what every write of the web app does once the server has accepted it. The first write screen is the Waits form
// of the project page; later forms use the same step so a change is never shown stale on another screen.
import type { Query, QueryClient } from '@tanstack/react-query';
import { isPageQuery, readAgain } from './auto-refresh.ts';
import { rateLimited } from './events.ts';
import { heavyReady } from './heavy-calls.ts';

/**
 * P1 (OWN-D68): the reads no write of the project page can alter: settings, the server's today, the goals, people and groups
 * on offer, the other projects a dependency names. Re-reading them after every save was more than half of what a save cost.
 */
const REFERENCE_READS = new Set<unknown>(['settings', 'today', 'filter-options', 'project-target', 'project-options']);

/** What a write marks stale: every read but the session, and but the reference reads that are on screen (the change feed re-reads those within its next check, OWN-D17). */
export const isStaleAfterWrite = (query: Pick<Query, 'queryKey' | 'isActive'>): boolean => isPageQuery(query) && !(REFERENCE_READS.has(query.queryKey[0]) && query.isActive());

/** OWN-D161: the reads the server counts as heavy (SEC-210). Each waits for its turn before it is sent (`heavyTurn`). */
const HEAVY_READS = new Set<unknown>(['project-sizing', 'project-finish-by', 'whatif-preview']);

/**
 * Marks the cached reads a write can alter stale and waits for the ones on screen to re-fetch, so the page that sent the write
 * shows the new End date, summary and tables when its dialog closes; screens not mounted (Roadmap, Load, Quarters ...) re-read on
 * their next visit. P1: with `untilLimited` it stops waiting (the reads go on by themselves) as soon as one of them is answered 429,
 * so a dialog whose write was accepted does not hold the planner for the length of the limit; it resolves true then: the page is still behind.
 * OWN-D161: heavy reads that would have to wait for their turn are not waited for: the next save goes on, and its re-read takes the place of the one that
 * still waits, so many quick saves cost a few. Until the figures are in, the page marks the ones it shows (`Behind`).
 * Nor is one waited for once a read is answered 429. A save is never held back by the pace of the figures.
 * `everything` (R3-UNDO): the reference reads on screen too. A save knows which of them it changed (`useThenReread`); an undo may put back any record.
 */
export async function refreshAfterWrite(queryClient: QueryClient, { untilLimited = false, everything = false }: { untilLimited?: boolean; everything?: boolean } = {}): Promise<boolean> {
  let leave = (): void => undefined;
  const limited = new Promise<boolean>((resolve) => { leave = rateLimited.subscribe(() => resolve(true)); });
  try {
    const stale = everything ? isPageQuery : isStaleAfterWrite;
    const isHeavy = (query: Query): boolean => HEAVY_READS.has(query.queryKey[0]) && stale(query);
    const late = !heavyReady(queryClient.getQueryCache().findAll({ type: 'active', predicate: isHeavy }).length);
    const figures = readAgain(queryClient, isHeavy);
    const others = readAgain(queryClient, (query) => stale(query) && !isHeavy(query));
    const read = Promise.all([others, late ? undefined : Promise.race([figures, limited])]).then(() => false);
    return await (untilLimited ? Promise.race([read, limited]) : read);
  } finally {
    leave();
  }
}

/**
 * R3-UNDO (OWN-D138): what every write of the web app resolves with. `changeSetId` is what its Undo names; the server sends null when the write changed
 * nothing. It is required on purpose: a writer that drops it does not compile, so no save is left without an Undo.
 */
export interface Written { readonly warnings: readonly unknown[]; readonly changeSetId: string | null }
/** R3-NAV (OWN-D147): where the record a save added can be opened; the toast offers it as the link Open. `go` moves there inside the app. */
export interface OpenLink { readonly href: string; readonly go: () => void }
/** The same with the words of its toast, when they need the server's answer or are not the host's own, and with the link to what was added (quick add). */
export interface Saved extends Written { readonly said?: string; readonly toastId?: string; readonly open?: OpenLink }

// Query hooks for the reads the shell and the shared components make (UI-922 Read: auth.*, settings.get,
// goals.list, groups.list, people.list, and the plan read model behind the header date). Screen lanes add their own.
import { useQuery, QueryClient } from '@tanstack/react-query';
import { api, setCsrfToken, unwrap, unwrapRead } from './client';
import { ApiError } from './errors';
import { retryRead, retryReadDelay } from './rate-limit.ts';

/** A 5xx or a network failure shows the error state with Retry (UI-172); a 429 is waited out and asked again (UI-909, P1, `retryRead`). */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        // OWN-D17: no per-query refetch on focus. `useAutoRefresh` (auto-refresh.ts) checks the change feed on returning to the tab and about
        // every 30 s while visible, and invalidates the page's queries only when something changed.
        refetchOnWindowFocus: false,
        // eslint-disable-next-line pp/no-banned-test-constructs -- the query client's own option, not a test retry: a 429 is waited out (UI-909)
        retry: retryRead, // P1 (OWN-D68): only a 429, after its wait; other failures show the error state
        retryDelay: retryReadDelay,
      },
    },
  });
}

export function useSession() {
  return useQuery({
    queryKey: ['session'],
    staleTime: Infinity,
    queryFn: async () => {
      const body = await unwrapRead(() => api.GET('/auth/session'));
      setCsrfToken(body.data.csrf ?? null);
      return body.data;
    },
  });
}

export function useSettings(enabled = true) {
  return useQuery({ queryKey: ['settings'], enabled, queryFn: async () => (await unwrapRead(() => api.GET('/settings'))).data });
}

export const TODAY_QUERY_KEY = ['today'] as const;

/**
 * The server's today: `meta.today` of a plan read model, in the settings timezone. `background` marks the request a poll (`X-PP-Background`,
 * API-185): the auto-refresh asks it to notice that the day has changed in a tab left open (UC-35).
 */
export async function readServerToday(background = false): Promise<string> {
  const body = await unwrapRead(() => api.GET('/plan/summary', { params: { query: {} }, ...(background ? { headers: { 'X-PP-Background': '1' } } : {}) }));
  const today = body.meta?.today;
  if (typeof today !== 'string' || today === '') throw new ApiError(500, { title: 'Missing date', detail: 'The server sent no date.' }, null, null);
  return today;
}

/** The header's Today (UI-101): the server's today, the one every screen's dates are counted from. */
export function useToday(enabled = true) {
  return useQuery({ queryKey: TODAY_QUERY_KEY, enabled, queryFn: () => readServerToday() });
}

interface Page<T> { data: readonly T[]; page: { hasMore: boolean; nextCursor: string | null } }
/** Every page of a list: an item that was left out would be left behind without a word. */
export async function all<T>(ask: (cursor: { cursor?: string }) => Promise<Page<T>>): Promise<T[]> {
  const rows: T[] = [];
  let cursor: string | null = null;
  do {
    const body: Page<T> = await ask(cursor === null ? {} : { cursor });
    rows.push(...body.data);
    cursor = body.page.hasMore ? body.page.nextCursor : null;
  } while (cursor !== null);
  return rows;
}

// OWN-D166: to the last page (a request that names no limit gets 50): a person, goal or group past it was not on offer, and a dialog took them for something else
export const readGoals = () => all((cursor) => unwrapRead(() => api.GET('/goals', { params: { query: { limit: 200, ...cursor } } })));
export const readPeople = () => all((cursor) => unwrapRead(() => api.GET('/people', { params: { query: { limit: 200, ...cursor } } })));
export const readGroups = () => all((cursor) => unwrapRead(() => api.GET('/groups', { params: { query: { limit: 200, ...cursor } } })));

export function useGoalOptions() {
  return useQuery({ queryKey: ['filter-options', 'goals'], queryFn: readGoals });
}
export function usePeopleOptions() {
  return useQuery({ queryKey: ['filter-options', 'people'], queryFn: readPeople });
}
export function useGroupOptions() {
  return useQuery({ queryKey: ['filter-options', 'groups'], queryFn: readGroups });
}

export async function signIn(password: string): Promise<void> {
  await unwrap(api.POST('/auth/login', { body: { password } }));
}

export async function signOut(): Promise<void> {
  await unwrap(api.POST('/auth/logout', { body: {} }));
}

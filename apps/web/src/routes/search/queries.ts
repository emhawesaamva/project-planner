// R3-NAV (OWN-D147): the reads of the search page, through the generated client only: `search.query` for the address's query (10 of each kind), and
// once more per kind that is shown whole.
import { useQueries, useQuery } from '@tanstack/react-query';
import { api, unwrapRead } from '../../api/client';
import { ALL_LIMIT } from './search.ts';
import type { Kind } from './search.ts';

export function useSearch(q: string | null) {
  return useQuery({
    queryKey: ['search', q],
    enabled: q !== null,
    queryFn: async () => (await unwrapRead(() => api.GET('/search', { params: { query: { q: q ?? '' } } }))).data,
  });
}

/** Every hit of the kinds shown whole (at most 100 of each): one read per kind, so opening a second one does not read the first again. */
export function useWholeKinds(q: string | null, kinds: readonly Kind[]) {
  return useQueries({
    queries: kinds.map((kind) => ({
      queryKey: ['search', q, kind],
      enabled: q !== null,
      queryFn: async () => (await unwrapRead(() => api.GET('/search', { params: { query: { q: q ?? '', kinds: kind, limit: String(ALL_LIMIT) } } }))).data,
    })),
  });
}

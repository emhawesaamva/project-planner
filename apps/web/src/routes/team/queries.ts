// OWN-D54: the Team screen reads `people.list` with `include=counts`, which adds `capacityNow` (the capacity in effect today), in pages until every
// person is there (OWN-D132: the page is where people are edited, so none may be missing).
import { useQuery } from '@tanstack/react-query';
import { api, unwrapRead } from '../../api/client';
import type { TeamPerson } from './team.ts';

const PAGES = 25;

export function useTeam() {
  return useQuery({
    queryKey: ['team', 'people'],
    queryFn: async (): Promise<TeamPerson[]> => {
      const people: TeamPerson[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < PAGES; page += 1) {
        const query = { include: 'counts' as const, limit: 200, ...(cursor ? { cursor } : {}) };
        const body = await unwrapRead(() => api.GET('/people', { params: { query } }));
        people.push(...body.data);
        if (!body.page?.hasMore || !body.page.nextCursor) break;
        cursor = body.page.nextCursor;
      }
      return people;
    },
  });
}

/** One person with the whole capacity history, read when the Capacity dialog opens. */
export function usePerson(id: string) {
  return useQuery({ queryKey: ['team', 'person', id], staleTime: 0, queryFn: async () => (await unwrapRead(() => api.GET('/people/{personId}', { params: { path: { personId: id } } }))).data });
}

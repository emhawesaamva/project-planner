// OWN-D169: and, for a writer, which projects are open to a hand-over. OWN-D141: the one read of the Person page, `plan.person`, for the months the Workload page opens with.
import { useQuery } from '@tanstack/react-query';
import { api, unwrapRead } from '../../api/client';
import { PLAN_LIFECYCLES } from '../project/project.ts';
import type { PersonData, PersonMonth } from './person.ts';
import { monthsOf } from './person.ts';

export interface PersonResult { data: PersonData; months: PersonMonth[] }

export function usePersonPlan(id: string, range: { from: string; to: string } | null) {
  return useQuery({
    queryKey: ['person', id, range],
    enabled: range !== null,
    queryFn: async (): Promise<PersonResult> => {
      const body = await unwrapRead(() => api.GET('/plan/people/{personId}', { params: { path: { personId: id }, query: range ?? {} } }));
      return { data: body.data, months: monthsOf(body.meta) };
    },
  });
}

/** The ids of the projects that are still planned (proposed, active or paused): a hand-over is offered on those only (OWN-D156). `plan.person` does not say it. */
export function usePlannedProjects(enabled: boolean) {
  return useQuery({
    queryKey: ['person', 'planned-projects'],
    enabled,
    queryFn: async (): Promise<ReadonlySet<string>> => {
      const ids = new Set<string>();
      let cursor: string | undefined;
      do {
        // the generated type names one lifecycle; the API takes a comma list (API-051)
        const body = await unwrapRead(() => api.GET('/projects', { params: { query: { lifecycle: PLAN_LIFECYCLES.join(',') as never, fields: 'id', limit: 200, ...(cursor ? { cursor } : {}) } } }));
        for (const row of body.data) ids.add(row.id);
        cursor = body.page.hasMore && body.page.nextCursor ? body.page.nextCursor : undefined;
      } while (cursor !== undefined);
      return ids;
    },
  });
}

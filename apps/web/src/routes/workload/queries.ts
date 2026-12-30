// P7: the reads of the Workload page, all through the generated client (GR-09). `plan.load` carries the chart and the heat
// table; `projects.list` (id, key, title only) names the projects of the "No one allocated" list, which the model returns as ids.
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api, unwrapRead } from '../../api/client';
import type { FilterState } from '../../components/index.ts';
import { planQuery } from '../../components/index.ts';
import type { LoadData } from './load.ts';

export interface LoadResult { data: LoadData; today: string | null; /** The answer has some of the people only (the person filter). */ somePeople: boolean }

/** `plan.load` for the shared filters and an optional month range; the previous answer stays while the next loads. OWN-D55: the screen sends no `kinds` (the API keeps it). */
export function useLoad(filters: FilterState, range: { from: string; to: string } | null) {
  const query: Record<string, string> = { ...planQuery(filters), detail: 'cells', ...(range ?? {}) };
  return useQuery({
    queryKey: ['load', query],
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<LoadResult> => {
      const body = await unwrapRead(() => api.GET('/plan/load', { params: { query } }));
      const today = body.meta?.today;
      return { data: body.data, today: typeof today === 'string' ? today : null, somePeople: query.person !== undefined };
    },
  });
}

export interface ProjectName { key: string; title: string }

/** Titles and keys of the projects `ids` names, read in pages of 200 until every id is found (the model drops hidden projects itself). */
export function useProjectNames(ids: readonly string[]) {
  const wanted = [...ids].sort().join(',');
  return useQuery({
    queryKey: ['load-project-names', wanted],
    enabled: ids.length > 0,
    staleTime: 60_000,
    queryFn: async (): Promise<ReadonlyMap<string, ProjectName>> => {
      const names = new Map<string, ProjectName>();
      let cursor: string | undefined;
      for (let page = 0; page < 25; page += 1) {
        const query = { fields: 'id,key,title', limit: 200, ...(cursor ? { cursor } : {}) };
        const body = await unwrapRead(() => api.GET('/projects', { params: { query } }));
        for (const project of body.data) names.set(project.id, { key: project.key, title: project.title });
        if (ids.every((id) => names.has(id)) || !body.page?.hasMore || !body.page.nextCursor) break;
        cursor = body.page.nextCursor;
      }
      return names;
    },
  });
}

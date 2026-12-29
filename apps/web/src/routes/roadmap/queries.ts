// P6a: the reads of the Roadmap, all through the generated client (GR-09). `plan.roadmap` carries the chart; `projects.get`
// supplies the title of a dependency target the filters hide (UI-113).
import { keepPreviousData, useQueries, useQuery } from '@tanstack/react-query';
import { api, unwrapRead } from '../../api/client';
import type { FilterState } from '../../components/index.ts';
import { planQuery } from '../../components/index.ts';
import type { MonthRange, Roadmap } from './gantt.ts';

export interface RoadmapResult { data: Roadmap; today: string }

/**
 * `plan.roadmap` for a month range and the shared filters. The previous answer stays on screen while a pan chunk loads, so
 * the chart never blanks (UI-231); `isPlaceholderData` says it is the old one.
 */
export function useRoadmap(range: MonthRange | null, filters: FilterState) {
  const query: Record<string, string> = { ...planQuery(filters), ...(range ? { from: range.from, to: range.to } : {}) };
  return useQuery({
    queryKey: ['roadmap', query],
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<RoadmapResult> => {
      const body = await unwrapRead(() => api.GET('/plan/roadmap', { params: { query } }));
      return { data: body.data, today: body.data.today };
    },
  });
}

/** At most 20 target titles per view (UI-113). `projects.get` has no `fields` parameter in the generated client, so the whole record is read and only `key` and `title` are used. */
export function useTargetTitles(ids: readonly string[]): ReadonlyMap<string, string> {
  const wanted = ids.slice(0, 20);
  const results = useQueries({
    queries: wanted.map((id) => ({
      queryKey: ['roadmap-target', id],
      staleTime: 60_000,
      queryFn: async () => {
        const body = await unwrapRead(() => api.GET('/projects/{projectRef}', { params: { path: { projectRef: id } } }));
        return { id, title: body.data.title };
      },
    })),
  });
  const titles = new Map<string, string>();
  for (const result of results) if (result.data) titles.set(result.data.id, result.data.title);
  return titles;
}

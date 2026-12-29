// P8: the one read of the Dependencies screen, through the generated client (GR-09).
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api, unwrapRead } from '../../api/client';

export interface TrackerFilters { goal: string[]; person: string[]; type: string[] }

/** The query `plan.dependencyTracker` accepts: `goal`, `person` and `type` (API 4.6); the other shared filters are not sent. */
export function trackerQuery(filters: TrackerFilters): Record<string, string> {
  const query: Record<string, string> = {};
  if (filters.goal.length) query.goal = filters.goal.join(',');
  if (filters.person.length) query.person = filters.person.join(',');
  if (filters.type.length) query.type = filters.type.join(',');
  return query;
}

/** `plan.dependencyTracker` for the filters; the previous answer stays while the next loads. */
export function useTracker(filters: TrackerFilters) {
  const query = trackerQuery(filters);
  return useQuery({
    queryKey: ['dependency-tracker', query],
    placeholderData: keepPreviousData,
    queryFn: async () => (await unwrapRead(() => api.GET('/plan/dependency-tracker', { params: { query } }))).data,
  });
}

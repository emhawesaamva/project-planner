// P6b: the one read of the Goals screen, through the generated client (GR-09). `plan.goals` takes person, group, lifecycle
// and q only (API 4.14), so the bar's goal filter is not offered here.
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api, unwrapRead } from '../../api/client';
import type { FilterState } from '../../components/index.ts';
import { planQuery } from '../../components/index.ts';

export function useGoals(filters: FilterState) {
  const query = planQuery(filters);
  delete query.goal;
  return useQuery({
    queryKey: ['goals-view', query],
    placeholderData: keepPreviousData,
    queryFn: async () => (await unwrapRead(() => api.GET('/plan/goals', { params: { query } }))).data,
  });
}

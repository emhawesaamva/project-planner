// P6b: the one read of the Quarters screen, through the generated client (GR-09).
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api, unwrapRead } from '../../api/client';
import type { FilterState } from '../../components/index.ts';
import { planQuery } from '../../components/index.ts';
import type { QuarterRange } from './cards.ts';

/** `plan.quarters` for the shared filters and an optional month range; the previous answer stays while the next loads. */
export function useQuarters(filters: FilterState, range: QuarterRange | null) {
  const query: Record<string, string> = { ...planQuery(filters), ...(range ?? {}) };
  return useQuery({
    queryKey: ['quarters', query],
    placeholderData: keepPreviousData,
    queryFn: async () => (await unwrapRead(() => api.GET('/plan/quarters', { params: { query } }))).data,
  });
}

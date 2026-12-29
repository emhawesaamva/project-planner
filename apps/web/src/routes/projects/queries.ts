// R1-PROJECTS: the reads of the Projects screen, through the generated client only (GR-09, UI-922 Read): `plan.projects`,
// `projects.list`, `projects.get` and `plan.project`. No write and no `changes.*` request exists on this screen (P03-AC-33).
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api, unwrapRead } from '../../api/client';
import { all } from '../../api/queries.ts';
import { lastPageCut } from './projects.ts';
import type { ListedProject } from './projects.ts';

/** The most pages of `projects.list` read for the Closed chip (50 rows each: `expand` caps the page at 50). */
export const MAX_PAGES = 10;

/** `truncated` (UC-45): the server had more rows after the last page read, so the list on screen is cut and says so. */
export interface ListedResult { rows: ListedProject[]; people: Map<string, string>; stakeholders: Set<string>; truncated: boolean }

/** `plan.projects` (API-180): the in-plan projects in plan order, with the schedule, who and the next milestone of each row. */
export function usePlanProjects(query: Record<string, string> | null) {
  return useQuery({
    queryKey: ['projects-plan', query],
    enabled: query !== null,
    placeholderData: keepPreviousData,
    queryFn: async () => (await unwrapRead(() => api.GET('/plan/projects', { params: { query: query ?? {} } }))).data,
  });
}

/** `projects.list` with `inPlan=false` (UI 4.3): every page up to the cap, with the names `expand=people` puts in `meta.people`. */
export function useListedProjects(query: Record<string, string> | null) {
  return useQuery({
    queryKey: ['projects-listed', query],
    enabled: query !== null,
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<ListedResult> => {
      const rows: ListedProject[] = [];
      const people = new Map<string, string>();
      const stakeholders = new Set<string>();
      let cursor: string | undefined;
      let truncated = false;
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const body = await unwrapRead(() => api.GET('/projects', { params: { query: { ...(query as never as Record<string, never>), ...(cursor ? { cursor } : {}) } } }));
        rows.push(...body.data);
        const names = (body.meta as { people?: Record<string, { name: string; kind?: string }> } | undefined)?.people ?? {};
        for (const [id, person] of Object.entries(names)) { people.set(id, person.name); if (person.kind === 'stakeholder') stakeholders.add(id); }
        truncated = lastPageCut(page, MAX_PAGES, body.page);
        if (!body.page.hasMore || !body.page.nextCursor) break;
        cursor = body.page.nextCursor;
      }
      return { rows, people, stakeholders, truncated };
    },
  });
}

/** How many projects have one of these lifecycles (a comma list): to the last page (OWN-D171). */
export async function readClosedTotal(lifecycles: string): Promise<number> {
  // the generated type names one lifecycle; the API takes a comma list (API-051)
  return (await all((cursor) => unwrapRead(() => api.GET('/projects', { params: { query: { inPlan: false, lifecycle: lifecycles as never, fields: 'id', limit: 200, ...cursor } } })))).length;
}

/** The unfiltered number of rows for "12 of 24 projects" (UI-112): one cheap `fields=id` read per source (every page of it), only while a filter is active. */
export function useUnfilteredTotal(enabled: boolean, listLifecycles: string | null) {
  return useQuery({
    queryKey: ['projects-total', listLifecycles],
    enabled,
    queryFn: async (): Promise<number> => {
      const plan = await unwrapRead(() => api.GET('/plan/projects', { params: { query: { fields: 'id' } } }));
      let total = plan.data.length;
      if (listLifecycles) total += await readClosedTotal(listLifecycles);
      return total;
    },
  });
}

/** An expanded card's body (UI-304): the brief facts from `projects.get` and the computed view from `plan.project`, loaded when the card first opens. */
export function useProjectPeek(key: string, enabled: boolean) {
  return useQuery({
    queryKey: ['projects-peek', key],
    enabled,
    staleTime: 60_000,
    queryFn: async () => {
      const [project, plan] = await Promise.all([
        unwrapRead(() => api.GET('/projects/{projectRef}', { params: { path: { projectRef: key } } })),
        unwrapRead(() => api.GET('/plan/projects/{projectRef}', { params: { path: { projectRef: key } } })),
      ]);
      const today = plan.meta?.today;
      return { project: project.data, plan: plan.data, today: typeof today === 'string' ? today : null }; // UC-36: the today the notes were written on
    },
  });
}

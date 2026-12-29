// R1-PAGE: the reads of the project page, through the generated client only (GR-09, UI-922 Read): `projects.get` (with every
// expansion the page can render, API-056), `plan.project`, `plan.sizing`, `plan.dependencyTracker` and, for a dependency that names
// another project, `projects.get` of that project. The page's writes are in `waitWrites.ts` (OWN-D26), `entryWrites.ts` (R2-PAGE) and `milestoneMoves.ts` (OWN-D62); the only `changes.*` requests are `changes.preview` (the preview line) and `changes.apply` (Move all).
import { useQueries, useQuery } from '@tanstack/react-query';
import { api, unwrapRead } from '../../api/client';
import { ApiError } from '../../api/errors';
import { catchUp, heavyTurn } from '../../api/heavy-calls.ts';
import type { Assignment, Dependency, ExternalRef, Milestone, PersonInfo, Task, Wait } from './project.ts';

const EXPAND = 'milestones,tasks,assignments,dependencies,attachments,waits,people,counts';

export interface ProjectBundle {
  project: Awaited<ReturnType<typeof readProject>>['data'];
  milestones: Milestone[];
  tasks: Task[];
  waits: Wait[];
  assignments: Assignment[];
  dependencies: Dependency[];
  people: Map<string, PersonInfo>;
}

async function readProject(key: string, archived: boolean) {
  return await unwrapRead(() => api.GET('/projects/{projectRef}', { params: { path: { projectRef: key }, query: { expand: EXPAND, ...(archived ? { archived: 'include' as const } : {}) } } }));
}

/**
 * `projects.get`; an unknown or hidden key is a 404 for both, shown as the restricted state (API-070). OWN-D148: an archived project is a 404 too;
 * `archived` reads it all the same, for the Delete dialog of Settings, Projects (under a key of its own: no page of the application shares it).
 */
export function useProject(key: string, { archived = false }: { archived?: boolean } = {}) {
  return useQuery({
    queryKey: archived ? ['project-archived', key] : ['project-page', key],
    queryFn: async (): Promise<ProjectBundle> => {
      const body = await readProject(key, archived);
      const expanded = body.data as unknown as { milestones?: Milestone[]; tasks?: Task[]; waits?: Wait[]; assignments?: Assignment[]; dependencies?: Dependency[] };
      const names = (body.meta as { people?: Record<string, PersonInfo> } | undefined)?.people ?? {};
      return {
        project: body.data,
        milestones: expanded.milestones ?? [],
        tasks: expanded.tasks ?? [],
        waits: expanded.waits ?? [],
        assignments: expanded.assignments ?? [],
        dependencies: expanded.dependencies ?? [],
        people: new Map(Object.entries(names)),
      };
    },
  });
}

/** `plan.project`: the computed view (status labels, governing deadline, schedule notes). */
export function useProjectPlan(key: string, enabled: boolean) {
  return useQuery({
    queryKey: ['project-plan', key],
    enabled,
    queryFn: async () => {
      const body = await unwrapRead(() => api.GET('/plan/projects/{projectRef}', { params: { path: { projectRef: key } } }));
      const today = body.meta?.today;
      // UC-36: the day the notes were written on travels with them, so "late by N days" counts from the same today as the note that says it is late
      return { ...body.data, today: typeof today === 'string' ? today : null };
    },
  });
}

/** `plan.sizing`: the Scope / People / End date breakdown (UI-367), the People figures (UI-390, UI-391) and the Tasks summary (UI-361). A heavy call: it takes its turn, and one overtaken by a newer re-read is not sent (OWN-D161). */
export function useProjectSizing(key: string, enabled: boolean) {
  return useQuery({
    queryKey: ['project-sizing', key],
    enabled,
    refetchInterval: catchUp,
    queryFn: async ({ signal }) => {
      await heavyTurn({ signal });
      return (await unwrapRead(() => api.GET('/plan/sizing/{projectRef}', { params: { path: { projectRef: key } }, signal }))).data;
    },
  });
}

/** `plan.dependencyTracker` for this project only (`projectId`): the derived needed-by, its source and the state of each row (UI-410). */
export function useProjectTracker(projectId: string | null) {
  return useQuery({
    queryKey: ['project-tracker', projectId],
    enabled: projectId !== null,
    queryFn: async () => (await unwrapRead(() => api.GET('/plan/dependency-tracker', { params: { query: { projectId: projectId ?? '' } } }))).data,
  });
}

export interface TargetProject { key: string; title: string; milestones: Pick<Milestone, 'id' | 'number' | 'name' | 'kind'>[] }

/**
 * The projects other projects' dependencies name (UI-410 Target). A project the reader may not see answers 403 or 404 and reads
 * "Restricted project" (the entry is null); any other failure is kept as an error so the cell can say so.
 */
export function useTargetProjects(ids: readonly string[]) {
  return useQueries({
    queries: ids.map((id) => ({
      queryKey: ['project-target', id],
      staleTime: 60_000,
      queryFn: async (): Promise<TargetProject | null> => {
        try {
          const body = await unwrapRead(() => api.GET('/projects/{projectRef}', { params: { path: { projectRef: id }, query: { expand: 'milestones' } } }));
          const expanded = body.data as unknown as { milestones?: TargetProject['milestones'] };
          return { key: body.data.key, title: body.data.title, milestones: expanded.milestones ?? [] };
        } catch (error) {
          if (error instanceof ApiError && (error.status === 403 || error.status === 404)) return null;
          throw error;
        }
      },
    })),
  });
}

/**
 * OWN-D148: whether the key that answered 404 is that of an archived project, asked only for a signed-in writer whose project page found nothing. The
 * answer is one word: nothing of the project is kept or shown.
 */
export function useIsArchived(key: string, enabled: boolean) {
  return useQuery({
    queryKey: ['project-archived-flag', key],
    enabled,
    queryFn: async (): Promise<boolean> => {
      try {
        return (await unwrapRead(() => api.GET('/projects/{projectRef}', { params: { path: { projectRef: key }, query: { archived: 'include' } } }))).data.archived === true;
      } catch (error) {
        if (error instanceof ApiError && (error.status === 403 || error.status === 404)) return false;
        throw error;
      }
    },
  });
}

export type { ExternalRef };

export interface ProjectOption { id: string; key: string; title: string }

/** R2-PAGE step 6: the projects a dependency can name as its target (the reader's visible projects), by title. Read only while a dialog needs it. */
export function useProjectOptions(enabled: boolean) {
  return useQuery({
    queryKey: ['project-options'],
    enabled,
    staleTime: 60_000,
    queryFn: async (): Promise<ProjectOption[]> => {
      const rows: ProjectOption[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < 10; page += 1) {
        const body = await unwrapRead(() => api.GET('/projects', { params: { query: { fields: 'id,key,title', limit: 200, ...(cursor ? { cursor } : {}) } } }));
        rows.push(...body.data.map((row) => ({ id: row.id, key: row.key, title: row.title })));
        if (!body.page.hasMore || !body.page.nextCursor) break;
        cursor = body.page.nextCursor;
      }
      return rows.sort((a, b) => a.title.localeCompare(b.title, 'en'));
    },
  });
}

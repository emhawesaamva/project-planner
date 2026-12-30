// OWN-D111: the reads of the Settings screen, under a key of their own: `refreshAfterWrite` leaves the shell's `settings` and the filter options
// alone while they are on screen, and a form here needs the version it just wrote.
import { useQuery } from '@tanstack/react-query';
import { api, unwrapRead } from '../../api/client';
import type { TrashRow } from './reference.ts';

const KEY = 'settings-page';
interface Page<T> { data: T[]; page: { hasMore: boolean; nextCursor: string | null } }

/** Every row of a list, 200 at a time. */
export async function everyRow<T>(read: (cursor: string | undefined) => Promise<Page<T>>): Promise<T[]> {
  const rows: T[] = [];
  let cursor: string | undefined;
  do {
    const body = await read(cursor);
    rows.push(...body.data);
    cursor = body.page.hasMore ? body.page.nextCursor ?? undefined : undefined;
  } while (cursor !== undefined);
  return rows;
}
const paged = (cursor: string | undefined) => ({ limit: 200, ...(cursor ? { cursor } : {}) });

export function useSettingsDoc() {
  return useQuery({ queryKey: [KEY, 'settings'], queryFn: async () => (await unwrapRead(() => api.GET('/settings'))).data });
}
/** OWN-D133: the owner's browser session only; the server refuses everybody else. Asked again when the window is looked at, because its age grows. */
export function useBackupStatus(enabled: boolean) {
  return useQuery({ queryKey: [KEY, 'backup-status'], enabled, refetchOnWindowFocus: 'always', queryFn: async () => (await unwrapRead(() => api.GET('/system/backup-status'))).data });
}
/** OWN-D158 (OPS-410): the owner's browser session only. Not kept: the page shows the state of the moment it is opened or refreshed. */
export function useSystemStatus(enabled: boolean) {
  return useQuery({ queryKey: [KEY, 'system-status'], enabled, staleTime: 0, gcTime: 0, queryFn: async () => (await unwrapRead(() => api.GET('/system/status'))).data });
}
/** Also read by the Goals screen, for the version its outcome edit needs. */
export function useGoalRecords(enabled = true) {
  return useQuery({ queryKey: [KEY, 'goals'], enabled, queryFn: () => everyRow((cursor) => unwrapRead(() => api.GET('/goals', { params: { query: paged(cursor) } }))) });
}
export function useGroupRecords() {
  return useQuery({ queryKey: [KEY, 'groups'], queryFn: () => everyRow((cursor) => unwrapRead(() => api.GET('/groups', { params: { query: paged(cursor) } }))) });
}
export function useWindowRecords() {
  return useQuery({ queryKey: [KEY, 'events'], queryFn: () => everyRow((cursor) => unwrapRead(() => api.GET('/events', { params: { query: paged(cursor) } }))) });
}

/** The project list leaves closed projects out unless their status is asked for, and a deleted one may have any status. */
const EVERY_LIFECYCLE = ['proposed', 'active', 'paused', 'complete', 'deferred', 'cancelled'];
/**
 * OWN-D119: every project that is not deleted, closed ones too. OWN-D148: archived ones too (`archived=include`): Settings is the one screen that asks
 * for them, for its Projects list and for the count "in all" of its Groups list.
 */
export function useProjectRecords() {
  return useQuery({ queryKey: [KEY, 'projects'], queryFn: () => everyRow((cursor) => unwrapRead(() => api.GET('/projects', { params: { query: { lifecycle: EVERY_LIFECYCLE as never, archived: 'include', ...paged(cursor) } } }))) });
}
/** Owner 2026-12-30: what a permanent delete of one record would take, by the server's dry run. Read when the dialog opens, and never from a copy. */
export function useTrashRecord(id: string, enabled: boolean) {
  return useQuery({
    queryKey: [KEY, 'trash-record', id], enabled, staleTime: 0, gcTime: 0,
    queryFn: async ({ client }) => {
      try {
        return (await unwrapRead(() => api.GET('/trash/{recordId}', { params: { path: { recordId: id } } }))).data;
      } catch (error) {
        void client.invalidateQueries({ queryKey: [KEY, 'trash'] }); // restored or deleted elsewhere: the list says so
        throw error;
      }
    },
  });
}
export function useTrash() {
  return useQuery({
    queryKey: [KEY, 'trash'],
    queryFn: async (): Promise<TrashRow[]> => {
      // OWN-D148: a deleted project is in Trash whether or not it was archived
      const projects = await everyRow((cursor) => unwrapRead(() => api.GET('/projects', { params: { query: { includeDeleted: 'true', archived: 'include', lifecycle: EVERY_LIFECYCLE as never, ...paged(cursor) } } })));
      const people = await everyRow((cursor) => unwrapRead(() => api.GET('/people', { params: { query: { includeDeleted: 'true', ...paged(cursor) } } })));
      return [
        ...projects.flatMap((row): TrashRow[] => (row.deletedAt ? [{ id: row.id, version: row.version, kind: 'project', name: row.title, deletedAt: row.deletedAt, archived: row.archived }] : [])),
        ...people.flatMap((row): TrashRow[] => (row.deletedAt ? [{ id: row.id, version: row.version, kind: 'person', name: row.name, deletedAt: row.deletedAt }] : [])),
      ];
    },
  });
}

// R3-FLUENT (OWN-D138): what the dialogs read before they offer anything, through the generated client only: the open dependencies and tasks behind a milestone
// or a project, and the dated items of the projects to shift.
import { useQuery } from '@tanstack/react-query';
import { api, unwrapRead } from '../../api/client';
import { ApiError } from '../../api/errors.ts';
import { all } from '../../api/queries.ts';
import { ReadLost } from '../../components/entry/failure.ts';
import { NO_FOLLOW_UPS } from './followUps.ts';
import type { FollowUps } from './followUps.ts';
import type { ShiftItems, ShiftMilestone, ShiftWait } from './shift.ts';

// the generated types name one value of an enum; the API takes a comma list (API-051)
const OPEN_DEPENDENCY = { status: 'open,conflict' as never, limit: 200 } as const;
const BOTH_KINDS = { kind: 'milestone,deadline' as never, limit: 200 } as const; // a deadline comes only when it is asked for
const OPEN_TASK = { status: 'not-started,in-progress' as never, limit: 200 } as const;

/** OWN-D166: these reads may come inside a save, before anything is sent. When one does not come through, the words must not leave open whether it was saved. */
async function beforeSaving<T>(read: () => Promise<T>): Promise<T> {
  try { return await read(); } catch (error) { throw error instanceof ApiError && [0, 502, 504].includes(error.status) ? new ReadLost() : error; }
}

export type FollowSubject = { kind: 'milestone'; id: string; projectId: string } | { kind: 'project'; id: string };

/**
 * A milestone: the dependencies of its own project that are tied to it, those of any project that name it as their target, and the tasks that lead to it.
 * A project: the dependencies of other projects that name it or one of its milestones as their target, and its tasks.
 */
export const readFollowUps = (subject: FollowSubject): Promise<FollowUps> => beforeSaving(() => followUpsOf(subject));

async function followUpsOf(subject: FollowSubject): Promise<FollowUps> {
  const projectId = subject.kind === 'milestone' ? subject.projectId : subject.id;
  const [tied, waiting, tasks] = await Promise.all([
    subject.kind === 'milestone' ? all((cursor) => unwrapRead(() => api.GET('/dependencies', { params: { query: { ...OPEN_DEPENDENCY, milestoneId: subject.id, ...cursor } } }))) : [],
    all((cursor) => unwrapRead(() => api.GET('/dependencies', { params: { query: { ...OPEN_DEPENDENCY, targetProjectId: projectId, ...cursor } } }))),
    all((cursor) => unwrapRead(() => api.GET('/tasks', { params: { query: { ...OPEN_TASK, ...(subject.kind === 'milestone' ? { milestoneId: subject.id } : { projectId }), ...cursor } } }))),
  ]);
  const named = waiting.filter((row) => (subject.kind === 'project' ? row.projectId !== projectId : row.target !== null && 'milestoneId' in row.target && row.target.milestoneId === subject.id));
  const rows = [...new Map([...tied, ...named].map((row) => [row.id, row] as const)).values()];
  const others = [...new Set(rows.map((row) => row.projectId).filter((id) => id !== projectId))];
  const titles = new Map(await Promise.all(others.map(async (id) => [id, (await unwrapRead(() => api.GET('/projects/{projectRef}', { params: { path: { projectRef: id }, query: {} } }))).data.title] as const)));
  return {
    dependencies: rows.map((row) => ({ id: row.id, version: row.version, title: row.title, project: titles.get(row.projectId) ?? null })),
    tasks: tasks.map((row) => ({ id: row.id, version: row.version, name: row.name })),
  };
}

/** Kept while its dialog is open only: the next one reads again. `found` is what the click already read. Null: nothing to read. */
export function useFollowUps(subject: FollowSubject | null, found?: FollowUps) {
  return useQuery({
    queryKey: ['follow-ups', subject?.kind, subject?.id],
    enabled: subject !== null,
    gcTime: 0,
    queryFn: () => (subject === null ? NO_FOLLOW_UPS : readFollowUps(subject)),
    ...(found ? { initialData: found } : {}),
  });
}

/** So many projects are named in one request; the address stays short. */
const PROJECTS_PER_READ = 40;

export const readShiftItems = (projectIds: readonly string[]): Promise<ShiftItems> => beforeSaving(() => shiftItemsOf(projectIds));

async function shiftItemsOf(projectIds: readonly string[]): Promise<ShiftItems> {
  const milestones: ShiftMilestone[] = [];
  const waits: ShiftWait[] = [];
  for (let at = 0; at < projectIds.length; at += PROJECTS_PER_READ) {
    const projectId = projectIds.slice(at, at + PROJECTS_PER_READ).join(',');
    const [m, w] = await Promise.all([
      all((cursor) => unwrapRead(() => api.GET('/milestones', { params: { query: { projectId, ...BOTH_KINDS, ...cursor } } }))),
      all((cursor) => unwrapRead(() => api.GET('/waits', { params: { query: { projectId, limit: 200, ...cursor } } }))),
    ]);
    milestones.push(...m);
    waits.push(...w);
  }
  return { milestones, waits };
}

export function useShiftItems(projectIds: readonly string[]) {
  return useQuery({ queryKey: ['shift-items', projectIds.join(',')], gcTime: 0, queryFn: () => readShiftItems(projectIds) });
}

// closed, archived and deleted projects too: each keeps its key, and the keys it had before
const EVERY_LIFECYCLE = 'proposed,active,paused,complete,deferred,cancelled';
/** OWN-D166: every key that cannot be given to a new project. Read anew each time the dialog opens: the last split or copy may have been undone since. When it cannot be read a key is proposed as it is (`NO_KEYS`), and the server has the last word. */
export function useTakenKeys() {
  return useQuery({
    queryKey: ['split-keys'],
    gcTime: 0,
    queryFn: async (): Promise<ReadonlySet<string>> => {
      const rows = await all((cursor) => unwrapRead(() => api.GET('/projects', { params: { query: { lifecycle: EVERY_LIFECYCLE as never, includeDeleted: 'true', archived: 'include', fields: 'key,previousKeys', limit: 200, ...cursor } } })));
      return new Set(rows.flatMap((row) => [row.key, ...row.previousKeys.map((old) => old.key)]));
    },
  });
}
export const NO_KEYS: ReadonlySet<string> = new Set();

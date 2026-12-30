// OWN-D111: every write of the Settings screen and of the Goals outcome, through the generated client. An update and a delete carry the record's
// version as `If-Match`. No write from the signed-in owner names a reason (REL-AC-08).
import { useQueryClient } from '@tanstack/react-query';
import { api, unwrap } from '../../api/client';
import { readAgain } from '../../api/auto-refresh.ts';
import { ApiError } from '../../api/errors.ts';
import type { components } from '../../api/generated/schema';
import type { Written } from '../../api/writes.ts';
import { addOnce, changeOnce, isUnsettled, once } from '../../components/entry/attempt.ts';
import { ReadLost, ifMatch } from '../../components/entry/failure.ts';
import { settingsOperation } from './settings.ts';
import type { SettingsDoc, SettingsPatch } from './settings.ts';
import type { TrashRow, WindowBody } from './reference.ts';

type Schemas = components['schemas'];
interface Versioned { id: string; version: number }
export type GoalPatch = Partial<Pick<Schemas['GoalsCreateRequest'], 'name' | 'outcome' | 'color' | 'archived'>>;
export type GroupPatch = Partial<Pick<Schemas['GroupsCreateRequest'], 'name' | 'description' | 'archived'>>;

/**
 * A settings change is dry-run first and carries the hash of that dry run, so what is written is what was looked at (409 `preview_changed` when the
 * plan moved between the two). A dry run that finds the values invalid is followed by the write without a hash: the refusal then names the field.
 */
export async function updateSettings(doc: Pick<SettingsDoc, 'version'>, patch: SettingsPatch): Promise<Written> {
  // OWN-D173: after a lost answer the same goes out again with the hash it had: a dry run asked now would be of the settings as that first try left them
  const what = `PATCH /settings\n${doc.version}\n${JSON.stringify(patch)}`;
  const hash = isUnsettled(what) ? undefined : await dryRunHash(doc, patch);
  return once(what, hash, ({ key, previewHash }) => unwrap(api.PATCH('/settings', { params: { header: { 'If-Match': ifMatch(doc), 'Idempotency-Key': key } }, body: { ...patch, ...(previewHash === undefined ? {} : { previewHash }) } })));
}
async function dryRunHash(doc: Pick<SettingsDoc, 'version'>, patch: SettingsPatch): Promise<string | undefined> {
  try {
    const { data } = await unwrap(api.POST('/changes/preview', { body: { operations: settingsOperation(doc, patch) } }));
    return data.valid ? data.previewHash : undefined;
  } catch (error) { throw error instanceof ApiError && [0, 502, 504].includes(error.status) ? new ReadLost() : error; } // nothing had been sent
}

export const createGoal = async (body: { name: string; outcome: string; color: string }): Promise<Written> => addOnce('/goals', body, (header) => unwrap(api.POST('/goals', { params: { header }, body: { ...body, archived: false } })));
export const updateGoal = async (goal: Versioned, patch: GoalPatch): Promise<Written> => changeOnce(`PATCH /goals/${goal.id}`, goal, patch, (header) => unwrap(api.PATCH('/goals/{goalId}', { params: { path: { goalId: goal.id }, header }, body: patch })));
export const deleteGoal = async (goal: Versioned): Promise<Written> => changeOnce(`DELETE /goals/${goal.id}`, goal, null, (header) => unwrap(api.DELETE('/goals/{goalId}', { params: { path: { goalId: goal.id }, header } })));
/** The request names no version, so the key goes with the versions `goals` were read at: the same order asked for after they were moved again is a new save. */
export const reorderGoals = async (goals: readonly Versioned[], goalIds: string[]): Promise<Written> =>
  once(JSON.stringify(['/goals/reorder', goals.map((goal) => [goal.id, goal.version]), goalIds]), undefined, ({ key }) => unwrap(api.POST('/goals/reorder', { params: { header: { 'Idempotency-Key': key } }, body: { goalIds } })));

export const createGroup = async (body: { name: string; description: string | null }): Promise<Written> => addOnce('/groups', body, (header) => unwrap(api.POST('/groups', { params: { header }, body: { ...body, archived: false } })));
export const updateGroup = async (group: Versioned, patch: GroupPatch): Promise<Written> => changeOnce(`PATCH /groups/${group.id}`, group, patch, (header) => unwrap(api.PATCH('/groups/{groupId}', { params: { path: { groupId: group.id }, header }, body: patch })));
export const deleteGroup = async (group: Versioned): Promise<Written> => changeOnce(`DELETE /groups/${group.id}`, group, null, (header) => unwrap(api.DELETE('/groups/{groupId}', { params: { path: { groupId: group.id }, header } })));

export const createWindow = async (body: WindowBody): Promise<Written> => addOnce('/events', body, (header) => unwrap(api.POST('/events', { params: { header }, body })));
export const updateWindow = async (window: Versioned, patch: Partial<WindowBody>): Promise<Written> => changeOnce(`PATCH /events/${window.id}`, window, patch, (header) => unwrap(api.PATCH('/events/{eventId}', { params: { path: { eventId: window.id }, header }, body: patch })));
export const deleteWindow = async (window: Versioned): Promise<Written> => changeOnce(`DELETE /events/${window.id}`, window, null, (header) => unwrap(api.DELETE('/events/{eventId}', { params: { path: { eventId: window.id }, header } })));

/** OWN-D148: one change set each way (`projects.archive`, `projects.unarchive`), with the version the list showed. The owner's; the server refuses anybody else. */
export const archiveProject = async (project: Versioned): Promise<Written> => changeOnce(`POST /projects/${project.id}/archive`, project, {}, (header) => unwrap(api.POST('/projects/{projectRef}/archive', { params: { path: { projectRef: project.id }, header }, body: {} })));
export const unarchiveProject = async (project: Versioned): Promise<Written> => changeOnce(`POST /projects/${project.id}/unarchive`, project, {}, (header) => unwrap(api.POST('/projects/{projectRef}/unarchive', { params: { path: { projectRef: project.id }, header }, body: {} })));

/** The request names no version, so the key goes with the one the list shows. Not with the moment of the delete: the undo of a restore puts the old one back. */
export const restore = async (row: TrashRow): Promise<Written> => once<Written>(JSON.stringify(['restore', row.kind, row.id, row.version]), undefined, ({ key }) => {
  const header = { 'Idempotency-Key': key };
  return row.kind === 'project'
    ? unwrap(api.POST('/projects/{projectRef}/restore', { params: { path: { projectRef: row.id }, header }, body: {} }))
    : unwrap(api.POST('/people/{personId}/restore', { params: { path: { personId: row.id }, header }, body: {} }));
});

/**
 * Owner 2026-12-30: the permanent delete of a record in Trash, with the version its dialog was opened on. The answer is passed on without its change set: nothing
 * can undo it, so the notice offers no Undo and the undo key goes past it to the change before.
 */
export const deletePermanently = async (record: Versioned): Promise<Written> => {
  const { warnings } = await changeOnce(`DELETE /trash/${record.id}`, record, null, (header) => unwrap(api.DELETE('/trash/{recordId}', { params: { path: { recordId: record.id }, header } })));
  return { changeSetId: null, warnings };
};

/** Reads that stay on screen through a write and are not re-read by it (`REFERENCE_READS` of api/writes.ts): the write that changes them says so. */
export type SharedRead = 'settings' | 'today' | 'filter-options';
export function useThenReread(): <T>(work: Promise<T>, ...reads: SharedRead[]) => Promise<T> {
  const queryClient = useQueryClient();
  return async (work, ...reads) => {
    const done = await work;
    for (const key of reads) void readAgain(queryClient, (query) => query.queryKey[0] === key);
    return done;
  };
}

// R2-PAGE: every write of the project page's data entry, through the generated client only, after `waitWrites.ts`. One request per write, the
// one-operation form of each entity (API-009); a PATCH, a status change, a resolve and a DELETE carry the record's version as `If-Match`
// (API-043). No request names a reason: a write from the signed-in owner needs none (REL-AC-08). Each resolves with the warnings and the change set
// of the accepted write (R3-UNDO) and throws an `ApiError` the form turns into words. Each carries an `Idempotency-Key` (OWN-D171, OWN-D173, `attempt.ts`).
import type { ReactNode } from 'react';
import { api, unwrap } from '../../api/client';
import { addOnce, changeKey, changeOnce, isUnsettled } from '../../components/entry/attempt.ts';
import type { components } from '../../api/generated/schema';
import type { OpenLink, Written } from '../../api/writes.ts';
import type { SideEffect } from './startCarry.ts';
import type { TaskStatus } from './taskStatus.ts';

type Schemas = components['schemas'];
interface Versioned { id: string; version: number }

export type ProjectPatch = Pick<Schemas['ProjectsUpdateRequest'], 'title' | 'summary' | 'startDate' | 'finishDate' | 'sizeDays' | 'remainingDays' | 'epic' | 'goalIds' | 'groupId' | 'health' | 'healthNote' | 'tags' | 'brief'> & { /** P5 (OWN-D76): false saves a new start date alone. */ carry?: boolean };
export type MilestoneBody = Pick<Schemas['MilestonesCreateRequest'], 'name' | 'date' | 'doneWhen' | 'deadlineType' | 'kind' | 'number'>;
export type TaskBody = Pick<Schemas['TasksCreateRequest'], 'name' | 'effortDays' | 'milestoneId' | 'description' | 'externalRefs'>;
/** OWN-D86: an edit may also set or clear the day a done task finished. */
export type TaskPatch = Partial<TaskBody> & Pick<Schemas['TasksUpdateRequest'], 'actualFinish'>;
export type AssignmentBody = Pick<Schemas['AssignmentsCreateRequest'], 'personId' | 'allocationPercent' | 'role'>;
export type DependencyBody = Pick<Schemas['DependenciesCreateRequest'], 'type' | 'title' | 'target' | 'milestoneId' | 'needBy' | 'ownerId' | 'ownerText'>;

/** P6 (OWN-D77): an edit may also correct the day a resolved dependency was resolved. */
export type DependencyPatch = Partial<DependencyBody> & Pick<Schemas['DependenciesUpdateRequest'], 'resolvedOn' | 'status'>;

/**
 * R3-NAV (OWN-D147): what quick add gives the Add dialog of a milestone or a task, so that the dialog stays the project page's own: `extra` is drawn
 * under the fields ("Add another"), and `added` is told the id of the new record and answers with where it can be opened (the toast's Open link).
 */
export interface AddExtras { extra?: ReactNode; added: (id: string) => OpenLink }

// ---- project (header facts and Plan brief) ----
export async function updateProject(project: Versioned, patch: ProjectPatch): Promise<Written> {
  return patchProject(project, patch);
}
/** A write with what the server moved with it (`meta.sideEffects`). */
export interface WrittenWithEffects extends Written { sideEffects: readonly SideEffect[] }
const withEffects = (body: Written): WrittenWithEffects => ({ warnings: body.warnings, changeSetId: body.changeSetId, sideEffects: (body as { meta?: { sideEffects?: SideEffect[] } }).meta?.sideEffects ?? [] });
/** P5 (OWN-D76): the same write with what the server moved with it. `carry` is sent only when it is off (the server's default is on). */
export async function patchProject(project: Versioned, patch: ProjectPatch): Promise<WrittenWithEffects> {
  const body = await changeOnce(`PATCH /projects/${project.id}`, project, patch, (header) => unwrap(api.PATCH('/projects/{projectRef}', { params: { path: { projectRef: project.id }, header }, body: patch })));
  return withEffects(body);
}

// ---- milestones and deadlines ----
/** OWN-D85: a milestone write with what the server moved with it: the milestones that made room (`sideEffects` on `number`). */
export type MilestoneWritten = WrittenWithEffects;
/** `id`: the milestone or deadline that was added (R3-NAV: the toast of a quick add links to its row). */
export async function createMilestone(projectId: string, body: MilestoneBody): Promise<MilestoneWritten & { id: string }> {
  const made = await addOnce(`/projects/${projectId}/milestones`, body, (header) => unwrap(api.POST('/projects/{projectRef}/milestones', { params: { path: { projectRef: projectId }, header }, body })));
  return { ...withEffects(made), id: made.data.id };
}
export async function updateMilestone(milestone: Versioned, patch: Partial<MilestoneBody>): Promise<MilestoneWritten> {
  return withEffects(await changeOnce(`PATCH /milestones/${milestone.id}`, milestone, patch, (header) => unwrap(api.PATCH('/milestones/{milestoneId}', { params: { path: { milestoneId: milestone.id }, header }, body: patch }))));
}
/** `detach` is "Detach and delete": the tasks and dependencies that name the milestone lose the reference in the same change set. */
export async function deleteMilestone(milestone: Versioned, detach: boolean): Promise<MilestoneWritten> {
  return withEffects(await changeOnce(`DELETE /milestones/${milestone.id}${detach ? '?detach=true' : ''}`, milestone, null, (header) => unwrap(api.DELETE('/milestones/{milestoneId}', { params: { path: { milestoneId: milestone.id }, header, ...(detach ? { query: { detach: 'true' as const } } : {}) } }))));
}
/** OWN-D80: `dateSet` is the day the server gave a milestone that had no date when it was marked done (its `sideEffects`); null when it set none. */
export async function setMilestoneStatus(milestone: Versioned, status: 'upcoming' | 'done'): Promise<Written & { dateSet: string | null }> {
  const body = await changeOnce(`POST /milestones/${milestone.id}/status`, milestone, { status }, (header) => unwrap(api.POST('/milestones/{milestoneId}/status', { params: { path: { milestoneId: milestone.id }, header }, body: { status } })));
  const set = ((body as { meta?: { sideEffects?: SideEffect[] } }).meta?.sideEffects ?? []).find((effect) => effect.entity === 'milestones' && effect.id === milestone.id && effect.field === 'date');
  return { warnings: body.warnings, changeSetId: body.changeSetId, dateSet: typeof set?.after === 'string' ? set.after : null };
}

// ---- tasks ----
export async function createTask(projectId: string, body: TaskBody): Promise<Written & { id: string }> {
  const made = await addOnce(`/projects/${projectId}/tasks`, body, (header) => unwrap(api.POST('/projects/{projectRef}/tasks', { params: { path: { projectRef: projectId }, header }, body })));
  return { warnings: made.warnings, changeSetId: made.changeSetId, id: made.data.id };
}
export async function updateTask(task: Versioned, patch: TaskPatch): Promise<Written> {
  return changeOnce(`PATCH /tasks/${task.id}`, task, patch, (header) => unwrap(api.PATCH('/tasks/{taskId}', { params: { path: { taskId: task.id }, header }, body: patch })));
}
export async function deleteTask(task: Versioned): Promise<Written> {
  return changeOnce(`DELETE /tasks/${task.id}`, task, null, (header) => unwrap(api.DELETE('/tasks/{taskId}', { params: { path: { taskId: task.id }, header } })));
}
export async function setTaskStatus(task: Versioned, status: TaskStatus): Promise<Written> {
  return changeOnce(`POST /tasks/${task.id}/status`, task, { status }, (header) => unwrap(api.POST('/tasks/{taskId}/status', { params: { path: { taskId: task.id }, header }, body: { status } })));
}
/** Whether this very status change was sent and its answer never came: it is then sent again as it was, and nothing is asked before it. */
export const taskStatusUnsettled = (task: Versioned, status: TaskStatus): boolean => isUnsettled(changeKey(`POST /tasks/${task.id}/status`, task, { status }));

// ---- people on the project (assignments) ----
export async function createAssignment(projectId: string, body: AssignmentBody): Promise<Written> {
  return addOnce(`/projects/${projectId}/assignments`, body, (header) => unwrap(api.POST('/projects/{projectRef}/assignments', { params: { path: { projectRef: projectId }, header }, body })));
}
export async function updateAssignment(assignment: Versioned, patch: Partial<Pick<AssignmentBody, 'allocationPercent' | 'role'>>): Promise<Written> {
  return changeOnce(`PATCH /assignments/${assignment.id}`, assignment, patch, (header) => unwrap(api.PATCH('/assignments/{assignmentId}', { params: { path: { assignmentId: assignment.id }, header }, body: patch })));
}
export async function deleteAssignment(assignment: Versioned): Promise<Written> {
  return changeOnce(`DELETE /assignments/${assignment.id}`, assignment, null, (header) => unwrap(api.DELETE('/assignments/{assignmentId}', { params: { path: { assignmentId: assignment.id }, header } })));
}

// ---- dependencies ----
export async function createDependency(projectId: string, body: DependencyBody): Promise<Written> {
  return addOnce(`/projects/${projectId}/dependencies`, body, (header) => unwrap(api.POST('/projects/{projectRef}/dependencies', { params: { path: { projectRef: projectId }, header }, body })));
}
export async function updateDependency(dependency: Versioned, patch: DependencyPatch): Promise<Written> {
  return changeOnce(`PATCH /dependencies/${dependency.id}`, dependency, patch, (header) => unwrap(api.PATCH('/dependencies/{dependencyId}', { params: { path: { dependencyId: dependency.id }, header }, body: patch })));
}
/** `resolvedOn` is optional: the server uses today when it is left out. */
export async function resolveDependency(dependency: Versioned, resolvedOn: string | null): Promise<Written> {
  return changeOnce(`POST /dependencies/${dependency.id}/resolve`, dependency, resolvedOn === null ? {} : { resolvedOn }, (header) => unwrap(api.POST('/dependencies/{dependencyId}/resolve', { params: { path: { dependencyId: dependency.id }, header }, body: resolvedOn === null ? {} : { resolvedOn } })));
}
/** OWN-D113: the status alone, from the status menu. The server clears the resolved date of one that leaves Resolved; Resolved itself goes through `resolveDependency`, which carries the date. */
export async function setDependencyStatus(dependency: Versioned, status: 'open' | 'conflict' | 'superseded'): Promise<Written> {
  return updateDependency(dependency, { status });
}
export async function deleteDependency(dependency: Versioned): Promise<Written> {
  return changeOnce(`DELETE /dependencies/${dependency.id}`, dependency, null, (header) => unwrap(api.DELETE('/dependencies/{dependencyId}', { params: { path: { dependencyId: dependency.id }, header } })));
}

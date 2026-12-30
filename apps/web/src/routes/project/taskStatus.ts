// Owner 2026-12-30: a task status chosen from the pill menu on the project page. Finishing a task, or opening a finished one again, changes the work that is
// left, so an End date can move. The server's dry run is asked first: when no End date moves the status is saved at once, as before; when one moves, the
// planner sees it before anything is saved (`TaskStatusDialog.tsx`).
import { api, unwrap } from '../../api/client';
import { ApiError } from '../../api/errors.ts';
import { heavyTurn } from '../../api/heavy-calls.ts';
import { ReadLost, outcomeUnknown } from '../../components/entry/failure.ts';
import { endDateSentence } from '../../components/entry/preview.ts';
import type { PreviewData, PreviewOp } from '../../components/entry/preview.ts';
import type { Assignment, Milestone, Sizing, Task, Wait } from './project.ts';

export type TaskStatus = Task['status'];
type Row = Pick<Task, 'id' | 'version'>;

/** Only finished or not finished counts in the plan: Not started and In progress are the same work left, so nothing is asked between those two. */
export const mayMoveEnd = (from: TaskStatus, to: TaskStatus): boolean => from !== to && (from === 'done' || to === 'done');

interface Plan { project: { id: string; version: number }; tasks: readonly Pick<Task, 'id' | 'status' | 'effortDays'>[]; milestones: readonly Milestone[]; waits: readonly Wait[]; assignments: readonly Assignment[] }
/** A plan in which a milestone or a wait ends after the work, so it holds the End date: `rest` is all that decides the End date but the work, `open` the days left then. */
export interface Held { rest: string; open: number }
const openDays = (tasks: Plan['tasks'], finished: ReadonlySet<string>): number => tasks.reduce((sum, task) => sum + (task.status === 'done' || finished.has(task.id) ? 0 : task.effortDays ?? 0), 0);
const restOf = ({ project, milestones, waits, assignments }: Plan): string => JSON.stringify([project, ...milestones, ...waits, ...assignments].map((row) => [row.id, row.version]));
const NONE: ReadonlySet<string> = new Set();
/** From figures that are of this plan (not while they are read again). */
export const heldBy = (plan: Plan, schedule: Sizing['schedule']): Held | null =>
  (schedule?.state === 'scheduled' && schedule.sizeSource === 'tasks' && (schedule.driver === 'milestone' || schedule.driver === 'wait') ? { rest: restOf(plan), open: openDays(plan.tasks, NONE) } : null);

/**
 * Whether finishing `task` cannot move an End date, so that nothing has to be asked and many tasks can be set to Done quickly (OWN-D161: each dry run is a heavy
 * call). Less work never ends later, so what held the End date still does, as long as work is left: the last task is always asked about. `finished`: the
 * tasks set to Done by the clicks before this one, which the page may not show yet.
 */
export function keepsEnd(task: Pick<Task, 'id' | 'effortDays'>, plan: Plan, finished: ReadonlySet<string>, held: Held | null): boolean {
  if (openDays(plan.tasks, new Set([...finished, task.id])) <= 0) return false;
  if (!task.effortDays) return true; // it counts 0 days
  return held !== null && held.rest === restOf(plan) && openDays(plan.tasks, finished) <= held.open + 1e-6;
}

export const statusOperations = (task: Row, status: TaskStatus): PreviewOp[] => [{ op: 'update', entity: 'tasks', id: task.id, expectedVersion: task.version, data: { status } }];

/** Whether an End date moves, of this project or of another one. Not for a change the server would refuse: the save then says why. */
export const movesEndDate = (preview: { valid: boolean; impact: Pick<NonNullable<PreviewData['impact']>, 'finishChanges'> | null }): boolean =>
  preview.valid && (preview.impact?.finishChanges ?? []).some((change) => endDateSentence(change) !== null);

/** The dry run of one status change. An answer that was lost is a `ReadLost`: nothing was sent to be saved. `onLimited`: it waits for the end of a 429. */
export async function askTaskStatus(task: Row, status: TaskStatus, onLimited: () => void): Promise<PreviewData> {
  await heavyTurn({ signal: new AbortController().signal, onLimited });
  try {
    return (await unwrap(api.POST('/changes/preview', { body: { operations: statusOperations(task, status) } }))).data;
  } catch (error) {
    throw error instanceof ApiError && outcomeUnknown(error) ? new ReadLost() : error;
  }
}

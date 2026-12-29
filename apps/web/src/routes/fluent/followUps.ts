// R3-FLUENT (OWN-D138, UI-706): what is left open when a milestone is marked done or a project is closed: the open dependencies that wait on it and its
// open tasks. Pure logic only (no React, no I/O): the choices, the operations of the one change set and the words of its toast.
import { ApiError } from '../../api/errors.ts';
import { formatDate } from '../../dates.ts';
import { conflictInDialog, entryFailure } from '../../components/entry/failure.ts';
import type { EntryFailure } from '../../components/entry/failure.ts';
import type { FormField } from '../../components/entry/index.ts';
import type { PreviewOp } from '../../components/entry/preview.ts';
import { milestoneStatusSaid } from '../project/milestoneForm.ts';
import type { SideEffect } from '../project/startCarry.ts';
import { count } from './changes.ts';

/** `project`: the name of the project it belongs to, when that is another one. */
export interface FollowDependency { id: string; version: number; title: string; project: string | null }
export interface FollowTask { id: string; version: number; name: string }
export interface FollowUps { dependencies: readonly FollowDependency[]; tasks: readonly FollowTask[] }
export const NO_FOLLOW_UPS: FollowUps = { dependencies: [], tasks: [] };
export const hasFollowUps = (found: FollowUps): boolean => found.dependencies.length + found.tasks.length > 0;

/** The ticked ones, as the comma lists of the form's `checks` fields. */
export interface FollowValues extends Record<string, string> { dependencies: string; tasks: string }
const chosen = <T extends { id: string }>(rows: readonly T[], value: string): T[] => { const ids = value.split(','); return rows.filter((row) => ids.includes(row.id)); };

/** What is ticked at the start: every dependency that waits, when what it waits for is `delivered` (OWN-D142: none for a deferred or cancelled project); no task. */
export const followInitial = (found: FollowUps, delivered: boolean): FollowValues => ({ dependencies: delivered ? found.dependencies.map((row) => row.id).join(',') : '', tasks: '' });

/** `delivered`: the thing is there (a milestone that is done, a project that is complete). A deferred or cancelled project says that it is not. */
export function followFields<V extends FollowValues>(found: FollowUps, delivered: boolean): FormField<V>[] {
  const fields: FormField<V>[] = [];
  if (found.dependencies.length > 0) {
    fields.push({
      name: 'dependencies', kind: 'checks', optional: true,
      label: `Resolve ${found.dependencies.length === 1 ? 'the open dependency that waits' : `the ${found.dependencies.length} open dependencies that wait`} on it`,
      options: found.dependencies.map((row) => ({ value: row.id, label: row.project === null ? row.title : `${row.title} (${row.project})` })),
      hint: delivered ? 'A ticked one is marked resolved today.' : 'It will not deliver what they wait for. Tick only what is settled all the same.',
    });
  }
  if (found.tasks.length > 0) {
    fields.push({
      name: 'tasks', kind: 'checks', optional: true, label: `Mark ${found.tasks.length === 1 ? 'its open task' : `its ${found.tasks.length} open tasks`} done`,
      options: found.tasks.map((row) => ({ value: row.id, label: row.name })), hint: 'A task that is not ticked stays open.',
    });
  }
  return fields;
}

export const followOperations = (found: FollowUps, values: FollowValues): PreviewOp[] => [
  ...chosen(found.dependencies, values.dependencies).map((row): PreviewOp => ({ op: 'update', entity: 'dependencies', id: row.id, expectedVersion: row.version, data: { status: 'resolved' } })),
  ...chosen(found.tasks, values.tasks).map((row): PreviewOp => ({ op: 'update', entity: 'tasks', id: row.id, expectedVersion: row.version, data: { status: 'done' } })),
];

/** "1 dependency resolved, 2 tasks marked done."; empty when nothing was ticked. */
export function followSaid(operations: readonly PreviewOp[]): string {
  const dependencies = operations.filter((op) => op.entity === 'dependencies').length;
  const tasks = operations.filter((op) => op.entity === 'tasks').length;
  const parts = [...(dependencies > 0 ? [`${count(dependencies, 'dependency', 'dependencies')} resolved`] : []), ...(tasks > 0 ? [`${count(tasks, 'task')} marked done`] : [])];
  return parts.length === 0 ? '' : `${parts.join(', ')}.`;
}

export interface DoneItem { id: string; version: number; kind: 'milestone' | 'deadline'; name: string; date: string | null; plannedDate: string | null }

/**
 * The one change set. OWN-D88: a calculated milestone keeps the day it shows. The server dates it after every operation, and by then its tasks may be done, which
 * moves the calculated day; so when tasks are marked done with it, the day on screen is sent.
 */
export function doneOperations(item: DoneItem, found: FollowUps, values: FollowValues): PreviewOp[] {
  const follow = followOperations(found, values);
  const pin = item.kind === 'milestone' && item.date === null && item.plannedDate !== null && follow.some((op) => op.entity === 'tasks');
  return [{ op: 'update', entity: 'milestones', id: item.id, expectedVersion: item.version, data: { status: 'done', ...(pin ? { date: item.plannedDate } : {}) } }, ...follow];
}

export function doneSaid(item: DoneItem, operations: readonly PreviewOp[], effects: readonly SideEffect[]): { said: string; toastId?: string } {
  const own = operations.find((op) => op.entity === 'milestones');
  const sent = own && 'data' in own ? (own.data as { date?: unknown }).date : undefined;
  const set = sent ?? effects.find((effect) => effect.entity === 'milestones' && effect.id === item.id && effect.field === 'date')?.after;
  const said = milestoneStatusSaid(item, 'done', typeof set === 'string' ? set : null);
  return { ...said, said: `${said.said} ${followSaid(operations)}`.trim() };
}

export const pinLine = (item: DoneItem): string | null => (item.kind === 'milestone' && item.date === null && item.plannedDate !== null ? `Its date is set to ${formatDate(item.plannedDate)}, the calculated one.` : null);

export function followFailure(error: unknown, noun: string): EntryFailure {
  if (error instanceof ApiError && error.status === 404) return { message: 'One of these no longer exists. Nothing was saved. The list is up to date now: check it, then save again.', fields: {}, conflict: true, current: null };
  return conflictInDialog(entryFailure(error, { noun, action: 'save' }), 'save');
}

// OWN-D112 (UI-303, P03-AC-19): the bulk edit of the selected projects. Pure logic only (no React, no I/O): one change set with one `projects` update
// per project that would change, each with the version on screen. Closing a project and deleting one are done one at a time (UI-303); moving dates in
// bulk is the Shift dialog (R3-FLUENT, `routes/fluent`).
import { transitionAllowed } from '@pp/engine/internal';
import { ApiError } from '../../api/errors.ts';
import { entryFailure } from '../../components/entry/failure.ts';
import type { EntryFailure } from '../../components/entry/failure.ts';
import type { PreviewOp } from '../../components/entry/preview.ts';
import { parseTags } from '../project/projectFields.ts';
import { IN_PLAN_LIFECYCLES } from './projects.ts';
import type { ProjectRow } from './projects.ts';

export interface BulkValues extends Record<string, string> { groupId: string; addGoals: string; removeGoals: string; health: string; addTags: string; removeTags: string; lifecycle: string; reason: string }
export type BulkField = keyof BulkValues & string;
export const BULK_VALUES: BulkValues = { groupId: '', addGoals: '', removeGoals: '', health: '', addTags: '', removeTags: '', lifecycle: '', reason: '' };
/** The group choice that clears the group; the empty value means "No change". */
export const CLEAR_GROUP = 'none';
export const REASON_MAX = 1000;
export const TAGS_MAX = 30;
export const NOTHING = 'Nothing would change. Choose what to change for the selected projects.';

export type BulkRow = Pick<ProjectRow, 'id' | 'version' | 'title' | 'groupId' | 'goalIds' | 'health' | 'tags' | 'lifecycle'>;

const list = (text: string): string[] => text.split(',').filter((value) => value !== '');
const tagsOf = (text: string): string[] => { const read = parseTags(text); return read.ok ? read.value : []; };
const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((value, index) => value === b[index]);
/** Without what is removed, then what is added at the end: the first goal gives the bar its colour (UI-032), so the order that is there stays. */
const merged = (now: readonly string[], add: readonly string[], remove: readonly string[]): string[] => { const kept = now.filter((value) => !remove.includes(value)); return [...kept, ...add.filter((value) => !kept.includes(value))]; };

/** Active and Paused only, between plan statuses: a reopen (which drops a closure) is done one project at a time. */
export const canBecome = (row: Pick<BulkRow, 'lifecycle'>, to: string): boolean => row.lifecycle === to || (IN_PLAN_LIFECYCLES.includes(row.lifecycle) && transitionAllowed(row.lifecycle, to));

export function bulkPatch(row: BulkRow, values: BulkValues): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  const groupId = values.groupId === CLEAR_GROUP ? null : values.groupId;
  if (values.groupId !== '' && groupId !== row.groupId) patch.groupId = groupId;
  const goalIds = merged(row.goalIds, list(values.addGoals), list(values.removeGoals));
  if (!same(goalIds, row.goalIds)) patch.goalIds = goalIds;
  if (values.health !== '' && values.health !== row.health) patch.health = values.health;
  const tags = merged(row.tags, tagsOf(values.addTags), tagsOf(values.removeTags));
  if (!same(tags, row.tags)) patch.tags = tags;
  if (values.lifecycle !== '' && values.lifecycle !== row.lifecycle) patch.lifecycle = values.lifecycle;
  return patch;
}

export const bulkOperations = (rows: readonly BulkRow[], values: BulkValues): PreviewOp[] => rows.flatMap((row): PreviewOp[] => {
  const data = bulkPatch(row, values);
  return Object.keys(data).length === 0 ? [] : [{ op: 'update', entity: 'projects', id: row.id, expectedVersion: row.version, data }];
});

const named = (rows: readonly BulkRow[]): string => `${rows.slice(0, 5).map((row) => `"${row.title}"`).join(', ')}${rows.length > 5 ? ` and ${rows.length - 5} more` : ''}`;

export function validateBulk(rows: readonly BulkRow[], values: BulkValues): Partial<Record<BulkField, string>> {
  const errors: Partial<Record<BulkField, string>> = {};
  for (const field of ['addTags', 'removeTags'] as const) { const read = parseTags(values[field]); if (!read.ok) errors[field] = read.error; }
  if (list(values.addGoals).some((id) => list(values.removeGoals).includes(id))) errors.removeGoals = 'A goal cannot be both added and removed.';
  if (errors.addTags === undefined && errors.removeTags === undefined) {
    if (tagsOf(values.addTags).some((tag) => tagsOf(values.removeTags).includes(tag))) errors.removeTags = 'A tag cannot be both added and removed.';
    const full = rows.filter((row) => merged(row.tags, tagsOf(values.addTags), tagsOf(values.removeTags)).length > TAGS_MAX);
    if (full.length > 0) errors.addTags = `A project can have at most ${TAGS_MAX} tags: ${named(full)}.`;
  }
  if (values.lifecycle !== '') {
    const stuck = rows.filter((row) => !canBecome(row, values.lifecycle));
    if (stuck.length > 0) errors.lifecycle = `Not every selected project can become ${values.lifecycle === 'paused' ? 'Paused' : 'Active'}: ${named(stuck)}. Change ${stuck.length === 1 ? 'it' : 'them'} from the status menu, or leave ${stuck.length === 1 ? 'it' : 'them'} out.`;
  }
  if ([...values.reason].length > REASON_MAX) errors.reason = `The reason can be at most ${REASON_MAX} characters.`;
  if (Object.keys(errors).length === 0 && bulkOperations(rows, values).length === 0) errors.groupId = NOTHING;
  return errors;
}

/** The whole set is rolled back on a refusal. A version conflict names its project (`operationIndex`) and keeps the form: a second save uses the versions read since. */
export function bulkFailure(error: unknown, operations: readonly PreviewOp[], rows: readonly BulkRow[]): EntryFailure<BulkField> {
  const failure = entryFailure<BulkField>(error, { noun: 'selection', action: 'save' });
  if (!failure.conflict) return failure;
  const index = error instanceof ApiError ? error.problem?.operationIndex : undefined;
  const op = typeof index === 'number' ? operations[index] : undefined;
  const row = op && 'id' in op ? rows.find((one) => one.id === op.id) : undefined;
  return { ...failure, message: `Someone changed ${row ? `"${row.title}"` : 'one of the projects'} since this list was read. Nothing was saved; what you entered is kept. Check it, then save again.` };
}

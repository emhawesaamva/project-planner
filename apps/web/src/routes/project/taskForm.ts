// R2-PAGE step 4: the add / edit / delete form of a plan task, after `waitForm.ts`. Pure logic only (no React, no I/O). A task has a name, days
// of work, a milestone of this project and a description; it has no owner, no planned dates and no partial completion (who does it, and when, is in Jira). A done task may
// carry the day it finished (OWN-D86): entered here; marking the last open task done records today (owner 2026-12-30, the server's rule).
import { copyOfStored, membersCut } from '@pp/schema/sent-text';
import { toDisplayHours } from '@pp/engine';
import { cutLine } from '../../components/entry/cutLine.ts';
import { conflictInDialog, entryFailure } from '../../components/entry/failure.ts';
import type { EntryFailure } from '../../components/entry/failure.ts';
import type { DateContext } from '../../components/entry/dateInput.ts';
import { dateFieldText, parseDateField } from '../../components/entry/fieldParse.ts';
import type { FieldParse } from '../../components/entry/fieldParse.ts';
import { TASK_DAYS_MAX, numberText, parseDaysInput } from '../../components/entry/numberInput.ts';
import type { NumberParse } from '../../components/entry/numberInput.ts';
import type { PreviewOp } from '../../components/entry/preview.ts';
import type { TaskBody, TaskPatch } from './entryWrites.ts';
import { milestoneLabel, milestoneOrder } from './project.ts';
import { EPIC_SHAPE } from './projectFields.ts';
import type { ExternalRef, Milestone, Task, UnitContext } from './project.ts';

/** `externalRefs` (OWN-D130) is the text of the "Jira keys" field; it has the wire name so that a refusal at `/externalRefs/...` is said at the field. */
export interface TaskValues extends Record<string, string> { name: string; days: string; milestoneId: string; actualFinish: string; externalRefs: string; description: string }
export type TaskField = keyof TaskValues & string;
export type TaskErrors = Partial<Record<TaskField, string>>;
type Stored = Pick<Task, 'name' | 'effortDays' | 'milestoneId' | 'description' | 'status' | 'actualFinish' | 'externalRefs'>;
type Dates = Pick<DateContext, 'today' | 'fiscalYearStartMonth'>;

/** The server's limit for a name (`TEXT_LIMITS.Name`): a longer one is refused there, so it is refused here first (OWN-D150 h). */
export const TASK_NAME_MAX = 120;
export const EMPTY_TASK: TaskValues = { name: '', days: '', milestoneId: '', actualFinish: '', externalRefs: '', description: '' };

/** The days as the entry text: days, or hours with `h` when the unit toggle is hours (so the text reads the same way it is typed). */
const daysText = (days: number | null, units: UnitContext): string => (days === null ? '' : units.units === 'hours' ? `${numberText(toDisplayHours(days, units.hoursPerDay))}h` : numberText(days));

/** OWN-D86: a finish date belongs to a done task only; the field is off and empty for every other status. */
export const canFinish = (task: Pick<Task, 'status'>): boolean => task.status === 'done';
export const FINISH_HINT = 'The day the work finished. Leave empty if not known.';
export const FINISH_OFF_HINT = 'Available when the task is done.';
/** The server's own words (`task.actual_finish_future`), said before the save. */
export const FINISH_FUTURE = 'Actual finish is in the future.';

export const valuesOf = (task: Stored, units: UnitContext): TaskValues => ({ name: task.name, days: daysText(task.effortDays, units), milestoneId: task.milestoneId ?? '', actualFinish: canFinish(task) ? dateFieldText(task.actualFinish) : '', externalRefs: jiraKeysText(task.externalRefs), description: task.description ?? '' });

// ---- OWN-D130: the Jira keys of a task (`externalRefs` with system `jira`) ----
export const REFS_MAX = 20; // the schema's bound on the whole list (DM-790)
export const JIRA_HINT = 'Such as ABC-123. Separate several with commas.';
/** The references the field shows and changes. A Jira reference whose key holds a separator could not be read back, so it stays out, like another system's. */
const inField = (ref: Pick<ExternalRef, 'system' | 'key'>): boolean => ref.system === 'jira' && !/[,;]/.test(ref.key);
const sameKey = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
const jiraKeysText = (refs: readonly ExternalRef[]): string => refs.filter(inField).map((ref) => ref.key).join(', ');

/** The keys typed, each once, upper-cased like the Epic of a project. A key the task already holds is accepted as it is stored, whatever its shape. */
export function readJiraKeys(text: string, stored: readonly ExternalRef[] = []): { ok: true; value: string[] } | { ok: false; error: string } {
  const held = stored.filter(inField);
  const keys: string[] = [];
  for (const part of text.split(/[,;]/).map((item) => item.trim()).filter((item) => item !== '')) {
    const key = held.find((ref) => sameKey(ref.key, part))?.key ?? part.toUpperCase();
    if (!EPIC_SHAPE.test(key) && !held.some((ref) => ref.key === key)) return { ok: false, error: 'Enter Jira keys such as ABC-123, separated by commas.' };
    if (!keys.some((other) => sameKey(other, key))) keys.push(key);
  }
  if (keys.length + stored.length - held.length > REFS_MAX) return { ok: false, error: `A task can hold at most ${REFS_MAX} references.` };
  return { ok: true, value: keys };
}

/**
 * The whole list as it is sent (a PATCH replaces it): the keys of the field, then every reference the field does not show. `now` is the task as last
 * read: a key it still holds keeps its address and note, a new one has neither.
 */
const storedRefs = (keys: readonly string[], now: readonly ExternalRef[]): NonNullable<TaskBody['externalRefs']> => [
  ...keys.map((key) => now.find((ref) => inField(ref) && sameKey(ref.key, key)) ?? { system: 'jira', key, url: null }),
  ...now.filter((ref) => !inField(ref)),
].map((ref) => ({ system: ref.system, key: ref.key, url: ref.url ?? null, note: ('note' in ref ? ref.note : null) ?? null }));
const refsOf = (keys: readonly string[], now: readonly ExternalRef[]): NonNullable<TaskBody['externalRefs']> => storedRefs(keys, now).map((ref) => copyOfStored(ref)); // OWN-D176: a stored note goes along unseen

const REF_MEMBER: Readonly<Record<string, string>> = { note: 'note on', url: 'address of', key: 'key', system: 'system of' };
/** Owner 2026-12-30: said when a reference that is sent with the list loses characters, which nobody sees in the form; null while the keys are as they were. */
export function taskCut(stored: Stored, values: TaskValues, now: Stored = stored): string | null {
  const keys = readJiraKeys(values.externalRefs, stored.externalRefs);
  if (!keys.ok || keys.value.join(', ') === jiraKeysText(stored.externalRefs)) return null;
  return cutLine(storedRefs(keys.value, now.externalRefs).flatMap((ref) => membersCut(ref).map((member) => `the ${REF_MEMBER[member] ?? 'text of'} ${copyOfStored(ref.key, true)}`)));
}

/** UI-040: `2`, `2d`, `1.5`, `16h` (16 ÷ 7.5 = 2.133 days); `90m` is refused; empty is unsized. */
export const readDays = (text: string, units: UnitContext): NumberParse => parseDaysInput(text, { label: 'Days', hoursPerDay: units.hoursPerDay, units: units.units, max: TASK_DAYS_MAX });

/** P04-AC-16: the picker offers this project's milestones of kind milestone only (never a deadline), in table order, after "No milestone". */
export function milestoneOptions(milestones: readonly Milestone[]): { value: string; label: string }[] {
  return [{ value: '', label: 'No milestone' }, ...milestoneOrder(milestones.filter((m) => m.kind === 'milestone')).map((m) => ({ value: m.id, label: milestoneLabel(m) }))];
}

/**
 * OWN-D86: the finish date of a done task, read like the resolved date of a dependency (OWN-D77): a day typed with no year is the latest one, a day
 * after today is refused, what is stored is always accepted. Empty is "not known". Null when the task is not done: the field is off.
 */
export function readFinish(values: TaskValues, dates: Dates, stored: Pick<Task, 'status' | 'actualFinish'>): FieldParse<string | null> | null {
  if (!canFinish(stored)) return null;
  const read = parseDateField(values.actualFinish, { ...dates, reference: stored.actualFinish, past: true }, true);
  if (!read.ok || read.value === null || read.value === stored.actualFinish || read.value <= dates.today) return read;
  return { ok: false, error: `${FINISH_FUTURE} This reads as ${read.note ?? read.value}.` };
}

export function validateTask(values: TaskValues, units: UnitContext, edit?: { stored: Stored; dates: Dates }): TaskErrors {
  const errors: TaskErrors = {};
  const name = values.name.normalize('NFC').trim();
  if (name === '') errors.name = 'Enter a name.';
  else if ([...name].length > TASK_NAME_MAX) errors.name = `The name can be at most ${TASK_NAME_MAX} characters.`;
  const days = readDays(values.days, units);
  if (!days.ok) errors.days = days.error;
  const keys = readJiraKeys(values.externalRefs, edit?.stored.externalRefs);
  if (!keys.ok) errors.externalRefs = keys.error;
  const finish = edit ? readFinish(values, edit.dates, edit.stored) : null;
  if (finish && !finish.ok) errors.actualFinish = finish.error;
  return errors;
}

/** The wire values of a valid form: the days in days whatever unit was typed, an empty milestone and description as null. References only when a key was typed (OWN-D130). */
export function bodyOf(values: TaskValues, units: UnitContext): TaskBody {
  const days = readDays(values.days, units);
  const description = values.description.trimEnd();
  const keys = readJiraKeys(values.externalRefs);
  return { name: values.name.normalize('NFC').trim(), effortDays: days.ok ? days.value : null, milestoneId: values.milestoneId === '' ? null : values.milestoneId, description: description.trim() === '' ? null : description, ...(keys.ok && keys.value.length > 0 ? { externalRefs: refsOf(keys.value, []) } : {}) };
}

/**
 * Only the fields that differ from the stored task; empty when nothing changed. Unchanged days text is never re-sent (hours round). `now` (OWN-D126):
 * the task as read again after a version conflict. The references are sent as one list, so what the field does not show is taken from there (OWN-D130).
 */
export function changedFields(stored: Stored, values: TaskValues, units: UnitContext, dates: Dates, now: Stored = stored): TaskPatch {
  const next = bodyOf(values, units);
  const patch: TaskPatch = {};
  if (next.name !== stored.name) patch.name = next.name;
  if (values.days.trim() !== daysText(stored.effortDays, units) && next.effortDays !== stored.effortDays) patch.effortDays = next.effortDays;
  if (next.milestoneId !== stored.milestoneId) patch.milestoneId = next.milestoneId;
  if (next.description !== (stored.description ?? null)) patch.description = next.description;
  const keys = readJiraKeys(values.externalRefs, stored.externalRefs);
  if (keys.ok && keys.value.join(', ') !== jiraKeysText(stored.externalRefs)) patch.externalRefs = refsOf(keys.value, now.externalRefs);
  const finish = readFinish(values, dates, stored);
  if (finish?.ok && finish.value !== stored.actualFinish) patch.actualFinish = finish.value;
  return patch;
}

const FIELD_OF_CODE: Record<string, TaskField> = {
  'task.name_required': 'name',
  'task.effort_invalid': 'days',
  'task.milestone_wrong_project': 'milestoneId',
  'task.actual_finish_future': 'actualFinish',
  'task.actual_finish_requires_done': 'actualFinish',
  duplicate_external_ref: 'externalRefs',
};

export function taskFailure(error: unknown, action: 'save' | 'delete'): EntryFailure<TaskField> {
  return conflictInDialog(entryFailure<TaskField>(error, { noun: 'task', action, fieldOfCode: FIELD_OF_CODE, fields: ['name', 'milestoneId', 'actualFinish', 'externalRefs', 'description'] }), action);
}

/** The `changes.preview` operation of the same write. Null when the write cannot move an End date (no days, milestone or finish date is touched: the work of a finished project ended on its latest finish date). */
export function taskPreview(action: { kind: 'add'; projectId: string; body: TaskBody } | { kind: 'edit'; task: Pick<Task, 'id' | 'version'>; patch: TaskPatch } | { kind: 'delete'; task: Pick<Task, 'id' | 'version' | 'effortDays'> }): PreviewOp[] | null {
  if (action.kind === 'add') return action.body.effortDays === null || action.body.effortDays === undefined ? null : [{ op: 'create', entity: 'tasks', data: { projectId: action.projectId, ...action.body } }];
  if (action.kind === 'edit') return 'effortDays' in action.patch || 'milestoneId' in action.patch || 'actualFinish' in action.patch ? [{ op: 'update', entity: 'tasks', id: action.task.id, expectedVersion: action.task.version, data: { ...action.patch } }] : null;
  return action.task.effortDays === null ? null : [{ op: 'delete', entity: 'tasks', id: action.task.id, expectedVersion: action.task.version }];
}

/** OWN-D42, OWN-D45: the words of the task status; the stored value of "In progress" is `in-progress`. */
export const TASK_STATUS = [{ value: 'not-started', label: 'Not started' }, { value: 'in-progress', label: 'In progress' }, { value: 'done', label: 'Done' }] as const;

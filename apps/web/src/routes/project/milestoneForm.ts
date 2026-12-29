// R2-PAGE step 3: the add / edit / delete form of a milestone and of a deadline, after `waitForm.ts`. Pure logic only (no React, no I/O).
// OWN-D37: a milestone has no owner, no date confirmation, no actual date and no resourcing flag, so the form has no field for them.
// OWN-D85: a milestone has a number, its place in the project's order. A new one goes to the end unless another number is typed; the server makes the others move.
import { formatDate } from '../../dates.ts';
import { conflictInDialog, entryFailure } from '../../components/entry/failure.ts';
import type { Again, EntryFailure } from '../../components/entry/failure.ts';
import { dateFieldText, parseDateField } from '../../components/entry/fieldParse.ts';
import type { FieldParse } from '../../components/entry/fieldParse.ts';
import type { DateContext } from '../../components/entry/dateInput.ts';
import type { PreviewOp } from '../../components/entry/preview.ts';
import { ApiError } from '../../api/errors.ts';
import type { MilestoneBody } from './entryWrites.ts';
import type { SideEffect } from './startCarry.ts';
import type { Milestone } from './project.ts';

export type MilestoneKind = 'milestone' | 'deadline';
export interface MilestoneValues extends Record<string, string> { name: string; number: string; date: string; doneWhen: string; deadlineType: string }
export type MilestoneField = keyof MilestoneValues & string;
export type MilestoneErrors = Partial<Record<MilestoneField, string>>;
type Stored = Pick<Milestone, 'name' | 'date' | 'doneWhen' | 'deadlineType'> & Partial<Pick<Milestone, 'status' | 'number'>>;

/** The server's limit for a name (`TEXT_LIMITS.Name`): a longer one is refused there, so it is refused here first (OWN-D150 h). */
export const NAME_MAX = 120;
export const EMPTY_MILESTONE: MilestoneValues = { name: '', number: '', date: '', doneWhen: '', deadlineType: '' };
export const valuesOf = (m: Stored): MilestoneValues => ({ name: m.name, number: m.number == null ? '' : String(m.number), date: dateFieldText(m.date), doneWhen: m.doneWhen ?? '', deadlineType: m.deadlineType ?? '' });

export interface MilestoneRules {
  kind: MilestoneKind;
  /** An event's milestone needs a date (`milestone.date_required`); a work project's can wait ("No date yet"). */
  event: boolean;
  /** The server's today and the fiscal year, for the date grammar. */
  dates: Pick<DateContext, 'today' | 'fiscalYearStartMonth'>;
  /** OWN-D85: how many milestones the project has, deadlines not counted; an added one counts too. */
  count: number;
  /** The stored record on an edit: a relative date counts from its date; a deadline whose type was never set may stay so. */
  stored?: Stored | undefined;
}

/** OWN-D80: whether a stored milestone can go back to calculated: a dated milestone of a work project that is not done. A deadline and an event's milestone always have a date; a done one keeps the day it was finished. */
export const canUnpin = (m: Pick<Milestone, 'kind' | 'date' | 'status'>, event: boolean): boolean => m.kind === 'milestone' && !event && m.date !== null && m.status !== 'done';

/** OWN-D80: a done milestone keeps its date (one that never had one may stay without). */
const keepsDate = (rules: MilestoneRules): boolean => rules.stored?.status === 'done' && rules.stored.date !== null;
const dateRequired = (rules: MilestoneRules): boolean => rules.kind === 'deadline' || rules.event || keepsDate(rules);

/** The date as typed, read with the UI-035 grammar: the day, the reading shown under the field and the warning on a weekend or a holiday (P04-AC-15). */
export function readDate(values: MilestoneValues, rules: MilestoneRules): FieldParse<string | null> {
  return parseDateField(values.date, { ...rules.dates, reference: rules.stored?.date ?? null }, !dateRequired(rules));
}

/** OWN-D85: the highest number the form takes: the project's milestones, and the one being added. */
export const lastNumber = (rules: MilestoneRules): number => rules.count + (rules.stored === undefined ? 1 : 0);
/** The number as typed: digits only, from 1 to `lastNumber`; null for anything else (a sign, a decimal, text, nothing). */
export function readNumber(text: string, rules: MilestoneRules): number | null {
  const number = /^[0-9]+$/.test(text.trim()) ? Number(text.trim()) : 0;
  return number >= 1 && number <= lastNumber(rules) ? number : null;
}

/** The client-side rules, the server's own; an empty object means the form may be sent. */
export function validateMilestone(values: MilestoneValues, rules: MilestoneRules): MilestoneErrors {
  const errors: MilestoneErrors = {};
  const name = values.name.normalize('NFC').trim();
  if (name === '') errors.name = 'Enter a name.';
  else if ([...name].length > NAME_MAX) errors.name = `The name can be at most ${NAME_MAX} characters.`;
  if (rules.kind === 'milestone' && readNumber(values.number, rules) === null) errors.number = `Enter a whole number from 1 to ${lastNumber(rules)}.`;
  const date = readDate(values, rules);
  if (!date.ok) errors.date = date.error === 'Required' ? (rules.kind === 'deadline' ? 'Enter the date of the deadline.' : rules.event ? 'Enter a date: a milestone of an event needs one.' : 'Enter a date: a done milestone keeps its date.') : date.error;
  if (rules.kind === 'deadline' && values.deadlineType === '' && (rules.stored === undefined || rules.stored.deadlineType !== null)) errors.deadlineType = 'Choose hard or soft.';
  return errors;
}

/** The wire values of a valid form. A milestone sends no deadline type (`milestone.deadline_type_on_non_deadline`), and an added one no number when it is the last: the end stays the end when someone else adds one first. */
export function bodyOf(values: MilestoneValues, rules: MilestoneRules): MilestoneBody {
  const date = readDate(values, rules);
  const doneWhen = values.doneWhen.trimEnd();
  const number = rules.kind === 'milestone' ? readNumber(values.number, rules) : null;
  return {
    kind: rules.kind,
    name: values.name.normalize('NFC').trim(),
    date: date.ok ? date.value : null,
    doneWhen: doneWhen.trim() === '' ? null : doneWhen,
    ...(number !== null && !(rules.stored === undefined && number === lastNumber(rules)) ? { number } : {}),
    ...(rules.kind === 'deadline' ? { deadlineType: values.deadlineType === 'hard' || values.deadlineType === 'soft' ? values.deadlineType : null } : {}),
  };
}

/** Only the fields that differ from the stored record; empty when nothing changed. The kind is never sent on an edit. */
export function changedFields(stored: Stored, values: MilestoneValues, rules: MilestoneRules): Partial<MilestoneBody> {
  const next = bodyOf(values, rules);
  const patch: Partial<MilestoneBody> = {};
  if (next.name !== stored.name) patch.name = next.name;
  if (next.number !== undefined && next.number !== stored.number) patch.number = next.number;
  if (next.date !== stored.date) patch.date = next.date;
  if (next.doneWhen !== stored.doneWhen) patch.doneWhen = next.doneWhen;
  if (rules.kind === 'deadline' && next.deadlineType !== stored.deadlineType) patch.deadlineType = next.deadlineType ?? null;
  return patch;
}

const FIELD_OF_CODE: Record<string, MilestoneField> = {
  'milestone.name_required': 'name',
  'milestone.number_required': 'number',
  'milestone.number_duplicate': 'number',
  'milestone.date_required': 'date',
  'milestone.date_invalid': 'date',
  'milestone.deadline_type_on_non_deadline': 'deadlineType',
};

export function milestoneFailure(error: unknown, action: 'save' | 'delete', kind: MilestoneKind = 'milestone', again: Again = action): EntryFailure<MilestoneField> {
  return conflictInDialog(entryFailure<MilestoneField>(error, { noun: kind, action, fieldOfCode: FIELD_OF_CODE, fields: ['name', 'number', 'date', 'doneWhen', 'deadlineType'] }), again);
}

export interface Referenced { taskCount: number; dependencyCount: number; text: string }

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

/**
 * P04-AC-21, UI-721: a delete the server refused because tasks or dependencies name the milestone (422 `milestone.delete_referenced`, `params`
 * `taskCount` and `dependencyCount`): the counts and the sentence of the pre-flight. Null for any other refusal.
 */
export function deleteReferenced(error: unknown): Referenced | null {
  if (!(error instanceof ApiError) || error.status !== 422) return null;
  const found = (error.errors ?? []).find((item) => item.code === 'milestone.delete_referenced');
  if (!found) return null;
  const number = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0);
  const taskCount = number(found.params?.taskCount);
  const dependencyCount = number(found.params?.dependencyCount);
  const parts = [taskCount > 0 ? plural(taskCount, 'task', 'tasks') : null, dependencyCount > 0 ? plural(dependencyCount, 'dependency', 'dependencies') : null].filter((part): part is string => part !== null);
  const one = taskCount + dependencyCount === 1;
  const text = parts.length === 0 ? 'Other records reference this milestone.' : `${parts.join(' and ')} ${one ? 'references' : 'reference'} this milestone.`;
  return { taskCount, dependencyCount, text };
}

/** The `changes.preview` operation of the same write (nothing is written). Null when the write moves nothing: no date and no number is touched. A deleted milestone always asks: the later ones move up. */
export function milestonePreview(action: { kind: 'add'; projectId: string; body: MilestoneBody } | { kind: 'edit'; milestone: Pick<Milestone, 'id' | 'version'>; patch: Partial<MilestoneBody> } | { kind: 'delete'; milestone: Pick<Milestone, 'id' | 'version'>; detach: boolean }): PreviewOp[] | null {
  if (action.kind === 'add') return action.body.date || action.body.number !== undefined ? [{ op: 'create', entity: 'milestones', data: { projectId: action.projectId, ...action.body } }] : null;
  if (action.kind === 'edit') return 'date' in action.patch || 'number' in action.patch ? [{ op: 'update', entity: 'milestones', id: action.milestone.id, expectedVersion: action.milestone.version, data: { ...action.patch } }] : null;
  return [{ op: 'delete', entity: 'milestones', id: action.milestone.id, expectedVersion: action.milestone.version, ...(action.detach ? { detach: true } : {}) }];
}

/** Up to this many milestones that make room are named; more are counted. */
export const SHIFTED_NAMED = 3;
/** OWN-D85: the milestones that made room for a change, from the server's `sideEffects`: '"Design agreed" and "Build done" each move down one'. Down is toward the higher numbers. Empty when none did. */
export function shiftedText(effects: readonly SideEffect[], milestones: readonly Pick<Milestone, 'id' | 'name'>[], tense: 'move' | 'moved'): string {
  const names = new Map(milestones.map((m) => [m.id, m.name] as const));
  const shifts = effects.filter((effect) => effect.entity === 'milestones' && effect.field === 'number' && typeof effect.before === 'number' && typeof effect.after === 'number').sort((a, b) => Number(a.after) - Number(b.after));
  const said = (down: boolean): string | null => {
    const own = shifts.filter((effect) => Number(effect.after) > Number(effect.before) === down);
    if (own.length === 0) return null;
    const quoted = own.map((effect) => `"${names.get(effect.id) ?? 'A milestone'}"`);
    const who = own.length > SHIFTED_NAMED ? `${own.length} milestones each` : own.length === 1 ? String(quoted[0]) : `${quoted.slice(0, -1).join(', ')} and ${String(quoted.at(-1))} each`;
    return `${who} ${tense === 'moved' ? 'moved' : own.length === 1 ? 'moves' : 'move'} ${down ? 'down' : 'up'} one`;
  };
  return [said(true), said(false)].filter((text) => text !== null).join('. ');
}

/** The first sentences of the preview line: what happens to the numbers. `to` is the number typed; `from` the stored one of an edit. */
export function numberSentences(effects: readonly SideEffect[], milestones: readonly Pick<Milestone, 'id' | 'name'>[], change: { to: number; from?: number | null } | null): string[] {
  const own = change === null ? null : change.from == null ? `The new milestone is number ${change.to}` : `Milestone ${change.from} becomes ${change.to}`;
  return [own, shiftedText(effects, milestones, 'move')].filter((text): text is string => text !== null && text !== '');
}

/** R3-UNDO: what the toast of a status write says. OWN-D80: the server dates an undated milestone the day it is marked done (`dateSet`). */
export function milestoneStatusSaid(m: Pick<Milestone, 'kind' | 'name'>, status: 'upcoming' | 'done', dateSet: string | null): { said: string; toastId?: string } {
  if (dateSet !== null) return { said: `Milestone "${m.name}" marked done. Its date is set to ${formatDate(dateSet)}.`, toastId: 'toast-milestone-done' };
  return { said: `${m.kind === 'deadline' ? 'Deadline' : 'Milestone'} "${m.name}" marked ${status}.` };
}
export const MILESTONE_STATUS = [{ value: 'upcoming', label: 'Upcoming' }, { value: 'done', label: 'Done' }] as const;

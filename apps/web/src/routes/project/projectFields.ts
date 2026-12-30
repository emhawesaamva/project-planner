// R2-PAGE step 2: the header facts and the Plan brief as fields edited in place. Pure logic only (no React, no I/O): what each field opens
// with, how its text is read, the one-field patch it sends (`projects.update` with `If-Match`; only the field the planner changed, so the
// server carries the rest: a start date carries milestones and waits, a size carries the remaining days) and the words of a refusal.
import { toDisplayHours } from '@pp/engine';
import { formatDate } from '../../dates.ts';
import { entryFailure } from '../../components/entry/failure.ts';
import type { EntryFailure } from '../../components/entry/failure.ts';
import { dateFieldText, parseDateField } from '../../components/entry/fieldParse.ts';
import type { FieldParse } from '../../components/entry/fieldParse.ts';
import { SCOPE_MAX, numberText, parseDaysInput } from '../../components/entry/numberInput.ts';
import type { PreviewOp } from '../../components/entry/preview.ts';
import { labelOf } from '../../components/labels.ts';
import { effort, effortWords } from './project.ts';
import type { ProjectDoc, UnitContext } from './project.ts';
import type { ProjectPatch } from './entryWrites.ts';

export type ProjectField = 'title' | 'summary' | 'startDate' | 'finishDate' | 'sizeDays' | 'remainingDays' | 'epic' | 'goalIds' | 'groupId' | 'health' | 'healthNote' | 'tags' | 'brief';
export const PROJECT_FIELDS: readonly ProjectField[] = ['title', 'summary', 'startDate', 'finishDate', 'sizeDays', 'remainingDays', 'epic', 'goalIds', 'groupId', 'health', 'healthNote', 'tags', 'brief'];
/** The fields whose change can move an End date: these ask `changes.preview` before the save. */
export const PREVIEWED: readonly ProjectField[] = ['startDate', 'finishDate', 'sizeDays', 'remainingDays'];
/** OWN-D67: an event's finish date is entered; a work project's End date is calculated and never is. */
export const EVENT_ONLY: readonly ProjectField[] = ['finishDate'];
export const END_BEFORE_START = 'End date is before start';

export type ProjectValues = Pick<ProjectDoc, 'id' | 'version' | 'type' | ProjectField>;

export interface FieldContext {
  today: string;
  fiscalYearStartMonth: number;
  units: UnitContext;
  goals: readonly { id: string; name: string }[];
  groups: readonly { id: string; name: string }[];
}

/**
 * OWN-D50: while any task has days the project's Scope and remaining days come from the tasks and cannot be entered. The total of the task
 * days, or null when no task has days (then the two fields can be entered).
 */
export function sizeFromTasks(tasks: readonly { effortDays: number | null }[]): number | null {
  const sized = tasks.filter((task) => task.effortDays !== null);
  if (sized.length === 0) return null;
  return Math.round(sized.reduce((sum, task) => sum + (task.effortDays ?? 0), 0) * 1000) / 1000;
}
export const sizeLockText = (total: number, units: UnitContext): string => `from the tasks: ${effortWords(total, units)}`;

export const EPIC_SHAPE = /^[A-Z][A-Z0-9_]{0,19}-[1-9][0-9]{0,9}$/; // the schema's shape (OWN-D44)
const TAG_SHAPE = /^[a-z0-9][a-z0-9-]*$/;
const HEALTH = ['on-track', 'at-risk', 'off-track'] as const;

const optionalText = (text: string): FieldParse<string | null> => { const value = text.trimEnd(); return { ok: true, value: value.trim() === '' ? null : value }; };

export function parseTitle(text: string): FieldParse<string> {
  const value = text.normalize('NFC').trim();
  return value === '' ? { ok: false, error: 'Enter a title.' } : { ok: true, value };
}

/** One Jira key; lower case is upper-cased as the server does; empty clears it. */
export function parseEpic(text: string): FieldParse<string | null> {
  const value = text.trim().toUpperCase();
  if (value === '') return { ok: true, value: null };
  return EPIC_SHAPE.test(value) ? { ok: true, value } : { ok: false, error: 'An Epic is one Jira key such as KEY-12062.' };
}

/** Tags separated by commas or spaces, lower-cased, each once, in the order typed. */
export function parseTags(text: string): FieldParse<string[]> {
  const tags = [...new Set(text.split(/[,\s]+/).map((tag) => tag.trim().toLowerCase()).filter((tag) => tag !== ''))];
  const bad = tags.find((tag) => !TAG_SHAPE.test(tag) || tag.length > 40);
  if (bad !== undefined) return { ok: false, error: `"${bad}" is not a tag. A tag has letters, digits and dashes only.` };
  if (tags.length > 30) return { ok: false, error: 'A project can have at most 30 tags.' };
  return { ok: true, value: tags };
}

export function parseScope(text: string, units: UnitContext): FieldParse<number | null> {
  const parsed = parseDaysInput(text, { label: 'Scope', hoursPerDay: units.hoursPerDay, units: units.units, max: SCOPE_MAX, aboveZero: true });
  return parsed.ok ? { ok: true, value: parsed.value } : parsed;
}

/** Remaining days: 0 or more and not above the size. Empty means nothing is done yet. */
export function parseRemaining(text: string, units: UnitContext, sizeDays: number | null): FieldParse<number | null> {
  const parsed = parseDaysInput(text, { label: 'Remaining days', hoursPerDay: units.hoursPerDay, units: units.units, max: SCOPE_MAX });
  if (!parsed.ok) return parsed;
  if (parsed.value === null) return { ok: true, value: null };
  if (sizeDays === null) return { ok: false, error: 'Enter the Scope first: remaining days need a size.' };
  if (parsed.value > sizeDays) return { ok: false, error: "Remaining can't be more than the size." };
  return { ok: true, value: parsed.value };
}

const daysText = (days: number | null, units: UnitContext): string => (days === null ? '' : units.units === 'hours' ? `${numberText(toDisplayHours(days, units.hoursPerDay))}h` : numberText(days));
const sameList = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((value, index) => value === b[index]);

export interface FieldSpec {
  field: ProjectField;
  label: string;
  editor: 'text' | 'textarea' | 'markdown' | 'select' | 'checks';
  /** One line in a large editor (the server's type of the field, not the editor's). */
  holds?: 'line';
  options: { value: string; label: string }[];
  width: 'short' | 'normal' | 'wide';
  /** The text the editor opens with. */
  initial: string;
  parse: (text: string) => FieldParse<unknown>;
  same: (value: unknown) => boolean;
  /** The request body: this field only. */
  patch: (value: unknown) => ProjectPatch;
  /** The stored value in words (the button's name, and "It is now …" after a conflict). */
  text: (project: Pick<ProjectValues, ProjectField>) => string;
  preview: boolean;
  /** A date field: the "Choose a date" button sits beside its input (OWN-D67). */
  calendar: boolean;
}

/** Everything the edit host needs for one field of the project. */
export function fieldSpec(field: ProjectField, project: ProjectValues, context: FieldContext): FieldSpec {
  const base = { field, options: [] as { value: string; label: string }[], width: 'normal' as const, preview: PREVIEWED.includes(field), calendar: field === 'startDate' || field === 'finishDate', patch: (value: unknown) => ({ [field]: value }) as ProjectPatch };
  const plain = (value: string | null): string => value ?? '';
  switch (field) {
    case 'title':
      return { ...base, label: 'Title', editor: 'text', width: 'wide', initial: project.title, parse: parseTitle, same: (value) => value === project.title, text: (p) => p.title };
    case 'summary':
      return { ...base, label: 'Summary', editor: 'textarea', holds: 'line', width: 'wide', initial: plain(project.summary), parse: optionalText, same: (value) => value === project.summary, text: (p) => plain(p.summary) };
    case 'startDate':
      return {
        ...base, label: 'Start date', editor: 'text', width: 'short', initial: dateFieldText(project.startDate),
        // an event keeps its dates; a work project's start can be cleared
        parse: (text) => parseDateField(text, { today: context.today, reference: project.startDate, fiscalYearStartMonth: context.fiscalYearStartMonth }, project.type !== 'event'),
        same: (value) => value === project.startDate,
        text: (p) => (p.startDate === null ? 'no start date' : formatDate(p.startDate)),
      };
    case 'finishDate':
      // OWN-D67: the finish of an event, the same grammar as its start (relative entries count from the stored finish). It cannot be cleared
      // (`project.event_dates_required`) and cannot be before the start (`project.dates_inverted`): both are the server's rules, said at once.
      return {
        ...base, label: 'End date', editor: 'text', width: 'short', initial: dateFieldText(project.finishDate),
        parse: (text) => {
          const parsed = parseDateField(text, { today: context.today, reference: project.finishDate, fiscalYearStartMonth: context.fiscalYearStartMonth }, false);
          return parsed.ok && parsed.value !== null && project.startDate !== null && parsed.value < project.startDate ? { ok: false, error: END_BEFORE_START } : parsed;
        },
        same: (value) => value === project.finishDate,
        text: (p) => (p.finishDate === null ? 'no end date' : formatDate(p.finishDate)),
      };
    case 'sizeDays':
      return { ...base, label: 'Scope', editor: 'text', width: 'short', initial: daysText(project.sizeDays, context.units), parse: (text) => parseScope(text, context.units), same: (value) => value === project.sizeDays, text: (p) => (p.sizeDays === null ? 'not sized yet' : effort(p.sizeDays, context.units)) };
    case 'remainingDays':
      return { ...base, label: 'Remaining days', editor: 'text', width: 'short', initial: daysText(project.remainingDays, context.units), parse: (text) => parseRemaining(text, context.units, project.sizeDays), same: (value) => value === project.remainingDays, text: (p) => (p.remainingDays === null ? 'not entered' : effort(p.remainingDays, context.units)) };
    case 'epic':
      return { ...base, label: 'Epic', editor: 'text', width: 'short', initial: plain(project.epic), parse: parseEpic, same: (value) => value === project.epic, text: (p) => plain(p.epic) };
    case 'goalIds': {
      const order = context.goals.map((goal) => goal.id);
      const known = (ids: readonly string[]): string[] => [...ids].sort((a, b) => (order.indexOf(a) < 0 ? order.length : order.indexOf(a)) - (order.indexOf(b) < 0 ? order.length : order.indexOf(b)));
      // a goal the project already has stays on offer (an archived goal can be kept or removed, not added)
      const options = [...context.goals, ...project.goalIds.filter((id) => !order.includes(id)).map((id) => ({ id, name: id }))].map((goal) => ({ value: goal.id, label: goal.name }));
      return {
        ...base, label: 'Goals', editor: 'checks', options, initial: known(project.goalIds).join(','),
        parse: (text) => ({ ok: true, value: known(text === '' ? [] : text.split(',')) }),
        same: (value) => sameList(known(value as string[]), known(project.goalIds)),
        text: (p) => (p.goalIds.length === 0 ? 'no goal' : known(p.goalIds).map((id) => context.goals.find((goal) => goal.id === id)?.name ?? id).join(', ')),
      };
    }
    case 'groupId':
      return {
        ...base, label: 'Group', editor: 'select', options: [{ value: '', label: 'No group' }, ...context.groups.map((group) => ({ value: group.id, label: group.name }))], initial: plain(project.groupId),
        parse: (text) => ({ ok: true, value: text === '' ? null : text }), same: (value) => value === project.groupId,
        text: (p) => (p.groupId === null ? 'No group' : context.groups.find((group) => group.id === p.groupId)?.name ?? 'another group'),
      };
    case 'health':
      return {
        ...base, label: 'Health', editor: 'select', options: HEALTH.map((value) => ({ value, label: labelOf('health', value) })), initial: project.health,
        parse: (text) => ((HEALTH as readonly string[]).includes(text) ? { ok: true, value: text } : { ok: false, error: 'Choose a health.' }), same: (value) => value === project.health,
        text: (p) => labelOf('health', p.health),
      };
    case 'healthNote':
      return { ...base, label: 'Health note', editor: 'markdown', holds: 'line', width: 'wide', initial: plain(project.healthNote), parse: optionalText, same: (value) => value === project.healthNote, text: (p) => plain(p.healthNote) };
    case 'tags':
      return { ...base, label: 'Tags', editor: 'text', initial: project.tags.join(', '), parse: parseTags, same: (value) => sameList(value as string[], project.tags), text: (p) => (p.tags.length === 0 ? 'no tags' : p.tags.join(', ')) };
    default:
      return { ...base, label: 'Plan brief', editor: 'markdown', width: 'wide', initial: plain(project.brief), parse: optionalText, same: (value) => value === project.brief, text: (p) => plain(p.brief) };
  }
}

/** The same one-field change as a `changes.preview` operation (nothing is written). */
export const projectPreview = (project: Pick<ProjectValues, 'id' | 'version'>, patch: ProjectPatch): PreviewOp[] => [{ op: 'update', entity: 'projects', id: project.id, expectedVersion: project.version, data: { ...patch } }];

const FIELD_OF_CODE: Record<string, ProjectField> = {
  'project.title_required': 'title',
  'project.plan_name_duplicate': 'title',
  'project.date_invalid': 'startDate',
  'project.size_from_tasks': 'sizeDays',
  'project.remaining_exceeds_size': 'remainingDays',
  'project.goal_unknown': 'goalIds',
  'project.group_unknown': 'groupId',
};

/** A refused `projects.update` in plain words. `field` is the one being saved: a refusal about it is its message. */
export function projectFailure(error: unknown, field: ProjectField): EntryFailure<ProjectField> {
  const failure = entryFailure<ProjectField>(error, { noun: 'project', action: 'save', fieldOfCode: FIELD_OF_CODE, fields: PROJECT_FIELDS });
  // `project.size_from_tasks` is pinned to Scope; when remaining days were sent it is their message
  const own = failure.fields[field] ?? (failure.message === '' ? Object.values(failure.fields)[0] : undefined);
  return own === undefined ? failure : { ...failure, message: own, fields: {} };
}

/** "It is now …" of a version conflict: the field's value in the document the refusal carried. Null when the document is not usable. */
export function currentFieldText(spec: FieldSpec, current: Record<string, unknown>): string | null {
  if (!(spec.field in current)) return null;
  try {
    return spec.text(current as unknown as Pick<ProjectValues, ProjectField>);
  } catch {
    return null;
  }
}

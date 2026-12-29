// OWN-D111: Settings, Goals, Groups, Calendar windows, Projects and Trash. Pure logic only (no React, no I/O).
import { holidaysIn } from '@pp/engine/internal';
import type { components } from '../../api/generated/schema';
import { ApiError } from '../../api/errors.ts';
import { entryFailure, failureLine } from '../../components/entry/failure.ts';
import type { EntryFailure } from '../../components/entry/failure.ts';
import { dateFieldText, parseDateField } from '../../components/entry/fieldParse.ts';
import type { FieldParse } from '../../components/entry/fieldParse.ts';
import type { DateContext } from '../../components/entry/dateInput.ts';
import type { PreviewData } from '../../components/entry/preview.ts';
import { labelOf } from '../../components/labels.ts';
import { serverText } from '../../dates.ts';
import { PLAN_LIFECYCLES } from '../project/project.ts';
import { GOAL_PALETTE, contrastWithSurface, defaultGoalColor } from '../../styles/tokens.ts';

type Schemas = components['schemas'];
export type Goal = Schemas['GoalsListData'][number];
export type Group = Schemas['GroupsListData'][number];
export type CalendarWindow = Schemas['EventsListData'][number];
export type WindowBody = Pick<Schemas['EventsCreateRequest'], 'name' | 'kind' | 'start' | 'finish' | 'scope' | 'projectIds' | 'description'> & { blocksMilestones: boolean };

// ---- names and texts ----
export const NAME_REQUIRED = 'Enter a name.';
export const parseName = (text: string): FieldParse<string> => (text.trim() === '' ? { ok: false, error: NAME_REQUIRED } : { ok: true, value: text.normalize('NFC').trim() });
/** A text that may be left out: blank is none. */
export const parseText = (text: string): FieldParse<string | null> => ({ ok: true, value: text.trim() === '' ? null : text.trimEnd() });
/** A goal's outcome is never null: blank is the empty text. */
export const parseOutcome = (text: string): FieldParse<string> => ({ ok: true, value: text.trim() === '' ? '' : text.trimEnd() });

// ---- refusals ----
export const KEEP_OR_CANCEL = 'Someone changed this since you opened it. Save again to keep your values, or Cancel to see theirs.';

/** A refused write of a goal, group or calendar window: a taken name is said at the name. */
export function referenceFailure<F extends string>(error: unknown, noun: string, action: 'save' | 'delete', fields: readonly F[]): EntryFailure<F> {
  if (error instanceof ApiError && error.code === 'duplicate') return { message: '', fields: { name: 'This name is already used.' } as Partial<Record<F, string>>, conflict: false, current: null };
  return entryFailure(error, { noun, action, fields });
}
/** The same in a dialog, which keeps its values after a version conflict: what to do next. */
export function dialogFailure<F extends string>(error: unknown, noun: string, action: 'save' | 'delete', fields: readonly F[]): EntryFailure<F> {
  const failure = referenceFailure(error, noun, action, fields);
  return failure.conflict ? { ...failure, message: action === 'save' ? KEEP_OR_CANCEL : 'Someone changed this since you opened it. Delete again to delete it as it is now, or Cancel.' } : failure;
}
/** One line for a write made with one click. */
export function clickFailure(error: unknown, noun: string): string {
  const failure = referenceFailure(error, noun, 'save', []);
  return failure.conflict ? `${failure.message} The page shows the latest version now; try again.` : failureLine(failure);
}

/** The refusal of a delete while projects use the record (409 `in_use`): how many, and up to three of them by key. Null for any other failure. */
export function inUseText(error: unknown, noun: 'goal' | 'group'): string | null {
  if (!(error instanceof ApiError) || error.code !== 'in_use') return null;
  const references = Array.isArray(error.problem?.references) ? error.problem.references as { title?: unknown }[] : [];
  const count = typeof error.problem?.referenceCount === 'number' ? error.problem.referenceCount : references.length;
  if (count === 0) return `This ${noun} is still used, so it was not deleted.`;
  const names = references.slice(0, 3).map((reference) => String(reference.title ?? '')).filter((name) => name !== '');
  const more = count - names.length;
  const list = names.length === 0 ? '' : `: ${names.join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
  return `${count} ${count === 1 ? 'project uses' : 'projects use'} this ${noun}${list}. It was not deleted.`;
}

// ---- goals ----
export const goalOrder = (goals: readonly Goal[]): Goal[] => [...goals].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'en'));

/** UI-919: the first palette colour no goal in use has, else the next one of the cycle. */
export function nextGoalColour(goals: readonly Pick<Goal, 'color' | 'archived'>[]): string {
  const used = new Set(goals.filter((goal) => !goal.archived).map((goal) => goal.color.toLowerCase()));
  return GOAL_PALETTE.find((entry) => !used.has(entry.color.toLowerCase()))?.color ?? defaultGoalColor(goals.length);
}
/** The word a colour is read by: its palette name, or the value itself. */
export const colourName = (color: string): string => GOAL_PALETTE.find((entry) => entry.color.toLowerCase() === color.toLowerCase())?.name ?? color.toLowerCase();
export const isPalette = (color: string): boolean => GOAL_PALETTE.some((entry) => entry.color.toLowerCase() === color.trim().toLowerCase());

export function parseColour(text: string): FieldParse<string> {
  const value = text.trim().replace(/^(?=[0-9a-f]{6}$)/i, '#').toLowerCase();
  return /^#[0-9a-f]{6}$/.test(value) ? { ok: true, value } : { ok: false, error: 'A colour is # and six digits or letters a to f.' };
}
/** UI-919: 3:1 is what a graphic needs. A warning, not a refusal: a goal always has its name beside its colour. */
export function contrastText(color: string): { text: string; low: boolean } | null {
  const parsed = parseColour(color);
  if (!parsed.ok) return null;
  const ratio = Math.floor(contrastWithSurface(parsed.value) * 10) / 10;
  return ratio < 3 ? { text: `Contrast with the page ${ratio}:1. Below 3:1 is hard to see; a darker colour is easier.`, low: true } : { text: `Contrast with the page ${ratio}:1.`, low: false };
}

/** Every goal id with `goalId` at `place` (1 is first), archived goals included: `goals.reorder` takes them all. */
export function movedOrder(goals: readonly Goal[], goalId: string, place: number): string[] {
  const rest = goalOrder(goals).map((goal) => goal.id).filter((id) => id !== goalId);
  return [...rest.slice(0, place - 1), goalId, ...rest.slice(place - 1)];
}
export function parsePlace(text: string, count: number): FieldParse<number> {
  const value = Number(text.trim());
  return /^\d{1,3}$/.test(text.trim()) && value >= 1 && value <= count ? { ok: true, value } : { ok: false, error: `The order is a whole number from 1 to ${count}.` };
}

export interface GoalValues extends Record<string, string> { name: string; outcome: string; color: string }
export function validateGoal(values: GoalValues): Partial<Record<keyof GoalValues & string, string>> {
  const colour = parseColour(values.color);
  return { ...(parseName(values.name).ok ? {} : { name: NAME_REQUIRED }), ...(colour.ok ? {} : { color: colour.error }) };
}

// ---- groups ----
export interface GroupValues extends Record<string, string> { name: string; description: string }
export const validateGroup = (values: GroupValues): Partial<Record<keyof GroupValues & string, string>> => (parseName(values.name).ok ? {} : { name: NAME_REQUIRED });

// ---- calendar windows ----
export const WINDOW_KINDS = ['freeze', 'holiday', 'cycle', 'other'] as const;
/** What the server takes for a new window that does not say (`blocksByDefault` of the schema; a unit test keeps them equal). */
export const warnsByDefault = (kind: string): boolean => kind === 'freeze';

export interface WindowValues extends Record<string, string> { name: string; kind: string; start: string; finish: string; scope: string; projectIds: string; warns: string; description: string }
export type WindowField = keyof WindowValues & string;
export const EMPTY_WINDOW: WindowValues = { name: '', kind: 'freeze', start: '', finish: '', scope: 'all', projectIds: '', warns: 'yes', description: '' };
export const windowValues = (w: CalendarWindow): WindowValues => ({
  name: w.name, kind: w.kind, start: dateFieldText(w.start), finish: dateFieldText(w.finish), scope: w.scope, projectIds: w.projectIds.join(','), warns: w.blocksMilestones ? 'yes' : 'no', description: w.description ?? '',
});
/** A new type brings its own answer to the schedule notes question; it can be changed after. */
export const settleWindow = (next: WindowValues, changed: WindowField): WindowValues => (changed === 'kind' ? { ...next, warns: warnsByDefault(next.kind) ? 'yes' : 'no' } : next);

export type WindowDates = Pick<DateContext, 'today' | 'fiscalYearStartMonth'>;
export function readWindowDate(field: 'start' | 'finish', values: WindowValues, dates: WindowDates, stored?: CalendarWindow): FieldParse<string | null> {
  return parseDateField(values[field], { ...dates, reference: stored?.[field] ?? null }, false);
}
export const LAST_BEFORE_FIRST = 'The last day is before the first day.';
export function validateWindow(values: WindowValues, dates: WindowDates, stored?: CalendarWindow): Partial<Record<WindowField, string>> {
  const errors: Partial<Record<WindowField, string>> = {};
  if (!parseName(values.name).ok) errors.name = NAME_REQUIRED;
  const start = readWindowDate('start', values, dates, stored);
  const finish = readWindowDate('finish', values, dates, stored);
  if (!start.ok) errors.start = start.error;
  if (!finish.ok) errors.finish = finish.error;
  if (start.ok && finish.ok && start.value !== null && finish.value !== null && finish.value < start.value) errors.finish = LAST_BEFORE_FIRST;
  if (values.scope === 'projects' && values.projectIds === '') errors.projectIds = 'Choose at least one project.';
  return errors;
}
/** The whole window as the form holds it; call it only with values `validateWindow` accepts. */
export function windowBody(values: WindowValues, dates: WindowDates, stored?: CalendarWindow): WindowBody {
  const day = (field: 'start' | 'finish'): string => { const read = readWindowDate(field, values, dates, stored); return read.ok && read.value !== null ? read.value : ''; };
  const description = parseText(values.description);
  return {
    name: values.name.normalize('NFC').trim(), kind: values.kind as WindowBody['kind'], start: day('start'), finish: day('finish'), scope: values.scope === 'projects' ? 'projects' : 'all',
    projectIds: values.scope === 'projects' ? values.projectIds.split(',').filter((id) => id !== '') : [], description: description.ok ? description.value : null, blocksMilestones: values.warns === 'yes',
  };
}
/** Only what differs from the window as it was when the form opened. */
export function windowPatch(opened: CalendarWindow, body: WindowBody): Partial<WindowBody> {
  return Object.fromEntries(Object.entries(body).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(opened[key as keyof CalendarWindow]))) as Partial<WindowBody>;
}

const NAMED = 2;
/** What a calendar window change does besides End dates: schedule notes that come or go, and the dependencies that follow its dates. */
export function windowSentences(data: { sideEffects: PreviewData['sideEffects']; impact: { scheduleNotes: Pick<NonNullable<PreviewData['impact']>['scheduleNotes'], 'added' | 'removed'> } | null }): string[] {
  const sentences: string[] = [];
  const { added, removed } = data.impact?.scheduleNotes ?? { added: [], removed: [] };
  const plain = (text: string): string => serverText(text).replace(/\.$/, '');
  if (added.length > NAMED) sentences.push(`${added.length} new schedule notes`);
  else for (const note of added) sentences.push(`New schedule note: ${plain(note.text)}`);
  if (removed.length > 0) sentences.push(`${removed.length} schedule ${removed.length === 1 ? 'note goes' : 'notes go'} away`);
  const dependencies = new Set(data.sideEffects.filter((effect) => effect.entity === 'dependencies').map((effect) => effect.id)).size;
  if (dependencies > 0) sentences.push(`${dependencies} ${dependencies === 1 ? 'dependency changes' : 'dependencies change'} with it`);
  return sentences;
}

/** OWN-D99: the built-in holidays of the server's year and the next, on the days they are observed. */
export const builtInHolidays = (today: string): { date: string; name: string }[] => {
  const year = Number(today.slice(0, 4));
  return Number.isInteger(year) && year > 0 ? [...holidaysIn(year), ...holidaysIn(year + 1)] : [];
};

// ---- projects (OWN-D119) ----
type ListedProject = Schemas['ProjectsListData'][number];
export interface ProjectListRow { id: string; key: string; title: string; lifecycle: string; groupName: string | null; version: number; archived: boolean }
/** By title, then by key; the group by its name, an archived group too. */
export const projectRows = (projects: readonly Pick<ListedProject, 'id' | 'key' | 'title' | 'lifecycle' | 'groupId' | 'version' | 'archived'>[], groups: readonly Pick<Group, 'id' | 'name'>[]): ProjectListRow[] => projects
  .map(({ id, key, title, lifecycle, groupId, version, archived }) => ({ id, key, title, lifecycle, groupName: groups.find((group) => group.id === groupId)?.name ?? null, version, archived }))
  .sort((a, b) => a.title.localeCompare(b.title, 'en') || a.key.localeCompare(b.key, 'en'));

// ---- archived projects (OWN-D148) ----
/** The filter of Settings, Projects: all of them, the ones the application shows, or the archived ones. */
export const PROJECT_SHOW = [{ value: 'all', label: 'All' }, { value: 'app', label: 'In the app' }, { value: 'archived', label: 'Archived' }] as const;
export type ProjectShow = (typeof PROJECT_SHOW)[number]['value'];
export const shownProjects = (rows: readonly ProjectListRow[], show: ProjectShow): ProjectListRow[] => rows.filter((row) => show === 'all' || (show === 'archived') === row.archived);
/** What the list says when the filter leaves nothing, and there are projects. */
export const NONE_SHOWN: Record<ProjectShow, string> = { all: 'No projects yet', app: 'Every project is archived', archived: 'No project is archived' };
export const countShown = (shown: number, all: number, show: ProjectShow): string => (show === 'all' ? `${all} ${all === 1 ? 'project' : 'projects'}` : `${shown} of ${all} ${all === 1 ? 'project' : 'projects'}`);

/** OWN-D178: the toast of an unarchive. A closed project comes back closed, and a closed project is not part of the plan. */
export const unarchivedText = (row: Pick<ProjectListRow, 'title' | 'lifecycle'>): string => `Project "${row.title}" unarchived. ${PLAN_LIFECYCLES.includes(row.lifecycle) ? 'It is back in the plan.' : `It is still ${labelOf('lifecycle', row.lifecycle).toLowerCase()}, so it is not in the plan.`}`;

/** What the Archive dialog says before the server has answered, and whatever it answers. */
export const ARCHIVE_LEAVES = 'It leaves the plan and every screen but this one: Home, Projects, the Roadmap, What if, Quarters, Goals, Load, Team, Dependencies, the search and its own page.';
export const ARCHIVE_WORK = 'Its work no longer counts toward anyone’s load, and its dates and milestones leave the Roadmap, Quarters and the trackers.';
export const ARCHIVE_KEPT = 'Nothing is deleted or changed: the project and what it holds are kept as they are, and an owner can unarchive it here at any time. Nothing in it can be changed while it is archived.';
/** The dependencies of other projects that wait on it, by name (the server's list); null when none does. */
export function archiveWaiting(warnings: readonly { code: string; params?: unknown }[]): string | null {
  const found = warnings.find((warning) => warning.code === 'project.has_dependents');
  if (!found) return null;
  const params = (found.params ?? {}) as { count?: unknown; dependents?: unknown };
  const count = typeof params.count === 'number' ? params.count : 0;
  return `${count} open ${count === 1 ? 'dependency of another project waits' : 'dependencies of other projects wait'} on it: ${String(params.dependents ?? '')}. ${count === 1 ? 'It stays' : 'They stay'} open and unresolved, and will point at a project that is no longer in the plan.`;
}
export const NO_ONE_WAITS = 'No open dependency of another project waits on it.';
/** A refused archive or unarchive of one click, in one line. */
export function archiveFailure(error: unknown, action: 'archive' | 'unarchive'): string {
  if (error instanceof ApiError && error.status === 403) return `Only the owner can ${action} a project.`;
  if (error instanceof ApiError && error.errors?.some((item) => item.code === 'project.plan_name_duplicate')) return 'Another project in the plan now has the same name. Rename that project, then unarchive this one.';
  return clickFailure(error, 'project');
}

// ---- trash ----
export interface TrashRow { id: string; version: number; kind: 'project' | 'person'; name: string; deletedAt: string; /** OWN-D148: a project that was archived when it was deleted comes back archived. */ archived?: boolean }
/** The newest first. */
export const trashOrder = (rows: readonly TrashRow[]): TrashRow[] => [...rows].sort((a, b) => b.deletedAt.localeCompare(a.deletedAt) || a.name.localeCompare(b.name, 'en'));

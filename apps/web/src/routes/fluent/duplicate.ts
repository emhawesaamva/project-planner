// R3-FLUENT (OWN-D138, UI-707): a copy of a project, as one change set of creates. Pure logic only (no React, no I/O).
import { copyOfStored } from '@pp/schema/sent-text';
import { formatDate, serverText } from '../../dates.ts';
import { ApiError } from '../../api/errors.ts';
import type { EntryFailure } from '../../components/entry/failure.ts';
import { BEYOND_HORIZON, endDateSentence } from '../../components/entry/preview.ts';
import type { PreviewData, PreviewOp } from '../../components/entry/preview.ts';
import type { ProjectBundle } from '../project/queries.ts';
import { loadSentence } from '../project/statusInfo.ts';
import { NEW_VALUES, TITLE_MAX, keyFromTitle, newFailure, previewRefusal, validateNew } from '../projects/newProjectForm.ts';
import { freeKey } from '../split/split.ts';
import { MAX_OPERATIONS, count, cutText } from './changes.ts';

export interface CopyValues extends Record<string, string> { title: string; key: string; /** `yes` once the key was typed: it then no longer follows the title. */ keyTyped: string }
export type CopySource = Pick<ProjectBundle, 'project' | 'milestones' | 'tasks' | 'waits' | 'assignments' | 'dependencies'>;
const SUFFIX = ' (copy)';

/** `taken` (OWN-D170): the keys no new project can have; the key proposed is the next free one. */
export function copyValues(title: string, taken: ReadonlySet<string> = new Set()): CopyValues {
  const name = `${[...copyOfStored(title, true)].slice(0, TITLE_MAX - SUFFIX.length).join('').trimEnd()}${SUFFIX}`;
  return { title: name, key: freeKey(keyFromTitle(name), taken), keyTyped: '' };
}

export function validateCopy(values: CopyValues): Partial<Record<'title' | 'key', string>> {
  const { title, key } = validateNew({ ...NEW_VALUES, title: values.title, key: values.key }, { today: '', fiscalYearStartMonth: 1 });
  return { ...(title === undefined ? {} : { title }), ...(key === undefined ? {} : { key }) };
}

/** The records the copy gets. A done milestone and a deadline stay behind; one person is listed once (an older plan may hold two rows of one, OWN-D128). */
function parts(source: CopySource) {
  const milestones = source.milestones.filter((m) => m.kind === 'milestone' && m.status !== 'done').sort((a, b) => (a.number ?? 0) - (b.number ?? 0));
  const assignments = source.assignments.filter((row, at) => source.assignments.findIndex((other) => other.personId === row.personId) === at);
  return { milestones, assignments, tasks: source.tasks, waits: source.waits };
}

/**
 * The creates, the project first. What is left out is left out on purpose: the Epic and every other reference (they point at real tickets of the original), the
 * attachments, the closure, health and its note, the status (a new project is Proposed), the finish dates of tasks, the rank, the name used in the plan (two
 * projects cannot share one) and the remaining days (the copy has all its work ahead). `archivedGoals`: a new project cannot take an archived goal.
 * Every text that is copied goes through `copyOfStored` (OWN-D176): an old one may hold characters that nobody sees and the server refuses.
 */
export function copyOperations(source: CopySource, values: CopyValues, archivedGoals: ReadonlySet<string>): PreviewOp[] {
  const typed = { title: values.title.normalize('NFC').trim(), key: values.key.trim() }; // judged by the server, not changed here
  return storedCreates(source, archivedGoals).map((operation, at) => (operation.op === 'create' ? { ...operation, data: { ...(at === 0 ? typed : {}), ...copyOfStored(operation.data) } } : operation));
}

/** Owner 2026-12-30: which of the copied texts lose characters, for the dialog; null when none does. */
export const copyCut = (source: CopySource, archivedGoals: ReadonlySet<string>): string | null => cutText(storedCreates(source, archivedGoals), source.project.title);

/** The creates with the texts as they are stored; the title and the key of the copy are typed. */
function storedCreates(source: CopySource, archivedGoals: ReadonlySet<string>): PreviewOp[] {
  const { project } = source;
  const { milestones, assignments, tasks, waits } = parts(source);
  const own = { projectId: '@copy' };
  const temp = new Map(milestones.map((m, at) => [m.id, `m${at + 1}`] as const));
  const sized = tasks.some((task) => task.effortDays !== null); // OWN-D50: the size is then the sum of the tasks, and an entered one is refused
  const goalIds = project.goalIds.filter((id) => !archivedGoals.has(id));
  const data: Record<string, unknown> = {
    type: project.type,
    ...(project.summary === null ? {} : { summary: project.summary }), ...(project.brief === null ? {} : { brief: project.brief }),
    ...(project.groupId === null ? {} : { groupId: project.groupId }), ...(goalIds.length === 0 ? {} : { goalIds }), ...(project.tags.length === 0 ? {} : { tags: project.tags }),
    ...(project.startDate === null ? {} : { startDate: project.startDate }), ...(project.type !== 'event' || project.finishDate === null ? {} : { finishDate: project.finishDate }),
    ...(project.sizeDays === null || sized ? {} : { sizeDays: project.sizeDays }),
    // a copy of a restricted project is restricted to the same people: it holds the same text
    ...(project.visibility === 'normal' ? {} : { visibility: project.visibility, restrictedTo: project.restrictedTo ?? [] }),
  };
  return [
    { op: 'create', entity: 'projects', tempId: 'copy', data },
    ...milestones.map((m, at): PreviewOp => ({
      op: 'create', entity: 'milestones', tempId: `m${at + 1}`,
      data: { ...own, name: m.name, ...(m.date === null ? {} : { date: m.date }), ...(m.doneWhen === null ? {} : { doneWhen: m.doneWhen }) },
    })),
    ...tasks.map((task): PreviewOp => {
      const milestone = task.milestoneId === null ? undefined : temp.get(task.milestoneId);
      return {
        op: 'create', entity: 'tasks',
        data: { ...own, name: task.name, ...(task.effortDays === null ? {} : { effortDays: task.effortDays }), ...(task.description === null ? {} : { description: task.description }), ...(milestone === undefined ? {} : { milestoneId: `@${milestone}` }) },
      };
    }),
    ...assignments.map((row): PreviewOp => ({ op: 'create', entity: 'assignments', data: { ...own, personId: row.personId, allocationPercent: row.allocationPercent, ...(row.role === null ? {} : { role: row.role }) } })),
    ...waits.map((wait): PreviewOp => ({ op: 'create', entity: 'waits', data: { ...own, name: wait.name, startDate: wait.startDate, days: wait.days, ...(wait.description === null ? {} : { description: wait.description }) } })),
  ];
}

export const tooMany = (operations: readonly PreviewOp[]): string | null => (operations.length > MAX_OPERATIONS ? `This project has ${operations.length - 1} records to copy; one change holds at most ${MAX_OPERATIONS}. It cannot be duplicated here.` : null);

const joined = (items: readonly string[]): string => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1) ?? ''}`);

/** What the dialog says before anything is typed: what is copied, and what is not. */
export function copyLines(source: CopySource, archivedGoals: ReadonlySet<string>): string[] {
  const { milestones, assignments, tasks, waits } = parts(source);
  const copied = [
    ...(milestones.length > 0 ? [count(milestones.length, 'open milestone')] : []), ...(tasks.length > 0 ? [`${count(tasks.length, 'task')} (Not started)`] : []),
    ...(assignments.length > 0 ? [`${count(assignments.length, 'person', 'people')} with ${assignments.length === 1 ? 'the allocation' : 'their allocations'}`] : []), ...(waits.length > 0 ? [count(waits.length, 'wait')] : []),
  ];
  const done = source.milestones.filter((m) => m.kind === 'milestone' && m.status === 'done').length;
  const deadlines = source.milestones.filter((m) => m.kind === 'deadline').length;
  const goals = source.project.goalIds.filter((id) => archivedGoals.has(id)).length;
  const left = [
    ...(done > 0 ? [count(done, 'done milestone')] : []), ...(deadlines > 0 ? [count(deadlines, 'deadline')] : []), ...(source.dependencies.length > 0 ? [count(source.dependencies.length, 'dependency', 'dependencies')] : []),
    ...(goals > 0 ? [count(goals, 'archived goal')] : []), 'the Epic and Jira keys', 'attachments', 'the health note', 'the status',
  ];
  return [
    `Copied: ${joined(['the Scope, group, goals, tags, summary and Plan brief', ...copied])}.`,
    'Dates stay as they are. Use Shift dates on the copy to move them.',
    `Not copied: ${joined(left)}.`,
    ...(source.project.visibility === 'normal' ? [] : ['The project is restricted, so its copy is restricted to the same people.']),
  ];
}

/** What the server's dry run says: the copy's own End date when it can have one, other End dates, and the load. */
export function copyResult(preview: Pick<PreviewData, 'idMap'> & { impact: { finishChanges: readonly { projectId: string; projectKey: string; before: string | null; after: string | null; hadSchedule?: boolean; hasSchedule?: boolean }[]; scheduleNotes?: { added: readonly { code: string; projectId: string | null }[] }; load: { changedCells: Parameters<typeof loadSentence>[0] } } | null }, source: CopySource): string[] {
  if (preview.impact === null) return [];
  const id = preview.idMap.copy;
  const day = (date: string | null): string => (date === null ? 'none' : formatDate(date));
  const { project } = source;
  const schedulable = project.type === 'event' || (project.startDate !== null && (project.sizeDays !== null || source.tasks.some((task) => task.effortDays !== null)) && source.assignments.some((row) => (row.allocationPercent ?? 0) > 0));
  const own = preview.impact.finishChanges.find((change) => change.projectId === id);
  const scheduled = own?.hasSchedule ?? schedulable; // OWN-D169: the server's word
  // OWN-D174: a new project that ends beyond the horizon has no day before or after, so `finishChanges` does not list it; the server's note says it
  const beyond = (preview.impact.scheduleNotes?.added ?? []).some((note) => note.code === 'finish.beyond_horizon' && note.projectId === id);
  const others = preview.impact.finishChanges.filter((change) => change.projectId !== id).map((change) => endDateSentence(change, change.projectKey)).filter((text) => text !== null);
  return [
    // the engine gives a project with no schedule a stand-in finish: it is never shown as an End date
    beyond ? `The copy's End date is ${BEYOND_HORIZON}.`
      : scheduled && own ? `The copy's End date: ${day(own.after)}.` : 'The copy has no End date yet: that is worked out once it has a start date, a Scope and people.',
    ...others.map((text) => `${text}.`),
    loadSentence(preview.impact.load.changedCells),
  ];
}

export type CopyField = 'title' | 'key';
/** What the server refused: the title or the key of the new project beside its field, anything else as a line, so that no refusal is without words. */
function refused(errors: PreviewData['errors']): EntryFailure<CopyField> {
  const own = errors.filter((error) => error.path.startsWith('/operations/0/'));
  const rest = errors.filter((error) => !own.includes(error));
  const pinned = previewRefusal({ valid: false, errors: own });
  const { title, key, ...others } = pinned?.fields ?? {}; // the form has no field for the others
  const lines = [...new Set([pinned?.message ?? '', ...Object.values(others), ...rest.map((error) => serverText(error.message))])].filter((line) => line !== '');
  return { message: lines.join(' '), fields: { ...(title === undefined ? {} : { title }), ...(key === undefined ? {} : { key }) }, conflict: false, current: null };
}

/** The refusals the dry run found; null when the server would accept the copy. */
export const copyRefusal = (preview: Pick<PreviewData, 'valid' | 'errors'>): EntryFailure<CopyField> | null => (preview.valid ? null : refused(preview.errors));

/** The refusal of the save, in the same words. */
export function copyFailure(error: unknown): EntryFailure<CopyField> {
  if (error instanceof ApiError && (error.status === 409 || error.status === 422) && (error.errors ?? []).length > 0) return refused(error.errors as PreviewData['errors']);
  const { message, conflict, current } = newFailure(error);
  return { message, fields: {}, conflict, current };
}

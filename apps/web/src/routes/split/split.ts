// R4-SPLIT (OWN-D152, OWN-D155, OWN-D157, UI-710): split a project in two. The items that go are ticked (milestones, deadlines and tasks; no date). The
// original keeps its key, title, Epic and history; the new project gets a new key, the same group, goals and tags, a start date that is typed, and the
// people that stay ticked. A milestone, a task, an assignment and a dependency cannot change project (`projectId` is immutable), so a split is ONE change
// set that creates the moved records anew in the new project and deletes the originals. Pure logic only (no React, no I/O): the operations and the words.
// What the split does to the End dates and to the load is the server's dry run of the same operations, never worked out here.
import { copyOfStored } from '@pp/schema/sent-text';
import { formatDate, serverText } from '../../dates.ts';
import { DATE_REQUIRED } from '../../components/entry/dateInput.ts';
import type { EntryFailure } from '../../components/entry/failure.ts';
import type { FieldParse } from '../../components/entry/fieldParse.ts';
import { endDateSentence, workEndSentences } from '../../components/entry/preview.ts';
import type { PreviewData, PreviewOp, WorkEndChange } from '../../components/entry/preview.ts';
import { MAX_OPERATIONS, count, cutText } from '../fluent/changes.ts';
import { allocationText } from '../project/assignmentForm.ts';
import { effort, milestoneLabel, milestoneOrder } from '../project/project.ts';
import type { Assignment, Dependency, ExternalRef, Milestone, Schedule, Task, UnitContext } from '../project/project.ts';
import type { ProjectBundle } from '../project/queries.ts';
import { loadSentence } from '../project/statusInfo.ts';
import { KEY_MAX, NEW_VALUES, TITLE_MAX, keyFromTitle, previewRefusal, readNewDate, validateNew } from '../projects/newProjectForm.ts';

/** `moved`: the ids of the ticked milestones, deadlines and tasks; `people`: the ids of the ticked people; both as comma lists (a form holds texts). */
export interface SplitValues extends Record<string, string> { title: string; key: string; keyTyped: string; startDate: string; moved: string; people: string }
export type SplitField = 'title' | 'key' | 'startDate' | 'moved' | 'people';
export type SplitSource = Pick<ProjectBundle, 'project' | 'milestones' | 'tasks' | 'assignments' | 'dependencies' | 'people'>;
/** A dependency that names a milestone of this project as its target: another project's, as `dependencies.query?targetProjectId` lists it. */
export interface Incoming { id: string; version: number; title: string; projectId: string; project: string | null; target: { projectId: string; milestoneId: string } }
interface Dates { today: string; fiscalYearStartMonth: number }
/** A milestone as the API sends it: the page's type leaves the note of the date out. */
type Stored = Milestone & { dateNote?: string | null };

const SUFFIX = ' (part 2)';
const ids = (text: string): string[] => text.split(',').filter((id) => id !== '');
const list = (set: Iterable<string>): string => [...set].join(',');
/** One row per person: an older plan may hold one person twice on a project (OWN-D128). */
export const peopleRows = (source: Pick<SplitSource, 'assignments'>): Assignment[] => source.assignments.filter((row, at) => source.assignments.findIndex((other) => other.personId === row.personId) === at);

/**
 * OWN-D166: the key as proposed, or the next one that no project has, in Trash or out of it (`taken`): a split that was undone leaves its project in Trash with its key. The
 * number at the end counts on ("alpha-part-3"); a key without one gets one.
 */
export function freeKey(key: string, taken: ReadonlySet<string>): string {
  if (key === '' || !taken.has(key)) return key;
  const found = /^(.*?)-(\d{1,6})$/.exec(key);
  const stem = found?.[1] ?? key;
  for (let n = found ? Number(found[2]) + 1 : 2; ; n += 1) {
    const end = `-${n}`;
    const next = `${stem.slice(0, KEY_MAX - end.length).replace(/-$/, '')}${end}`;
    if (!taken.has(next)) return next;
  }
}

/** What the dialog opens with: the title "<title> (part 2)", the key that follows it (the next free one), no start date, nothing ticked, everyone ticked. */
export function splitValues(source: SplitSource, taken: ReadonlySet<string> = new Set()): SplitValues {
  const title = `${[...copyOfStored(source.project.title, true)].slice(0, TITLE_MAX - SUFFIX.length).join('').trimEnd()}${SUFFIX}`;
  return { title, key: freeKey(keyFromTitle(title), taken), keyTyped: '', startDate: '', moved: '', people: list(peopleRows(source).map((row) => row.personId)) };
}

export const readStart = (values: SplitValues, dates: Dates): FieldParse<string | null> => readNewDate('startDate', { ...NEW_VALUES, startDate: values.startDate }, dates);

/**
 * What goes to the new project. A ticked milestone takes its tasks with it (a task cannot lead to a milestone of another project); a ticked task whose
 * milestone stays goes without it (`loose`). Deadlines are ticked one by one. Ids that the project no longer has are ignored.
 */
export function movedItems(source: Pick<SplitSource, 'milestones' | 'tasks'>, moved: string): { milestones: Stored[]; tasks: Task[]; loose: Task[] } {
  const ticked = new Set(ids(moved));
  const milestones = milestoneOrder(source.milestones.filter((m) => ticked.has(m.id)));
  const going = new Set(milestones.map((m) => m.id));
  const tasks = source.tasks.filter((task) => ticked.has(task.id) || (task.milestoneId !== null && going.has(task.milestoneId)));
  return { milestones, tasks, loose: tasks.filter((task) => task.milestoneId !== null && !going.has(task.milestoneId)) };
}

/** A tick or an untick. A milestone ticks and unticks the tasks that lead to it with it. */
export function tick(source: Pick<SplitSource, 'milestones' | 'tasks'>, moved: string, id: string, on: boolean): string {
  const next = new Set(ids(moved));
  const own = source.milestones.some((m) => m.id === id) ? source.tasks.filter((task) => task.milestoneId === id).map((task) => task.id) : [];
  for (const one of [id, ...own]) { if (on) next.add(one); else next.delete(one); }
  return list(next);
}

export function validateSplit(values: SplitValues, dates: Dates, source: Pick<SplitSource, 'milestones' | 'tasks'>): Partial<Record<SplitField, string>> {
  const { title, key, startDate } = validateNew({ ...NEW_VALUES, title: values.title, key: values.key, startDate: values.startDate }, dates);
  const start = readStart(values, dates);
  const going = movedItems(source, values.moved);
  return {
    ...(title === undefined ? {} : { title }), ...(key === undefined ? {} : { key }),
    ...(startDate !== undefined ? { startDate } : start.ok && start.value === null ? { startDate: DATE_REQUIRED } : {}),
    ...(going.milestones.length + going.tasks.length === 0 ? { moved: 'Tick at least one milestone, deadline or task to move.' } : {}),
  };
}

/** What an operation is about, so that a refusal of the server can be said at the item (`/operations/N`). */
export type OpSubject = { kind: 'project' } | { kind: 'item' | 'person' | 'dependency' | 'incoming'; id: string };

export interface SplitPlan {
  operations: PreviewOp[];
  /** By operation index. */
  subjects: OpSubject[];
  milestones: Stored[];
  tasks: Task[];
  /** Moved tasks whose milestone stays: they lead to no milestone in the new project. */
  loose: Task[];
  people: Assignment[];
  /** The original's dependencies that are for a moved milestone: they go with it. */
  dependencies: Dependency[];
  /** Dependencies that name a moved milestone as their target: they are pointed at the new record. */
  repointed: Incoming[];
  /** OWN-D166: the dependencies that would go with a moved milestone and whose target the server hides. With one of them there is nothing to send (`operations` is empty). */
  blocked: Dependency[];
  /** OWN-D172: the same for those resolved on a day after today, stored before OWN-D162: the server takes no such day on a new record. */
  late: Dependency[];
  /** How many archived goals of the original are not given to the new project: the server takes none that is newly added. */
  archivedGoals: number;
  /** Owner 2026-12-30: which of the texts that go lose characters (`cutText`); null when none does. */
  cut: string | null;
}

/** What the server hides of a target: it sends `{ archived: true }` or `{ restricted: true }` with no ids, and for a project dependency a title that stands for the real one (OWN-D148, API-070). */
const hidden = (target: Dependency['target']): 'archived' | 'restricted' | null => (target === null ? null : target.archived === true ? 'archived' : typeof target.projectId === 'string' ? null : 'restricted');

/** OWN-D166: why the split cannot be made, by the milestone whose dependency holds it: a record is created anew from what was read, so what is hidden would be lost. */
export function blockedItems(plan: Pick<SplitPlan, 'blocked' | 'late'>): Map<string, string[]> {
  const lines = new Map<string, string[]>();
  const say = (id: string, text: string): void => { if (!(lines.get(id) ?? []).includes(text)) lines.set(id, [...(lines.get(id) ?? []), text]); };
  for (const { title, target, milestoneId } of plan.blocked) {
    const archived = hidden(target) === 'archived';
    const text = `Its dependency "${title}" waits on ${archived ? 'an archived project' : 'a project you may not see'}. What it waits on is hidden, so it cannot be moved without losing it. ${archived ? 'Unarchive that project first (an owner can, in Settings, under Projects), or untick this milestone.' : 'Untick this milestone.'}`;
    say(milestoneId ?? '', text);
  }
  for (const { title, resolvedOn, milestoneId } of plan.late) {
    say(milestoneId ?? '', `Its dependency "${title}" is resolved on ${formatDate(resolvedOn ?? '')}, a day after today. The server takes no such day on the new record that a split makes. Correct the resolved date first (Edit, under Dependencies on this page), or untick this milestone.`);
  }
  return lines;
}

const refs = (items: readonly ExternalRef[]): ExternalRef[] => items.map((ref) => ({ system: ref.system, key: ref.key, url: ref.url, note: ref.note ?? null }));

/**
 * The one change set, in this order: the new project; its milestones (in the original's order, then the deadlines), tasks (in the original's order) and
 * people; the dependencies of moved milestones, created anew; the dependencies of other projects that name a moved milestone, pointed at the new one;
 * then the deletes: dependencies, tasks, milestones (a milestone that is still referenced cannot be deleted). Everything a record holds goes with it: a done
 * item stays done with its dates, Jira keys stay. Not copied to the new project: the Epic, the summary and the Plan brief, the entered size, the waits, the
 * attachments, the health and its note: they are the original's.
 */
export function splitPlan(source: SplitSource, incoming: readonly Incoming[], values: SplitValues, dates: Dates, archivedGoals: ReadonlySet<string>): SplitPlan {
  const { project } = source;
  const { milestones, tasks, loose } = movedItems(source, values.moved);
  const start = readStart(values, dates);
  const temp = new Map(milestones.map((m, at) => [m.id, `m${at + 1}`] as const));
  const ticked = new Set(ids(values.people));
  const people = peopleRows(source).filter((row) => ticked.has(row.personId));
  const dependencies = source.dependencies.filter((dependency) => dependency.milestoneId !== null && temp.has(dependency.milestoneId));
  const blocked = dependencies.filter((dependency) => hidden(dependency.target) !== null);
  const late = dependencies.filter((dependency) => dependency.resolvedOn !== null && dependency.resolvedOn > dates.today);
  const goingDeps = new Set(dependencies.map((dependency) => dependency.id));
  // a dependency that names a moved milestone as its target and does not move itself; the original's own are among them only in an older plan
  const repointed = incoming.filter((dependency) => temp.has(dependency.target.milestoneId) && !goingDeps.has(dependency.id));
  const own = { projectId: '@new' };
  const goalIds = project.goalIds.filter((id) => !archivedGoals.has(id));
  const operations: PreviewOp[] = [];
  const subjects: OpSubject[] = [];
  const said = { milestones, tasks, loose, people, dependencies, repointed, blocked, late, archivedGoals: project.goalIds.length - goalIds.length };
  if (blocked.length + late.length > 0) return { operations, subjects, ...said, cut: null }; // OWN-D166: nothing that was read hidden is ever written back; OWN-D172: nor is a day left out
  // OWN-D176: every text a record takes along goes through `copyOfStored`: an old one may hold characters that nobody sees and the server refuses on a new record
  const stored: PreviewOp[] = [];
  const add = (operation: PreviewOp, subject: OpSubject): void => { if (operation.op === 'create' && operation.entity !== 'projects') stored.push(operation); operations.push(operation.op === 'create' && operation.entity !== 'projects' ? { ...operation, data: copyOfStored(operation.data) } : operation); subjects.push(subject); };
  add({
    op: 'create', entity: 'projects', tempId: 'new',
    data: {
      title: values.title.normalize('NFC').trim(), key: values.key.trim(), type: 'work', lifecycle: project.lifecycle,
      ...(start.ok && start.value !== null ? { startDate: start.value } : {}),
      ...(project.groupId === null ? {} : { groupId: project.groupId }), ...(goalIds.length === 0 ? {} : { goalIds }), ...(project.tags.length === 0 ? {} : { tags: project.tags }),
      // the new project holds text of a restricted one, so it is restricted to the same people
      ...(project.visibility === 'normal' ? {} : { visibility: project.visibility, restrictedTo: project.restrictedTo ?? [] }),
    },
  }, { kind: 'project' });
  for (const m of milestones) {
    add({
      op: 'create', entity: 'milestones', tempId: temp.get(m.id) as string,
      data: {
        ...own, name: m.name, ...(m.kind === 'deadline' ? { kind: 'deadline', deadlineType: m.deadlineType } : {}), ...(m.date === null ? {} : { date: m.date }),
        ...(m.dateNote ? { dateNote: m.dateNote } : {}), ...(m.doneWhen === null ? {} : { doneWhen: m.doneWhen }), ...(m.status === 'done' ? { status: 'done' } : {}),
        ...(m.externalRefs.length === 0 ? {} : { externalRefs: refs(m.externalRefs) }),
      },
    }, { kind: 'item', id: m.id });
  }
  for (const task of tasks) {
    const milestone = task.milestoneId === null ? undefined : temp.get(task.milestoneId);
    add({
      op: 'create', entity: 'tasks',
      data: {
        ...own, name: task.name, ...(task.effortDays === null ? {} : { effortDays: task.effortDays }), ...(task.description === null ? {} : { description: task.description }),
        ...(milestone === undefined ? {} : { milestoneId: `@${milestone}` }), ...(task.status === 'not-started' ? {} : { status: task.status }), ...(task.actualFinish === null ? {} : { actualFinish: task.actualFinish }),
        ...(task.externalRefs.length === 0 ? {} : { externalRefs: refs(task.externalRefs) }),
      },
    }, { kind: 'item', id: task.id });
  }
  for (const row of people) add({ op: 'create', entity: 'assignments', data: { ...own, personId: row.personId, allocationPercent: row.allocationPercent, ...(row.role === null ? {} : { role: row.role }) } }, { kind: 'person', id: row.personId });
  const targetOf = (target: { projectId: string; milestoneId?: string | null }): Record<string, unknown> => {
    const moved = target.milestoneId ? temp.get(target.milestoneId) : undefined;
    return moved === undefined ? { projectId: target.projectId, milestoneId: target.milestoneId ?? null } : { projectId: '@new', milestoneId: `@${moved}` };
  };
  for (const d of dependencies) {
    add({
      op: 'create', entity: 'dependencies',
      data: {
        ...own, milestoneId: `@${temp.get(d.milestoneId ?? '') ?? ''}`, type: d.type, title: d.title,
        ...(d.target === null ? {} : { target: targetOf(d.target) }), ...(d.eventId === null ? {} : { eventId: d.eventId }),
        ...(d.ownerId === null ? {} : { ownerId: d.ownerId }), ...(d.ownerText === null ? {} : { ownerText: d.ownerText }), ...(d.needBy === null ? {} : { needBy: d.needBy }),
        ...(d.window === null || d.window === undefined ? {} : { window: d.window }), ...(d.whenNote === null ? {} : { whenNote: d.whenNote }),
        ...(d.status === 'open' ? {} : { status: d.status }), ...(d.resolvedOn === null ? {} : { resolvedOn: d.resolvedOn }),
      },
    }, { kind: 'dependency', id: d.id });
  }
  for (const d of repointed) add({ op: 'update', entity: 'dependencies', id: d.id, expectedVersion: d.version, data: { target: targetOf(d.target) } }, { kind: 'incoming', id: d.id });
  for (const d of dependencies) add({ op: 'delete', entity: 'dependencies', id: d.id, expectedVersion: d.version }, { kind: 'dependency', id: d.id });
  for (const task of tasks) add({ op: 'delete', entity: 'tasks', id: task.id, expectedVersion: task.version }, { kind: 'item', id: task.id });
  for (const m of milestones) add({ op: 'delete', entity: 'milestones', id: m.id, expectedVersion: m.version }, { kind: 'item', id: m.id });
  return { operations, subjects, ...said, cut: cutText(stored, project.title) };
}

/** API-140: a change set takes 500 operations. A split that needs more is refused here, with its count. */
export const tooMany = (operations: readonly PreviewOp[]): string | null => (operations.length > MAX_OPERATIONS
  ? `This split needs ${operations.length} changes at once; one change holds at most ${MAX_OPERATIONS}, so nothing is split. Untick items until it fits: what stays can be split off again afterwards.`
  : null);

// ---- the words ---------------------------------------------------------------------------------------------------------

const sum = (tasks: readonly Task[]): number | null => {
  const sized = tasks.flatMap((task) => (task.effortDays === null ? [] : [task.effortDays]));
  return sized.length === 0 ? null : Math.round(sized.reduce((total, days) => total + days, 0) * 1000) / 1000;
};

/**
 * The Scope of each project afterwards (OWN-D50: the sum of the task days when a task has days, else the size that was entered). The entered size stays
 * with the original: no part of it is given to the new project.
 */
export function scopeLines(source: SplitSource, plan: Pick<SplitPlan, 'tasks'>, units: UnitContext, title: string): { original: string; made: string } {
  const going = new Set(plan.tasks.map((task) => task.id));
  const staying = source.tasks.filter((task) => !going.has(task.id));
  const before = sum(source.tasks);
  const stay = sum(staying);
  const go = sum(plan.tasks);
  const name = `"${source.project.title}"`;
  const size = source.project.sizeDays;
  const original = before === null
    ? (size === null ? `${name} has no Scope, as now.` : `${name} keeps its entered Scope of ${effort(size, units)}: no task has days, so nothing is taken off it.`)
    : stay === null
      ? `${name} has no Scope left: none of the ${count(staying.length, 'task')} that ${staying.length === 1 ? 'stays' : 'stay'} has days (now ${effort(before, units)}). It has no End date until it has a Scope.`
      : `${name}: Scope ${effort(stay, units)}, the days of its ${count(staying.length, 'task')} that ${staying.length === 1 ? 'stays' : 'stay'} (now ${effort(before, units)}).`;
  const made = go === null
    ? `"${title}" has no Scope yet: ${plan.tasks.length === 0 ? 'no task moves' : 'no task that moves has days'}. Enter a size or task days on its page.`
    : `"${title}": Scope ${effort(go, units)}, the days of its ${count(plan.tasks.length, 'task')}.`;
  return { original, made };
}

const quoted = (names: readonly string[]): string => names.map((name) => `"${name}"`).join(', ');
const NAMED = 5;
const some = (names: readonly string[]): string => (names.length > NAMED ? `${quoted(names.slice(0, NAMED))} and ${names.length - NAMED} more` : quoted(names));

/** "1 archived goal, which stays with the original": the words of Duplicate, and where it is. */
export const archivedGoalsText = (many: number): string => `${count(many, 'archived goal')}, which ${many === 1 ? 'stays' : 'stay'} with the original`;

/** What goes, in words, before anything is asked of the server. */
export function moveLines(source: SplitSource, plan: SplitPlan): { key: string; text: string }[] {
  const milestones = plan.milestones.filter((m) => m.kind === 'milestone');
  const deadlines = plan.milestones.filter((m) => m.kind === 'deadline');
  const done = milestones.filter((m) => m.status === 'done').length + plan.tasks.filter((task) => task.status === 'done').length;
  const moved = [
    ...(milestones.length > 0 ? [count(milestones.length, 'milestone')] : []), ...(deadlines.length > 0 ? [count(deadlines.length, 'deadline')] : []), ...(plan.tasks.length > 0 ? [count(plan.tasks.length, 'task')] : []),
  ];
  const label = new Map(source.milestones.map((m) => [m.id, milestoneLabel(m)] as const));
  return [
    { key: 'items', text: `Moves: ${moved.join(', ')}. They become new records in the new project, numbered from 1; their names, days, dates, status and Jira keys stay${done > 0 ? `, and what is done stays done (${done})` : ''}.` },
    ...(plan.loose.length === 0 ? [] : [{ key: 'loose', text: `${plan.loose.length === 1 ? '1 task moves' : `${plan.loose.length} tasks move`} without ${plan.loose.length === 1 ? 'its' : 'their'} milestone, which stays: ${some(plan.loose.map((task) => task.name))}. In the new project ${plan.loose.length === 1 ? 'it leads' : 'they lead'} to no milestone.` }]),
    { key: 'people', text: plan.people.length === 0 ? 'No one is put on the new project.' : `People on the new project too: ${plan.people.map((row) => `${source.people.get(row.personId)?.name ?? 'Person'} (${row.allocationPercent === null ? 'no allocation' : allocationText(row.allocationPercent)})`).join(', ')}. They stay on "${source.project.title}" with the allocation they have there.` },
    ...(plan.dependencies.length === 0 ? [] : [{ key: 'dependencies', text: `${plan.dependencies.length === 1 ? 'Dependency that goes' : 'Dependencies that go'} with ${plan.dependencies.length === 1 ? 'its' : 'their'} milestone: ${plan.dependencies.map((d) => `"${d.title}" (for ${label.get(d.milestoneId ?? '') ?? 'a milestone'})`).join(', ')}.` }]),
    ...(plan.repointed.length === 0 ? [] : [{ key: 'repointed', text: `${plan.repointed.length === 1 ? 'Dependency' : 'Dependencies'} of other projects pointed at the new project: ${plan.repointed.map((d) => `"${d.title}"${d.project === null ? '' : ` of ${d.project}`} (waits on ${label.get(d.target.milestoneId) ?? 'a milestone'})`).join(', ')}.` }]),
    ...(plan.archivedGoals === 0 ? [] : [{ key: 'goals', text: `Not given to the new project: ${archivedGoalsText(plan.archivedGoals)}.` }]),
    { key: 'kept', text: `"${source.project.title}" keeps its key, title, Epic, summary, Plan brief, waits, attachments and history, and everything that is not ticked.` },
  ];
}

type Impact = NonNullable<PreviewData['impact']>;
const day = (date: string | null): string => (date === null ? 'none' : formatDate(date));

/** What the server says of the original now (`plan.sizing`): with the notes of the dry run on top it says what it has afterwards. Null: the project has no schedule at all. */
export type Now = Pick<NonNullable<Schedule>, 'state' | 'missing' | 'finish'> | null;
type Notes = Pick<Impact['scheduleNotes'], 'added' | 'removed'>;
const BEYOND = 'beyond the planning horizon';

/**
 * OWN-D166: why a project has no End date after the change set, in the server's own notes (`finish.no_start`, `finish.no_size`, `finish.no_allocation`,
 * `finish.beyond_horizon`); empty when it has one. The dry run lists the notes that come and those that go; one that stays is in neither list, so it is
 * taken from what the project has now. Nothing is worked out from the tasks or the people here.
 */
function without(notes: Notes, projectId: string, now: Now): Set<string> {
  const PREFIX = 'finish.no_';
  const codes = (list: Notes['added']): string[] => list.filter((note) => note.projectId === projectId && (note.code.startsWith(PREFIX) || note.code === 'finish.beyond_horizon')).map((note) => (note.code.startsWith(PREFIX) ? note.code.slice(PREFIX.length) : 'beyond'));
  const out = new Set<string>(now === null ? [] : now.state === 'beyond-horizon' ? ['beyond'] : now.missing);
  for (const code of codes(notes.removed)) out.delete(code);
  for (const code of codes(notes.added)) out.add(code);
  return out;
}

/**
 * What the server's dry run says: the End date of the original before and after, the End date of the new project, other End dates that move, the load,
 * and the warnings. The engine gives a project that cannot be scheduled a stand-in finish: it is never shown as an End date. `now`: the original as it is.
 */
export function resultLines(preview: Pick<PreviewData, 'idMap' | 'warnings'> & { impact: Pick<Impact, 'finishChanges'> & { scheduleNotes: Notes; workEndChanges?: readonly WorkEndChange[]; load: { changedCells: Parameters<typeof loadSentence>[0] } } | null }, source: SplitSource, plan: SplitPlan, title: string, now: Now): { key: string; text: string }[] {
  if (preview.impact === null) return [];
  const { project } = source;
  const made = preview.idMap.new;
  const { finishChanges, scheduleNotes } = preview.impact;
  const own = finishChanges.find((change) => change.projectId === project.id);
  const fresh = finishChanges.find((change) => change.projectId === made);
  const others = finishChanges.filter((change) => change.projectId !== project.id && change.projectId !== made);
  const name = `"${project.title}"`;
  const past = now?.state === 'beyond-horizon';
  const had = now?.state === 'scheduled';
  const lacks = without(scheduleNotes, project.id, now);
  const before = past ? BEYOND : had ? day(own ? own.before : now.finish) : 'none';
  const original = lacks.has('beyond') ? (past ? `${name}: its End date stays ${BEYOND}.` : `${name}: End date ${before} → ${BEYOND}.`)
    : lacks.size > 0 || now === null
      ? (had || past ? `${name}: End date ${before} → none. ${lacks.has('size') ? 'It has no Scope left.' : lacks.has('allocation') ? 'No one with an allocation works on it.' : 'It has no start date.'}` : `${name} has no End date, as now.`)
      : had && (own === undefined || own.before === own.after) ? `${name}: its End date does not move${own ? ` (${day(own.after)})` : ''}.` : `${name}: End date ${before} → ${day(own ? own.after : now.finish)}.`;
  const gaps = without(scheduleNotes, made ?? '', null);
  const idle = gaps.has('allocation') && plan.people.some((row) => (row.allocationPercent ?? 0) > 0);
  const newEnd = gaps.has('beyond') ? `"${title}": its End date is ${BEYOND}: at this rate its work does not end within five years.`
    : gaps.size === 0 && fresh ? `"${title}": End date ${day(fresh.after)}, calculated from its start date${plan.people.length === 0 ? ' and its tasks' : ', its tasks and its people'}.`
      : `"${title}" has no End date yet: that is worked out once it has a Scope and people with an allocation.${idle ? ' The people ticked do no work on it now: they are inactive, a stakeholder or without capacity.' : ''}`;
  // OWN-D163: the work ends later and the End date hides it; when the original has none left, its own line has said so
  const workEnds = workEndSentences((preview.impact.workEndChanges ?? []).filter((change) => change.projectId !== project.id || lacks.size === 0), '');
  const warnings = [...new Set(preview.warnings.map((warning) => serverText(warning.message)))];
  return [
    { key: 'original', text: original }, { key: 'new', text: newEnd },
    ...others.flatMap((change) => { const said = endDateSentence(change, change.projectKey); return said === null ? [] : [{ key: `other-${change.projectId}`, text: `${said}.` }]; }), // OWN-D169
    ...workEnds.map((text, at) => ({ key: `workend-${at}`, text: `${text}.` })),
    { key: 'load', text: loadSentence(preview.impact.load.changedCells) },
    ...warnings.slice(0, NAMED).map((text, at) => ({ key: `warning-${at}`, text })), ...(warnings.length > NAMED ? [{ key: 'warnings-more', text: `${warnings.length - NAMED} more notes.` }] : []),
  ];
}

export interface SplitRefusal {
  /** The title, the key and the start date beside their fields; everything that names no item as one message. */
  failure: EntryFailure<SplitField>;
  /** The server's words by item: a milestone, deadline or task (`item:<id>`), a person (`person:<id>`), a dependency (`dependency:<id>`, `incoming:<id>`). */
  pinned: Map<string, string[]>;
}

interface ServerError { code: string; message: string; path: string; params?: unknown }
/**
 * OWN-D166: the server refuses to delete a milestone that is still waited on. The list of who waits holds no dependency of a project that is out of the app
 * (`dependencies.query`), and the delete counts it all the same; so what is left over is such a one, or one added since the list was read.
 */
function refusalWords(error: ServerError): string {
  const { dependencyCount: many } = (error.params ?? {}) as { dependencyCount?: unknown };
  if (error.code !== 'milestone.delete_referenced' || typeof many !== 'number' || many < 1) return serverText(error.message);
  const one = many === 1;
  return `${count(many, 'dependency', 'dependencies')} that ${one ? 'is' : 'are'} not listed here ${one ? 'waits' : 'wait'} on this milestone. ${one ? 'It belongs to a project that is' : 'They belong to projects that are'} archived or in Trash, or ${one ? 'it was' : 'they were'} added just now. Press Read again; if this stays, an owner brings that project back in Settings, or untick this milestone.`;
}

/** The refusals of the server, each at what it is about: an error names its operation (`/operations/N/…`). Null when there is none. */
export function splitRefusal(errors: readonly ServerError[] | undefined, detail: string, plan: Pick<SplitPlan, 'subjects'>): SplitRefusal | null {
  const all = errors ?? [];
  if (all.length === 0 && detail === '') return null;
  const pinned = new Map<string, string[]>();
  const general: ServerError[] = [];
  for (const error of all) {
    const at = /^\/operations\/(\d+)(?:\/|$)/.exec(error.path);
    const subject = at ? plan.subjects[Number(at[1])] : undefined;
    if (subject === undefined || subject.kind === 'project') { general.push(error); continue; }
    const key = `${subject.kind}:${subject.id}`;
    const text = refusalWords(error);
    if (!(pinned.get(key) ?? []).includes(text)) pinned.set(key, [...(pinned.get(key) ?? []), text]);
  }
  const own = previewRefusal({ valid: false, errors: general as PreviewData['errors'] });
  const { title, key, startDate, ...rest } = own?.fields ?? {};
  const lines = [...new Set([own?.message ?? '', ...Object.values(rest), ...(all.length === 0 ? [serverText(detail)] : [])])].filter((line) => line !== '');
  if (pinned.size > 0) lines.push(`See the ${pinned.size === 1 ? 'item' : 'items'} marked in the lists; untick ${pinned.size === 1 ? 'it' : 'them'}, or put right what the server names.`);
  return {
    failure: { message: lines.join(' '), fields: { ...(title === undefined ? {} : { title }), ...(key === undefined ? {} : { key }), ...(startDate === undefined ? {} : { startDate }) }, conflict: false, current: null },
    pinned,
  };
}

/** "Split: 2 milestones and 5 tasks moved to "Alpha (part 2)"." */
export function splitSaid(plan: Pick<SplitPlan, 'milestones' | 'tasks'>, title: string): string {
  const milestones = plan.milestones.filter((m) => m.kind === 'milestone').length;
  const deadlines = plan.milestones.length - milestones;
  const parts = [...(milestones > 0 ? [count(milestones, 'milestone')] : []), ...(deadlines > 0 ? [count(deadlines, 'deadline')] : []), ...(plan.tasks.length > 0 ? [count(plan.tasks.length, 'task')] : [])];
  const joined = parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1) ?? ''}`;
  return `Split: ${joined} moved to "${title.trim()}".`;
}

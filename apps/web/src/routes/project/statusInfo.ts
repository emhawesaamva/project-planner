// OWN-D84: what the "Project status" dialog says about each status. Pure text (no React, no I/O), and read only: nothing here sends a
// change; the one operation it names goes to the dry run (`/changes/preview`). Which moves are allowed is the engine's own table, never a copy.
// Checked against: load.ts (`onHold`; only in-plan projects load), projects.ts (`inPlan`, `ALLOWED_FROM`), finish.ts (BR-FINISH-9), window.ts and
// fiscal.ts (rows of in-plan projects only), entities/projects.ts of the API (the closure and what a reopen does to it).
import { ALLOWED_FROM, isClosedLifecycle, loadPair, transitionAllowed } from '@pp/engine/internal';
import { formatDate, formatMonth, serverText } from '../../dates.ts';
import { endDateSentence } from '../../components/entry/preview.ts';
import type { PreviewData, PreviewOp } from '../../components/entry/preview.ts';
import { LIMITED_TEXT } from '../../components/entry/usePreview.ts';
import type { PreviewAnswer } from '../../components/entry/usePreview.ts';
import { LIFECYCLE_PILL } from './project.ts';
import type { Milestone, ProjectDoc, Sizing, Task, Wait } from './project.ts';

export type Status = ProjectDoc['lifecycle'];
type Project = Pick<ProjectDoc, 'id' | 'version' | 'type' | 'lifecycle' | 'startDate' | 'closure'>;
export interface StatusItems { tasks: readonly Pick<Task, 'name' | 'status'>[]; milestones: readonly Pick<Milestone, 'name' | 'kind' | 'status'>[]; waits: readonly Pick<Wait, 'name' | 'endDate'>[] }
type Impact = NonNullable<PreviewData['impact']>;

export const CHOOSE = 'This shows what each status would do. Nothing is saved until you choose one and confirm it.'; // OWN-D115
export const WORKING = 'Working out what this would do…';
export const NOT_READ = 'What this would do to this project could not be worked out just now. Close this and open it again to try again.';
/** What stands where the figures of a dry run will be. OWN-D173: one that waits for the end of a 429 is asked again by itself, so nobody is told to close the dialog. */
export const pendingText = (answer: PreviewAnswer): string => (answer.state === 'failed' && answer.limited ? LIMITED_TEXT : answer.state === 'failed' || answer.state === 'ready' ? NOT_READ : WORKING);

/** All six, in the order of the enum: the plan statuses, then the closed ones. */
export const STATUSES = Object.keys(LIFECYCLE_PILL) as readonly Status[];
export const statusName = (status: string): string => LIFECYCLE_PILL[status] ?? status;
const join = (words: readonly string[], last = 'and'): string => (words.length <= 1 ? words[0] ?? '' : `${words.slice(0, -1).join(', ')} ${last} ${words.at(-1) ?? ''}`);

/** Whether the rules allow the move, in words. The table has no rule of its own for an event. */
export function reach(from: Status, to: Status): { state: 'current' | 'allowed' | 'refused'; text: string } {
  if (from === to) return { state: 'current', text: 'Current status' };
  if (transitionAllowed(from, to)) return { state: 'allowed', text: `Allowed from ${statusName(from)}` };
  return { state: 'refused', text: `Not allowed from ${statusName(from)}. It can be reached from ${join(STATUSES.filter((status) => (ALLOWED_FROM[to] ?? []).includes(status)).map(statusName), 'or')}.` };
}

/** What the status means for any project of this type. */
export function meaning(to: Status, type: Project['type']): string[] {
  const event = type === 'event';
  const end = event ? 'Its dates are the ones entered.' : 'Its End date is worked out from its Scope, people and start date.';
  // OWN-D165: a work project with no schedule loads no one (OWN-D97); an event always has its dates
  const loaded = event ? 'its people are loaded' : 'its people are loaded once it has a schedule';
  const left = 'It is out of the plan: it has no row on the Roadmap or in Quarters, and it loads no one.';
  const outcome = 'An outcome note is optional.';
  const reopen = 'Reopening it later removes the closure date and the outcome note.';
  switch (to) {
    case 'proposed': return [`It is in the plan: it is on the Roadmap and in Quarters, and ${loaded}, the same as for an active project.`, end];
    case 'active': return [`It is in the plan: it is on the Roadmap and in Quarters, and ${loaded}.`, end];
    case 'paused': return ['It is in the plan, on the Roadmap and in Quarters, but it loads no one while it is paused.', event ? end : 'Its End date is worked out as if it resumes today.', `When it resumes its people are loaded again${event ? '' : ', if it has a schedule'}. Dates entered for milestones${event ? '' : ' and waits'} are not shifted for the time it was paused.`];
    case 'complete': return [left, 'Its End date becomes the closure date, the day it finished.', `It needs a closure date, which cannot be before the start date. ${outcome}`, `${event ? 'Milestones' : 'Tasks and milestones'} that are not done stay as they are; they are not marked done.`, reopen];
    case 'deferred': return [left, 'It has no End date.', `It needs a closure date, the day it was deferred. ${outcome}`, reopen];
    case 'cancelled': return [left, 'It has no End date.', `It needs a closure date, the day it was cancelled. ${outcome}`, reopen];
  }
}

/** The dry run of the move. A closing status needs a closure date: today stands in for it. Null when there is nothing to ask, or today is not known. */
export function dryRun(project: Pick<Project, 'id' | 'version' | 'lifecycle'>, to: Status, today: string): PreviewOp[] | null {
  if (to === project.lifecycle || !transitionAllowed(project.lifecycle, to)) return null;
  const closing = isClosedLifecycle(to);
  if (closing && today === '') return null;
  return [{ op: 'update', entity: 'projects', id: project.id, expectedVersion: project.version, data: { lifecycle: to, ...(closing ? { closure: { date: today } } : {}) } }];
}

/** Why the project would have no schedule, in the notes the server's dry run adds (`finish.no_start`, `finish.no_size`, `finish.no_allocation`); never worked out here. */
function why(notes: Impact['scheduleNotes']['added'], projectId: string, sizing: Pick<Sizing, 'assignments'>): string {
  const added = new Set(notes.filter((note) => note.projectId === projectId).map((note) => note.code));
  const allocated = sizing.assignments.some((row) => (row.allocationPercent ?? 0) > 0); // the words only: someone who is allocated may be inactive or without capacity
  const missing = [...(added.has('finish.no_start') ? ['no start date'] : []), ...(added.has('finish.no_size') ? ['no Scope'] : []), ...(added.has('finish.no_allocation') ? [allocated ? 'no one who can work on it' : 'no one allocated'] : [])];
  return missing.length === 0 ? '' : ` (it has ${join(missing)})`;
}

/**
 * The End date before and after. The engine gives a project with no schedule a stand-in finish (today or later): it is never shown as an End
 * date here, before or after. OWN-D172: whether the project had and has a schedule is the server's word (`hadSchedule`, `hasSchedule`), as in
 * `endDateSentence`. The server lists no change of the project when neither its day nor that word changes.
 */
export function endSentences(impact: Pick<Impact, 'finishChanges' | 'scheduleNotes'>, project: Pick<Project, 'id' | 'lifecycle'>, to: Status, sizing: Pick<Sizing, 'schedule' | 'assignments'>): string[] {
  const own = impact.finishChanges.find((change) => change.projectId === project.id);
  const others = impact.finishChanges.filter((change) => change.projectId !== project.id).map((change) => endDateSentence(change, change.projectKey)).filter((sentence) => sentence !== null).map((sentence) => `${sentence}.`); // OWN-D169: a stand-in day is never said
  const beyond = 'beyond the planning horizon';
  const text = (date: string | null): string => (date === null ? beyond : formatDate(date));
  const { schedule } = sizing;
  const closed = isClosedLifecycle(project.lifecycle);
  const had = own ? own.hadSchedule : schedule !== null && schedule.state !== 'unscheduled';
  const before = had ? text(own ? own.before : schedule?.finish ?? null) : closed ? 'none' : 'no schedule';
  const line = (): string => {
    if (to === 'complete') return !own && had ? `End date: stays ${before}.` : `End date: ${before} → ${text(own ? own.after : schedule?.finish ?? null)}.`;
    if (isClosedLifecycle(to)) return had ? `End date: ${before} → none.` : 'End date: none now, and none after.';
    if (!own) return had ? `End date: stays ${before}.` : closed ? `End date: none → ${beyond}.` : 'End date: no schedule now, and none after.';
    if (!own.hasSchedule) return had || closed ? `End date: ${before} → no schedule${why(impact.scheduleNotes.added, project.id, sizing)}.` : 'End date: no schedule now, and none after.';
    return had && own.before === own.after ? `End date: stays ${before}.` : `End date: ${before} → ${text(own.after)}.`;
  };
  return [line(), ...others];
}

const SHOWN = 5;
const some = (items: readonly string[], separator: string): string => `${items.slice(0, SHOWN).join(separator)}${items.length > SHOWN ? ` and ${items.length - SHOWN} more` : ''}`;

type LoadCell = Impact['load']['changedCells'][number];
type LoadCells = readonly (Pick<LoadCell, 'personId' | 'name' | 'ym' | 'before' | 'after'> & Partial<Pick<LoadCell, 'overBefore' | 'overAfter'>>)[];
/** Each person whose load changes, once: the first and the last month, and the month that changes most. */
function loadPeople(cells: LoadCells): { name: string; first: string; last: string; most: string; change: string }[] {
  const people = new Map<string, LoadCells[number][]>();
  for (const cell of cells) people.set(cell.personId, [...(people.get(cell.personId) ?? []), cell]);
  return [...people.values()].map((own) => {
    const months = [...own].sort((a, b) => (a.ym < b.ym ? -1 : 1));
    const most = months.reduce((top, cell) => (Math.abs(cell.after - cell.before) > Math.abs(top.after - top.before) ? cell : top));
    const figures = loadPair(most); // owner 2026-12-30: one way to write a load, in every dialog
    return { name: most.name, first: months[0]?.ym ?? '', last: months.at(-1)?.ym ?? '', most: most.ym, change: `${figures.before} → ${figures.after}` };
  });
}

/** Whose load changes: each person once, with the months and the month that changes most. */
export function loadSentence(cells: LoadCells): string {
  const people = loadPeople(cells);
  if (people.length === 0) return 'Load: no one’s load changes.';
  const lines = people.map(({ name, first, last, most, change }) => (first === last ? `${name}, ${formatMonth(first)}: ${change}` : `${name}, ${formatMonth(first)} to ${formatMonth(last)}: most in ${formatMonth(most)}, ${change}`));
  return `Total load changes for ${people.length} ${people.length === 1 ? 'person' : 'people'}: ${some(lines, '; ')}.`;
}

/**
 * The same facts, shorter, for the one preview line of the people dialogs and the allocation cell, on the project page and in the Roadmap's People panel
 * (OWN-D142, OWN-D165): no count of people, and a year that both months share is said once. The line ends each sentence itself.
 */
export function sayLoad(data: Pick<PreviewData, 'impact'>): string[] {
  if (!data.impact) return [];
  const people = loadPeople(data.impact.load.changedCells);
  if (people.length === 0) return ['No load changes'];
  const lines = people.map(({ name, first, last, most, change }) => {
    if (first === last) return `${name}, ${formatMonth(first)}: ${change}`;
    const month = (ym: string): string => (first.slice(0, 4) === last.slice(0, 4) ? formatMonth(ym).slice(0, 3) : formatMonth(ym));
    return `${name}, ${month(first)} to ${formatMonth(last)}, most in ${month(most)}: ${change}`;
  });
  return [`Load changes: ${some(lines, '; ')}`];
}

/** What happens to the closure the project has now: a reopen removes it, a deferred project that is cancelled gets a new one. */
export function closureSentence(project: Pick<Project, 'closure'>, to: Status): string | null {
  if (!project.closure) return null;
  const note = project.closure.outcome.trim() !== '';
  return `The closure date it has now (${formatDate(project.closure.date)}) ${note ? 'and its outcome note would be' : 'would be'} ${isClosedLifecycle(to) ? 'replaced' : 'removed'}.`;
}

const named = (count: number, one: string, many: string, names: readonly string[]): string => `${count} ${count === 1 ? one : many}${names.length === 0 ? '' : ` (${some(names.map((name) => `"${name}"`), ', ')})`}`;

/** The warnings the server would return, in plain words. The counts are the server's; the names of the open work are the page's. */
export function warningSentences(warnings: PreviewData['warnings'], items: StatusItems, today: string): string[] {
  const count = (value: unknown): number => (typeof value === 'number' ? value : 0);
  const lines = warnings.map((warning) => {
    const params = (warning.params ?? {}) as Record<string, unknown>;
    if (warning.code === 'project.closed_with_open_work') {
      const parts = [
        count(params.tasks) > 0 ? named(count(params.tasks), 'task not done', 'tasks not done', items.tasks.filter((t) => t.status !== 'done').map((t) => t.name)) : '',
        count(params.milestones) > 0 ? named(count(params.milestones), 'milestone not done', 'milestones not done', items.milestones.filter((m) => m.kind === 'milestone' && m.status !== 'done').map((m) => m.name)) : '',
        count(params.waits) > 0 ? named(count(params.waits), 'wait that ends after the closure date', 'waits that end after the closure date', items.waits.filter((w) => w.endDate > today).map((w) => w.name)) : '',
      ].filter((part) => part !== '');
      return `Still open: ${join(parts)}.`;
    }
    if (warning.code === 'project.has_dependents') {
      const n = count(params.count);
      return `${n} open ${n === 1 ? 'dependency of another project waits' : 'dependencies of other projects wait'} on this project: ${String(params.dependents ?? '')}.`;
    }
    return serverText(warning.message);
  });
  return [...new Set(lines)];
}

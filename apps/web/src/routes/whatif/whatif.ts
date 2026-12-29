// R3-WHATIF (OWN-D138, OWN-D144): the pure part of the What if screen. Every End date, load figure and warning is the server's answer to `changes.preview`
// (OWN-D123); this module builds the question, joins the answer to the rows on screen and counts it. The length of a move is the engine's day count (BR-MOVE-1).
import { workingDayShift } from '@pp/engine/internal';
import { formatDate, formatMonth, serverText } from '../../dates.ts';
import { waitingText, workEndSentences } from '../../components/entry/preview.ts';
import type { PreviewData, PreviewOp } from '../../components/entry/preview.ts';
import { MAX_OPERATIONS, count } from '../fluent/changes.ts';
import { cellText, previewText } from '../people/load.ts';
import type { Band, LoadData, LoadRow } from '../people/load.ts';
import { endText } from '../projects/projects.ts';
import type { ProjectRow } from '../projects/projects.ts';
import type { Draft } from './draft.ts';

export type Impact = NonNullable<PreviewData['impact']>;
export type Answer = Pick<PreviewData, 'warnings' | 'sideEffects'> & { impact: Impact };

// ---- the draft against the plan as it is now -----------------------------------------------------------------------------

export interface Moves {
  /** The rows with a what-if start, in the order of the table. */
  rows: ProjectRow[];
  /** Their saved start changed after the what-if start was chosen: the planner decides, and nothing can be applied before. */
  conflicts: ReadonlySet<string>;
  /** Their saved start is the what-if start by now: no change any more. */
  same: string[];
  /** Closed or deleted meanwhile: no longer in the plan. */
  gone: string[];
}

export function movesOf(rows: readonly ProjectRow[], draft: Draft): Moves {
  const known = new Map(rows.map((row) => [row.id, row] as const));
  const ids = Object.keys(draft);
  const same = ids.filter((id) => known.get(id)?.startDate === draft[id]?.start);
  const moved = rows.filter((row) => row.id in draft && !same.includes(row.id));
  return { rows: moved, conflicts: new Set(moved.filter((row) => draft[row.id]?.base !== row.startDate).map((row) => row.id)), same, gone: ids.filter((id) => !known.has(id)) };
}

/** One operation per project, with the version on screen. No `carry`: open dated milestones and waits, and an event's end, move with it as in the Start editor (OWN-D62, OWN-D76). */
export const operationsOf = (moves: readonly ProjectRow[], draft: Draft): PreviewOp[] => moves.flatMap((row): PreviewOp[] => {
  const move = draft[row.id];
  return move ? [{ op: 'update', entity: 'projects', id: row.id, expectedVersion: row.version, data: { startDate: move.start } }] : [];
});

/** OWN-D172, OWN-D173: whether the plan on screen has every start that was sent: a project that has left the plan meanwhile shows none, so nothing is said of it. */
export const allInPlan = (sent: readonly PreviewOp[], moves: Pick<Moves, 'same'>): boolean => sent.every((one) => 'id' in one && moves.same.includes(one.id));

export const tooMany = (moves: number): string | null => (moves <= MAX_OPERATIONS ? null : `This would move ${moves} projects; one change holds at most ${MAX_OPERATIONS}. Reset some of them.`);

// ---- End dates -----------------------------------------------------------------------------------------------------------

export interface EndChange { /** What the cell says. */ text: string; /** In words. */ difference: string; kind: 'none' | 'later' | 'earlier' | 'gained' | 'lost' | 'unscheduled' }
const NO_CHANGE = 'No change';

export function differenceText(before: string, after: string): string {
  const days = workingDayShift(before, after);
  if (days === 0) return before === after ? NO_CHANGE : `Less than a working day ${after > before ? 'later' : 'earlier'}`;
  return `${count(Math.abs(days), 'working day')} ${days > 0 ? 'later' : 'earlier'}`;
}

/**
 * The End date of a row by the server's answer. Whether the project has a schedule before and after is the server's word and is looked at first (OWN-D169,
 * OWN-D172): without one the day in the answer stands in for an End date, and it can be the very day of before.
 */
export function endOf(row: ProjectRow, start: string | null, impact: Pick<Impact, 'finishChanges'>): EndChange {
  const still: EndChange = { text: endText(row).text, difference: NO_CHANGE, kind: 'none' };
  const change = impact.finishChanges.find((one) => one.projectId === row.id);
  if (row.schedule?.state === 'unscheduled' && !change?.hasSchedule) { // none after either; with a first start the start is not what it needs any more
    return start === null ? still : { ...still, text: endText({ ...row, schedule: { ...row.schedule, missing: row.schedule.missing.filter((item) => item !== 'start') } }).text };
  }
  if (!change) return still;
  if (!change.hasSchedule) return { text: 'No schedule', difference: 'No End date any more', kind: 'unscheduled' };
  if (!change.hadSchedule) return change.after === null ? { ...still, text: 'Beyond the planning horizon' } : { text: formatDate(change.after), difference: 'Gets an End date', kind: 'gained' };
  if (change.before === change.after) return still;
  if (change.after === null) return { text: 'Beyond the planning horizon', difference: 'No End date any more', kind: 'lost' };
  if (change.before === null) return { text: formatDate(change.after), difference: 'Gets an End date', kind: 'gained' };
  return { text: formatDate(change.after), difference: differenceText(change.before, change.after), kind: change.after > change.before ? 'later' : 'earlier' };
}

// ---- load ----------------------------------------------------------------------------------------------------------------

export interface CompareCell { ym: string; before: string; after: string; changed: boolean; band: Band; over: boolean; becomesOver: boolean; endsOver: boolean }
export interface CompareRow { id: string; name: string; kind: LoadRow['kind']; cells: CompareCell[]; changed: boolean }
export interface Compare { months: LoadData['months']; rows: CompareRow[]; /** People over 110% in each month, before and after. */ over: { ym: string; before: number; after: number }[] }

/** The Load screen's figures (`plan.load`, whole numbers) with the server's changed cells laid over them. A cell whose shown figure stays the same is not a change. */
export function compareLoad(load: Pick<LoadData, 'months' | 'rows'>, impact: Pick<Impact, 'load'> | null): Compare {
  const changes = new Map((impact?.load.changedCells ?? []).map((cell) => [`${cell.personId}|${cell.ym}`, cell] as const));
  const rows = load.rows.map((row): CompareRow => {
    const cells = load.months.map((month, index): CompareCell => {
      const before = cellText(row, index);
      const change = changes.get(`${row.personId}|${month.ym}`);
      const was = row.over[index] === true;
      if (!change) return { ym: month.ym, before, after: before, changed: false, band: row.band[index] ?? 'none', over: was, becomesOver: false, endsOver: false };
      const figure = previewText(change); // a month with no capacity reads "not available", as on Load (OWN-D48, OWN-D150 (h))
      const after = before === '—' && Math.round(change.after) === 0 ? before : figure;
      const becomesOver = change.overAfter && !change.overBefore;
      const endsOver = change.overBefore && !change.overAfter;
      return { ym: month.ym, before, after, changed: before !== after || becomesOver || endsOver, band: change.bandAfter, over: change.overAfter, becomesOver, endsOver };
    });
    return { id: row.personId, name: row.name, kind: row.kind, cells, changed: cells.some((cell) => cell.changed) };
  });
  const over = load.months.map((month, index) => {
    const column = rows.map((row) => row.cells[index]).filter((cell): cell is CompareCell => cell !== undefined);
    const after = column.filter((cell) => cell.over).length;
    return { ym: month.ym, before: after - column.filter((cell) => cell.becomesOver).length + column.filter((cell) => cell.endsOver).length, after };
  });
  return { months: load.months, rows, over };
}

/** "Avery, Mar 27: 70% now, 140% with the what-if starts, becomes over-allocated". */
export function compareLabel(name: string, month: string, cell: CompareCell): string {
  const figure = (text: string): string => (text === '—' ? 'no assignment' : text);
  const over = cell.becomesOver ? ', becomes over-allocated' : cell.endsOver ? ', no longer over-allocated' : cell.over ? ', over-allocated' : '';
  return cell.changed ? `${name}, ${month}: ${figure(cell.before)} now, ${figure(cell.after)} with the what-if starts${over}` : `${name}, ${month}: ${figure(cell.before)}${over}`;
}

// ---- the summary ---------------------------------------------------------------------------------------------------------

const people = (n: number): string => count(n, 'person', 'people');
const sentence = (parts: readonly string[]): string => parts.join(', ');

/** "2 people would be over 110% in Mar 2027, 1 of them newly." for every month in which someone becomes or stops being over-allocated: the figure of the table's last row. */
export function overLines(compare: Compare): string[] {
  const tally = (pick: (cell: CompareCell) => boolean) => compare.months.map((month, index) => ({ ym: month.ym, n: compare.rows.filter((row) => { const cell = row.cells[index]; return cell !== undefined && pick(cell); }).length })).filter((one) => one.n > 0);
  const added = tally((cell) => cell.becomesOver).map((one) => { const all = compare.over.find((month) => month.ym === one.ym)?.after ?? one.n; return `${people(all)} would be over 110% in ${formatMonth(one.ym)}${all > one.n ? `, ${one.n} of them newly` : ''}.`; });
  const removed = tally((cell) => cell.endsOver).map((one) => `${people(one.n)} would no longer be over 110% in ${formatMonth(one.ym)}.`);
  return added.length + removed.length === 0 ? ['No one becomes over-allocated, and no over-allocation goes away.'] : [...added, ...removed];
}

/** OWN-D163: the projects whose work ends later while their End date stays, by title as in the table. Not one that has no schedule any more: that is counted with the End dates (OWN-D172). */
export function workLines(impact: Pick<Impact, 'finishChanges' | 'workEndChanges'>, titles: ReadonlyMap<string, string>): string[] {
  const lost = new Set(impact.finishChanges.filter((change) => !change.hasSchedule).map((change) => change.projectId));
  return workEndSentences(impact.workEndChanges.filter((change) => !lost.has(change.projectId)).map((change) => ({ ...change, projectKey: titles.get(change.projectId) ?? change.projectKey })), '').map((line) => `${line}.`);
}

/** Each project that waits on what moves, in the words of the preview line; that line itself names three (OWN-D150 (b)). */
export const waitingLines = (changes: Impact['waitingChanges']): string[] => changes.map((change) => waitingText([change]).replace(WAITING_HEAD, ''));
export const WAITING_HEAD = 'Waiting projects get it later: ';

/** How many End dates move and which way, `works` (`workLines`), and what moves with the starts. */
export function effectLines(moves: number, ends: readonly EndChange[], effects: Answer['sideEffects'], works: readonly string[] = []): string[] {
  const kind = (one: EndChange['kind']): number => ends.filter((end) => end.kind === one).length;
  const changed = ends.filter((end) => end.kind !== 'none').length;
  const which = [[kind('later'), 'later'], [kind('earlier'), 'earlier'], [kind('gained'), 'new'], [kind('lost'), 'beyond the planning horizon'], [kind('unscheduled'), 'without an End date any more']].filter(([n]) => (n as number) > 0).map(([n, word]) => `${n} ${word}`);
  const ids = (entity: string, field: string): number => new Set(effects.filter((effect) => effect.entity === entity && effect.field === field).map((effect) => effect.id)).size;
  const [milestones, waits, needs] = [ids('milestones', 'date'), ids('waits', 'startDate'), ids('dependencies', 'needBy')];
  const carried = [...(milestones > 0 ? [count(milestones, 'milestone')] : []), ...(waits > 0 ? [count(waits, 'wait')] : [])];
  return [
    `${count(moves, 'project')} ${moves === 1 ? 'moves' : 'move'}.`,
    changed === 0 ? 'No End date changes.' : `${count(changed, 'End date')} ${changed === 1 ? 'changes' : 'change'}: ${sentence(which)}.`,
    ...works,
    ...(carried.length > 0 ? [`${carried.join(' and ')} ${milestones + waits === 1 ? 'moves' : 'move'} with ${moves === 1 ? 'it' : 'them'}.`] : []),
    ...(needs > 0 ? [`${count(needs, 'needed-by date')} set to a milestone's date ${needs === 1 ? 'follows' : 'follow'} it.`] : []),
  ];
}

/** The server's own words, each once: the warnings of the change and the schedule notes it adds. Over-allocation is said by month already. */
export function warningLines(answer: Answer, titles: ReadonlyMap<string, string>): string[] {
  const notes = answer.impact.scheduleNotes.added.filter((note) => note.code !== 'person.over_allocated').map((note) => {
    const title = note.projectId === null ? undefined : titles.get(note.projectId);
    return title === undefined || note.text.includes(title) ? note.text : `${title}: ${note.text}`;
  });
  return [...new Set([...answer.warnings.map((warning) => warning.message), ...notes].map(serverText))];
}

export function leftOutText({ titles }: { titles: readonly string[] }): string {
  const rest = titles.length - 5;
  const tail = rest > 0 ? ` and ${rest} more` : '';
  return `Not listed, because a closed project does not move: ${titles.slice(0, 5).join(', ')}${tail}.`;
}
export const appliedText = (moves: number): string => `Start date of ${count(moves, 'project')} changed.`;

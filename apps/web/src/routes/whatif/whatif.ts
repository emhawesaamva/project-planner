// R3-WHATIF (OWN-D138, OWN-D144): the pure part of the What if screen. Every End date, load figure and warning is the server's answer to `changes.preview`
// (OWN-D123); this module builds the question, joins the answer to the rows on screen and counts it. The length of a move is the engine's day count (BR-MOVE-1).
import { loadPair, loadText, workingDayShift } from '@pp/engine/internal';
import { formatDate, formatMonth, serverText } from '../../dates.ts';
import { waitingText, workEndSentences } from '../../components/entry/preview.ts';
import type { PreviewData, PreviewOp } from '../../components/entry/preview.ts';
import { MAX_OPERATIONS, count } from '../fluent/changes.ts';
import { allocatedText, cellContributions, cellKey, cellPauses, cellText, previewBefore, previewText } from '../workload/load.ts';
import type { Band, FigureChange, LoadContribution, LoadData, LoadRow } from '../workload/load.ts';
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
export interface CompareRow { /** The person. */ id: string; /** The row of the load, as the Workload page keys it. */ key: string; name: string; kind: LoadRow['kind']; cells: CompareCell[]; changed: boolean }
export interface Compare { months: LoadData['months']; rows: CompareRow[]; /** People over 110% in each month, before and after. */ over: { ym: string; before: number; after: number }[]; /** Owner 2026-12-30: who becomes and who stops being over-allocated in a month that is not in the table (the server looks at every month with load). */ outside: { personId: string; ym: string; becomes: boolean }[] }

/** The Workload page's figures (`plan.load`, as they are written there) with the server's changed cells laid over them. A cell whose shown figure stays the same is not a change. */
export function compareLoad(load: Pick<LoadData, 'months' | 'rows'>, impact: Pick<Impact, 'load'> | null): Compare {
  const changes = new Map((impact?.load.changedCells ?? []).map((cell) => [`${cell.personId}|${cell.ym}`, cell] as const));
  const rows = load.rows.map((row): CompareRow => {
    const cells = load.months.map((month, index): CompareCell => {
      const change = changes.get(`${row.personId}|${month.ym}`);
      const before = change ? previewBefore(row, index, change) : cellText(row, index);
      const was = row.over[index] === true;
      if (!change) return { ym: month.ym, before, after: before, changed: false, band: row.band[index] ?? 'none', over: was, becomesOver: false, endsOver: false };
      const figure = previewText(change); // a month with no capacity reads "not available", as on Workload (OWN-D48, OWN-D150 (h))
      const after = before === '—' && change.after === 0 ? before : figure; // owner 2026-12-30: a new assignment of under half a percent is a change too
      const becomesOver = change.overAfter && !change.overBefore;
      const endsOver = change.overBefore && !change.overAfter;
      return { ym: month.ym, before, after, changed: before !== after || becomesOver || endsOver, band: change.bandAfter, over: change.overAfter, becomesOver, endsOver };
    });
    return { id: row.personId, key: row.key, name: row.name, kind: row.kind, cells, changed: cells.some((cell) => cell.changed) };
  });
  const over = load.months.map((month, index) => {
    const column = rows.map((row) => row.cells[index]).filter((cell): cell is CompareCell => cell !== undefined);
    const after = column.filter((cell) => cell.over).length;
    return { ym: month.ym, before: after - column.filter((cell) => cell.becomesOver).length + column.filter((cell) => cell.endsOver).length, after };
  });
  const shown = new Set(load.months.map((month) => month.ym));
  const outside = (impact?.load.changedCells ?? []).filter((cell) => !shown.has(cell.ym) && cell.overBefore !== cell.overAfter).map((cell) => ({ personId: cell.personId, ym: cell.ym, becomes: cell.overAfter }));
  return { months: load.months, rows, over, outside };
}

/** "Avery, Mar 27: 70% now, 140% with the what-if starts, becomes over-allocated". */
export function compareLabel(name: string, month: string, cell: CompareCell): string {
  const figure = (text: string): string => (text === '—' ? 'no assignment' : text);
  const over = cell.becomesOver ? ', becomes over-allocated' : cell.endsOver ? ', no longer over-allocated' : cell.over ? ', over-allocated' : '';
  return cell.changed ? `${name}, ${month}: ${figure(cell.before)} now, ${figure(cell.after)} with the what-if starts${over}` : `${name}, ${month}: ${figure(cell.before)}${over}`;
}

type LoadAfter = NonNullable<Impact['loadAfter']>;
/**
 * The load with the what-if starts: `plan.load` with the cells that the server says are different (owner 2026-12-30). A line it does not name is the one the plan has now.
 * The versions and the period of a changed line are left out: nothing is edited from it.
 */
export function withStarts(data: LoadData, after: LoadAfter): LoadData {
  const cells = new Map(after.cells.map((cell) => [cellKey(cell.rowKey, cell.ym), cell] as const));
  const projects = new Map(after.projects.map((one) => [one.projectId, one] as const));
  const named = (id: string | null) => { const one = projects.get(id); return { projectId: id, label: one?.label ?? '', ...(one?.projectKey === undefined ? {} : { projectKey: one.projectKey }) }; };
  const patch = <T,>(row: LoadRow, now: readonly T[], of: (cell: LoadAfter['cells'][number]) => T): T[] => now.map((value, index) => { const cell = cells.get(cellKey(row.key, data.months[index]?.ym ?? '')); return cell ? of(cell) : value; });
  const kept = (data.contributions ?? []).filter((line) => {
    const cell = cells.get(cellKey(line.rowKey, line.ym));
    return !cell || !(cell.gone.includes(line.assignmentId) || cell.lines.some((one) => one.assignmentId === line.assignmentId));
  });
  return {
    ...data,
    rows: data.rows.map((row) => ({ ...row, allocated: patch(row, row.allocated, (c) => c.allocated), workDays: patch(row, row.workDays, (c) => c.workDays), availableDays: patch(row, row.availableDays, (c) => c.availableDays), assigned: patch(row, row.assigned, (c) => c.assigned), over: patch(row, row.over, (c) => c.over) })),
    contributions: [...kept, ...after.cells.flatMap((cell) => cell.lines.map(({ projectId, ...line }): LoadContribution => ({ ...line, ...named(projectId), weekdays: cell.weekdays, availableWeekdays: cell.availableWeekdays, rowKey: cell.rowKey, ym: cell.ym, restricted: projectId === null, assignmentVersion: null, projectVersion: null, from: null, to: null })))],
    pauses: [...(data.pauses ?? []).filter((pause) => { const cell = cells.get(cellKey(pause.rowKey, pause.ym)); return !cell || !(cell.pausesGone.includes(pause.assignmentId) || cell.pauses.some((one) => one.assignmentId === pause.assignmentId)); }), ...after.cells.flatMap((cell) => cell.pauses.map(({ projectId, ...pause }) => ({ ...pause, ...named(projectId), projectId, rowKey: cell.rowKey, ym: cell.ym })))],
  };
}

/** What the drawer of a cell says of the what-if starts, over the load they give (owner 2026-12-30). */
export interface WhatIfMonth {
  /** The figure of the month as the plan is now. */
  now: string;
  /** The person has an assignment in the month as the plan is now. */
  assignedNow: boolean;
  /** The figure or a line of the month is not what it is now. */
  differs: boolean;
  /** By assignment: what the starts change on its line. */
  changes: ReadonlyMap<string, string>;
  /** The projects that are in the month now and not with the what-if starts. */
  left: { id: string; label: string; projectKey: string | undefined; now: string }[];
}

/** A line that adds load; a project with no schedule is listed with zeros. */
const counts = (c: LoadContribution): boolean => !(c.noSchedule && c.activeDays === 0);

/**
 * The month of one person with the what-if starts, for the drawer: the row of `after`, and against `data` (the plan as it is now) what is new, changed or gone.
 * Lines are matched by assignment; the work of a project the reader may not see has none, so it is listed without a mark. Null when `after` lacks the person or the month.
 */
export function whatIfMonth(data: LoadData, after: LoadData, now: LoadRow, ym: string, change: FigureChange | undefined): { row: LoadRow; index: number; month: WhatIfMonth } | null {
  const row = after.rows.find((one) => one.key === now.key);
  const index = after.months.findIndex((month) => month.ym === ym);
  const was = data.months.findIndex((month) => month.ym === ym);
  if (!row || index < 0 || was < 0) return null;
  const before = new Map(cellContributions(data, now, ym).filter(counts).flatMap((c) => (c.assignmentId === null ? [] : [[c.assignmentId, c] as const])));
  const lines = cellContributions(after, row, ym);
  const paused = cellPauses(after, row, ym);
  const nowText = (c: LoadContribution, share = loadText(c.allocated)): string => `${share}${c.activeDays === null ? '' : `, ${count(c.activeDays, 'working day')}`}`;
  const changes = new Map<string, string>();
  for (const id of new Set([...lines, ...paused].map((one) => one.assignmentId))) {
    if (id === null) continue;
    const line = lines.find((c) => c.assignmentId === id && counts(c));
    const old = before.get(id);
    if (line && !old) changes.set(id, 'New this month with the what-if starts');
    else if (old && (!line || line.activeDays !== old.activeDays || Math.abs(line.allocated - old.allocated) > 0.05)) {
      // owner 2026-12-30: when both read the same whole number, both are said with the decimals that tell them apart
      const share = line && Math.abs(line.allocated - old.allocated) > 0.05 && loadText(line.allocated) === loadText(old.allocated) ? loadPair({ before: old.allocated, after: line.allocated }) : null;
      changes.set(id, `Changed by the what-if starts: ${nowText(old, share?.before)} now${share ? `, ${share.after} with them` : ''}`);
    }
  }
  const listed = new Set([...lines, ...paused].map((one) => one.assignmentId));
  const left = [...before].filter(([id]) => !listed.has(id)).map(([id, c]) => ({ id, label: c.label, projectKey: c.projectKey, now: `${nowText(c)} now` }));
  const assignedNow = now.assigned[was] === true;
  return { row, index, month: { now: !assignedNow ? '0%' : change && now.availableDays[was] !== 0 ? previewBefore(now, was, change) : allocatedText(now, was), assignedNow, differs: change !== undefined || changes.size > 0 || left.length > 0, changes, left } };
}

// ---- the summary ---------------------------------------------------------------------------------------------------------

const people = (n: number): string => count(n, 'person', 'people');
const sentence = (parts: readonly string[]): string => parts.join(', ');

const OUTSIDE_NAMED = 3;
/** "2 people would be over 110% in Mar 2027, 1 of them newly." for every month in which someone becomes or stops being over-allocated: the figure of the table's last row. */
export function overLines(compare: Compare): string[] {
  const tally = (pick: (cell: CompareCell) => boolean) => compare.months.map((month, index) => ({ ym: month.ym, n: compare.rows.filter((row) => { const cell = row.cells[index]; return cell !== undefined && pick(cell); }).length })).filter((one) => one.n > 0);
  const added = tally((cell) => cell.becomesOver).map((one) => { const all = compare.over.find((month) => month.ym === one.ym)?.after ?? one.n; return `${people(all)} would be over 110% in ${formatMonth(one.ym)}${all > one.n ? `, ${one.n} of them newly` : ''}.`; });
  const removed = tally((cell) => cell.endsOver).map((one) => `${people(one.n)} would no longer be over 110% in ${formatMonth(one.ym)}.`);
  const later = [true, false].flatMap((becomes) => {
    const cells = compare.outside.filter((cell) => cell.becomes === becomes);
    const months = [...new Set(cells.map((cell) => cell.ym))].sort();
    const [first, last] = [months[0], months.at(-1)];
    if (first === undefined || last === undefined) return [];
    const when = months.length <= OUTSIDE_NAMED ? months.map(formatMonth).join(', ') : `${count(months.length, 'month')} from ${formatMonth(first)} to ${formatMonth(last)}`;
    return [`${people(new Set(cells.map((cell) => cell.personId)).size)} would ${becomes ? 'become' : 'no longer be'} over-allocated after the months shown: ${when}.`];
  });
  const all = [...added, ...removed, ...later];
  return all.length === 0 ? ['No one becomes over-allocated, and no over-allocation goes away.'] : all;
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

// R4-PASTE (OWN-D152, OWN-D153, UI-709): tasks pasted as text into a project. Pure logic only (no React, no I/O): the text is cut into rows and cells
// the way a spreadsheet writes them to the clipboard, each row is read with the grammars of the task form (`taskForm.ts`), and what can be added becomes
// the `create` operations of one change set. Nothing here decides what the paste does to the plan: that is the server's dry run (OWN-D123).
import { taskNameKey } from '@pp/engine/internal';
import { serverText } from '../../dates.ts';
import type { PreviewData, PreviewOp } from '../../components/entry/preview.ts';
import { secretWords } from '../../components/entry/secretText.ts';
import { TASK_NAME_MAX, TASK_STATUS, readDays, readJiraKeys } from '../project/taskForm.ts';
import { effort, milestoneLabel, milestoneOrder } from '../project/project.ts';
import type { Milestone, Task, UnitContext } from '../project/project.ts';

/** The most rows one paste takes. A longer text is refused whole, with its count. */
export const PASTE_MAX_ROWS = 200;

export type PasteColumn = 'name' | 'days' | 'status' | 'milestone' | 'jira';
/** The order of the columns when the text has no header row. */
export const COLUMN_ORDER: readonly PasteColumn[] = ['name', 'days', 'status', 'milestone', 'jira'];
export const COLUMN_LABEL: Readonly<Record<PasteColumn, string>> = { name: 'Name', days: 'Days', status: 'Status', milestone: 'Milestone', jira: 'Jira keys' };

/** The words a header cell may use for each column, compared without case and with single spaces. */
const HEADER_WORDS: Readonly<Record<PasteColumn, readonly string[]>> = {
  name: ['name', 'task', 'task name', 'title'],
  days: ['days', 'effort days', 'effort', 'loe'],
  status: ['status'],
  milestone: ['milestone', 'for milestone'],
  jira: ['jira keys', 'jira key', 'jira', 'key', 'keys', 'issue key'],
};
/** OWN-D166: the header words of the Days column that name the unit: a bare number under them is days, whatever unit the site shows. */
const SAYS_DAYS: readonly string[] = ['days', 'effort days'];
const columnOfHeader = (cell: string): PasteColumn | null => COLUMN_ORDER.find((column) => HEADER_WORDS[column].includes(cell.toLowerCase())) ?? null;

type Status = Task['status'];
/** The words of a status, compared without case, spaces, hyphens and underscores: the three labels, the stored values, and "To do". */
const STATUS_WORDS: Readonly<Record<string, Status>> = { notstarted: 'not-started', todo: 'not-started', inprogress: 'in-progress', done: 'done' };
const statusLabel = (status: Status): string => TASK_STATUS.find((one) => one.value === status)?.label ?? status;

export type ProblemKind = 'name-missing' | 'name-long' | 'days' | 'status' | 'milestone-none' | 'milestone-many' | 'jira';
export interface RowProblem { kind: ProblemKind; text: string }

export interface PasteRow {
  /** Stays the same while other rows of the text change: the row's cells and which occurrence of them it is. What is unticked or picked is held by it. */
  key: string;
  /** 1 for the first row of tasks; the header row is not counted. */
  number: number;
  /** The cells as they were read, for the text of the rows that were not added. */
  cells: readonly string[];
  name: string;
  days: number | null;
  status: Status;
  milestoneId: string | null;
  /** The milestone cell as pasted; empty when the row names none. */
  milestoneText: string;
  jiraKeys: readonly string[];
  /** What keeps the row from being added. */
  problems: readonly RowProblem[];
  /** What the planner should know and the server accepts. */
  notes: readonly string[];
}

export interface Paste {
  rows: readonly PasteRow[];
  /** The columns of a recognised header row, in its order; null when the text has none and is read by `COLUMN_ORDER`. */
  header: readonly PasteColumn[] | null;
  /** The cells of that header row, every one of them. */
  headerCells: readonly string[] | null;
  /** Header cells that name nothing a task stores (Owner, Start, Finish, …): their cells are not read. */
  ignored: readonly string[];
  /** Rows that hold more cells than are read. */
  extraCells: number;
  /** More than `PASTE_MAX_ROWS` rows: nothing can be added. */
  tooMany: boolean;
}

export interface PasteContext {
  tasks: readonly Pick<Task, 'name'>[];
  milestones: readonly Pick<Milestone, 'id' | 'kind' | 'number' | 'name' | 'date'>[];
  units: UnitContext;
}

const clean = (cell: string): string => cell.normalize('NFC').replace(/\s+/g, ' ').trim();

/**
 * The rows and cells of a text as a spreadsheet copies them: cells are split by tabs and rows by line ends (LF, CRLF or CR). A cell that begins with a
 * double quote and ends with one just before the tab or the line end is a quoted cell: it may hold tabs and line ends, and `""` in it is one quote. A
 * quote that does not close that way is an ordinary character. Rows whose cells are all empty are left out.
 */
export const splitCells = (text: string): string[][] => readCells(text).map((row) => row.map((cell) => cell.value));

/**
 * `marked`: the cell stands in quotes that it does not need: it holds no tab, line end or quote. `task`: and it begins with a space inside them, which no program
 * writes: `leftOver` marks the name of a task so that reads like a header.
 */
interface Cell { value: string; marked: boolean; task: boolean }
function readCells(text: string): Cell[][] {
  const source = text.replace(/\r\n?/g, '\n');
  const rows: Cell[][] = [];
  let row: Cell[] = [];
  let at = 0;
  const endRow = (): void => { if (row.some((cell) => cell.value !== '')) rows.push(row); row = []; };
  while (at <= source.length) {
    let cell: string | null = null;
    let next = at;
    if (source[at] === '"') {
      let end = at + 1;
      let value = '';
      for (;;) {
        const quote = source.indexOf('"', end);
        if (quote === -1) break;
        value += source.slice(end, quote);
        if (source[quote + 1] === '"') { value += '"'; end = quote + 2; continue; }
        const after = source[quote + 1];
        if (after === undefined || after === '\t' || after === '\n') { cell = value; next = quote + 1; }
        break;
      }
    }
    const marked = cell !== null && !/[\t\n"]/.test(cell);
    if (cell === null) {
      const stop = /[\t\n]/.exec(source.slice(at));
      next = stop ? at + stop.index : source.length;
      cell = source.slice(at, next);
    }
    row.push({ value: clean(cell), marked, task: marked && cell.startsWith(' ') });
    if (next >= source.length) { endRow(); break; }
    if (source[next] === '\n') endRow();
    at = next + 1;
  }
  return rows;
}

const namesTasks = (cell: string): boolean => columnOfHeader(cell) === 'name';
/**
 * The first row is a header when one of its cells names the Name column. Every other cell is a column of `HEADER_WORDS` (each once) or is ignored.
 * OWN-D172: such a word in quotes among cells without them is the name of a task. OWN-D173: a row whose cells are all in quotes, one or several and whatever is
 * empty, is a header of a program that quotes every cell; `leftOver` marks the name of a task in another way (`task`).
 */
function headerOf(row: readonly Cell[] | undefined): { columns: (PasteColumn | null)[]; ignored: string[] } | null {
  const quoted = row?.every((cell) => cell.marked || cell.value === '') === true;
  if (!row?.some((cell) => namesTasks(cell.value) && !cell.task && (quoted || !cell.marked))) return null;
  const first = row.map((cell) => cell.value);
  const seen = new Set<PasteColumn>();
  const ignored: string[] = [];
  const columns = first.map((cell) => {
    const column = columnOfHeader(cell);
    if (column !== null && !seen.has(column)) { seen.add(column); return column; }
    if (cell !== '') ignored.push(cell);
    return null;
  });
  return { columns, ignored };
}

function milestoneOf(text: string, milestones: PasteContext['milestones']): { id: string | null; problem: RowProblem | null } {
  if (text === '') return { id: null, problem: null };
  const offered = milestoneOrder(milestones.filter((m) => m.kind === 'milestone') as Milestone[]);
  const key = taskNameKey(text);
  let found = offered.filter((m) => taskNameKey(m.name) === key || taskNameKey(milestoneLabel(m)) === key);
  // by its number, as the page shows it, when no milestone has that name
  const number = /^#?(\d{1,4})$/.exec(text);
  if (found.length === 0 && number) found = offered.filter((m) => m.number === Number(number[1]));
  if (found.length === 1) return { id: found[0]?.id ?? null, problem: null };
  return found.length === 0
    ? { id: null, problem: { kind: 'milestone-none', text: `This project has no milestone "${text}". Choose one, or correct the text.` } }
    : { id: null, problem: { kind: 'milestone-many', text: `${found.length} milestones of this project are named "${text}". Choose one.` } };
}

/** A plain line (one cell, no tab) may begin with a list mark: `- `, `* ` or `• `. */
const withoutBullet = (line: string): string => line.replace(/^[-*•]\s+/, '');

/**
 * The text as rows of tasks. Columns by the header row when there is one, else in the order name, days, status, milestone, Jira keys; only the name
 * is needed. A line without a tab is a name and nothing else: a number at its end is part of the name, never read as days.
 */
export function parsePaste(text: string, context: PasteContext): Paste {
  const read = readCells(text);
  const cells = read.map((row) => row.map((cell) => cell.value));
  const header = headerOf(read[0]);
  const body = header ? cells.slice(1) : cells;
  const columns: readonly (PasteColumn | null)[] = header ? header.columns : COLUMN_ORDER;
  const daysHeader = header ? cells[0]?.[columns.indexOf('days')] : undefined;
  const units: UnitContext = daysHeader !== undefined && SAYS_DAYS.includes(daysHeader.toLowerCase()) ? { ...context.units, units: 'days' } : context.units;
  const existing = new Set(context.tasks.map((task) => taskNameKey(task.name)));
  const firstRowOf = new Map<string, number>();
  const occurrences = new Map<string, number>();
  let extraCells = 0;
  const rows = body.map((row, index): PasteRow => {
    const number = index + 1;
    const raw = row.join('\t');
    const nth = (occurrences.get(raw) ?? 0) + 1;
    occurrences.set(raw, nth);
    const cell = (column: PasteColumn): string => { const at = columns.indexOf(column); return at === -1 ? '' : row[at] ?? ''; };
    if (row.some((value, at) => value !== '' && at >= columns.length)) extraCells += 1;
    const problems: RowProblem[] = [];
    const notes: string[] = [];

    const name = row.length === 1 && !header ? withoutBullet(cell('name')) : cell('name');
    if (name === '') problems.push({ kind: 'name-missing', text: 'This row has no name.' });
    else if ([...name].length > TASK_NAME_MAX) problems.push({ kind: 'name-long', text: `The name has ${[...name].length} characters; it can be at most ${TASK_NAME_MAX}.` });

    const days = readDays(cell('days'), units);
    if (!days.ok) problems.push({ kind: 'days', text: `"${cell('days')}": ${days.error}` });

    const statusText = cell('status');
    const status = statusText === '' ? 'not-started' : STATUS_WORDS[statusText.toLowerCase().replace(/[\s_-]+/g, '')];
    if (status === undefined) problems.push({ kind: 'status', text: `"${statusText}" is not a status. Use Not started, In progress or Done.` });

    const milestone = milestoneOf(cell('milestone'), context.milestones);
    if (milestone.problem) problems.push(milestone.problem);

    const keys = readJiraKeys(cell('jira'));
    if (!keys.ok) problems.push({ kind: 'jira', text: `"${cell('jira')}": ${keys.error}` });

    if (name !== '') {
      const key = taskNameKey(name);
      const first = firstRowOf.get(key);
      if (first !== undefined) notes.push(`Same name as row ${first}.`);
      else firstRowOf.set(key, number);
      if (existing.has(key)) notes.push('The project already has a task with this name.');
    }
    return { key: `${raw}#${nth}`, number, cells: row, name, days: days.ok ? days.value : null, status: status ?? 'not-started', milestoneId: milestone.id, milestoneText: cell('milestone'), jiraKeys: keys.ok ? keys.value : [], problems, notes };
  });
  return { rows, header: header ? header.columns.filter((column): column is PasteColumn => column !== null) : null, headerCells: header ? cells[0] ?? null : null, ignored: header?.ignored ?? [], extraCells, tooMany: rows.length > PASTE_MAX_ROWS };
}

export const isMilestoneProblem = (problem: RowProblem): boolean => problem.kind === 'milestone-none' || problem.kind === 'milestone-many';

/** The rows with the milestones picked in the preview: a pick settles the row's milestone problem. `''` is "No milestone". A pick of a milestone that is gone counts for nothing. */
export function withPicks(rows: readonly PasteRow[], picks: ReadonlyMap<string, string>, milestones: PasteContext['milestones']): PasteRow[] {
  return rows.map((row) => {
    const pick = picks.get(row.key);
    if (pick === undefined || !row.problems.some(isMilestoneProblem)) return row;
    if (pick !== '' && !milestones.some((m) => m.id === pick && m.kind === 'milestone')) return row;
    return { ...row, milestoneId: pick === '' ? null : pick, problems: row.problems.filter((problem) => !isMilestoneProblem(problem)) };
  });
}

/** The rows that are added: no problem, and not unticked. */
export const tickedRows = (rows: readonly PasteRow[], unticked: ReadonlySet<string>): PasteRow[] => rows.filter((row) => row.problems.length === 0 && !unticked.has(row.key));

/**
 * One `create` per row, in the pasted order: the server numbers them after the project's last task in the order of the operations. A Done row is
 * given today as its finish date (OWN-D153); the server takes none by itself (OWN-D86).
 */
export function pasteOperations(rows: readonly PasteRow[], projectId: string, today: string): PreviewOp[] {
  return rows.map((row) => ({
    op: 'create' as const,
    entity: 'tasks' as const,
    data: {
      projectId,
      name: row.name,
      effortDays: row.days,
      milestoneId: row.milestoneId,
      ...(row.status === 'not-started' ? {} : { status: row.status }),
      ...(row.status === 'done' ? { actualFinish: today } : {}),
      ...(row.jiraKeys.length > 0 ? { externalRefs: row.jiraKeys.map((key) => ({ system: 'jira', key, url: null, note: null })) } : {}),
    },
  }));
}

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** "12 rows · 2 need attention · 9 will be added" (UI-709). */
export function summaryText(rows: readonly PasteRow[], ticked: number): string {
  const wrong = rows.filter((row) => row.problems.length > 0).length;
  return [count(rows.length, 'row'), ...(wrong > 0 ? [`${wrong} ${wrong === 1 ? 'needs' : 'need'} attention`] : []), `${ticked} will be added`].join(' · ');
}

export const tooManyText = (rows: number): string => `This text has ${rows} rows. At most ${PASTE_MAX_ROWS} can be pasted at once, so nothing is added. Remove ${count(rows - PASTE_MAX_ROWS, 'row')}, or paste it in parts.`;
const NO_DAYS_NAMED = 3;
/** OWN-D166: the toast: how many tasks were added, how many rows were not, and which tasks have no days (the server says it of one task and names none). */
export function addedText(added: readonly Pick<PasteRow, 'name' | 'days'>[], notAdded: number): string {
  const unsized = added.filter((row) => row.days === null).map((row) => `"${row.name}"`);
  const named = unsized.length > NO_DAYS_NAMED ? `${unsized.slice(0, NO_DAYS_NAMED).join(', ')} and ${unsized.length - NO_DAYS_NAMED} more` : unsized.join(', ');
  return [
    `${count(added.length, 'task')} added.`, ...(notAdded === 0 ? [] : [`${count(notAdded, 'row')} ${notAdded === 1 ? 'was' : 'were'} not added.`]),
    ...(unsized.length === 0 ? [] : unsized.length === 1 ? [`${named} has no days: it counts 0 days.`] : [`${unsized.length} tasks have no days and count 0 days: ${named}.`]),
  ].join(' ');
}

const asCell = (cell: string): string => (cell.startsWith('"') ? `"${cell.replace(/"/g, '""')}"` : cell);
/**
 * OWN-D166: what stays in the dialog after an Add: the rows that could not be added, and with them those that were unticked, as text that reads the same
 * again, under their header; without one, a word that would make the first of them a header stands in quotes (OWN-D172). Null when no row had a problem: what was only unticked was left out on purpose. `unticked` is given for the keys of the new text.
 */
export function leftOver(paste: Pick<Paste, 'headerCells'>, rows: readonly PasteRow[], unticked: ReadonlySet<string>): { text: string; unticked: Set<string>; rows: number } | null {
  if (!rows.some((row) => row.problems.length > 0)) return null;
  const left = rows.filter((row) => row.problems.length > 0 || unticked.has(row.key));
  const off = new Set<string>();
  const seen = new Map<string, number>();
  for (const row of left) {
    const raw = row.cells.join('\t');
    const nth = (seen.get(raw) ?? 0) + 1;
    seen.set(raw, nth);
    if (unticked.has(row.key)) off.add(`${raw}#${nth}`);
  }
  const asFirst = (cell: string): string => (paste.headerCells === null && namesTasks(cell) ? `" ${cell}"` : asCell(cell));
  return { text: [...(paste.headerCells ? [paste.headerCells] : []), ...left.map((row) => row.cells)].map((cells, at) => cells.map(at === 0 ? asFirst : asCell).join('\t')).join('\n'), unticked: off, rows: left.length };
}

/** What one row holds besides its name, as the Tasks table would show it: "3 d · In progress · 2. Built · ABC-12". */
export function rowValues(row: PasteRow, context: Pick<PasteContext, 'milestones' | 'units'>): string {
  const milestone = context.milestones.find((m) => m.id === row.milestoneId);
  return [
    row.days === null ? 'No days: counts 0 days' : effort(row.days, context.units),
    statusLabel(row.status),
    milestone ? milestoneLabel(milestone) : 'No milestone',
    ...(row.jiraKeys.length > 0 ? [row.jiraKeys.join(', ')] : []),
  ].join(' · ');
}

/** The milestones the picker of a row offers, as the task form does: "No milestone", then the project's milestones in their order (never a deadline). */
export function pickOptions(milestones: PasteContext['milestones']): { value: string; label: string }[] {
  return [{ value: '', label: 'No milestone' }, ...milestoneOrder(milestones.filter((m) => m.kind === 'milestone') as Milestone[]).map((m) => ({ value: m.id, label: milestoneLabel(m) }))];
}

/** What only this dialog can say about the ticked rows, before the server's dates: the finish date a Done row is given. */
export function doneLine(rows: readonly PasteRow[], todayText: string): string | null {
  const done = rows.filter((row) => row.status === 'done').length;
  return done === 0 ? null : `${count(done, 'task is', 'tasks are')} Done: ${done === 1 ? 'its' : 'their'} finish date is set to today, ${todayText}.`;
}

type SideEffects = PreviewData['sideEffects'];
/** OWN-D50, in words: the first task with days replaces the size entered on the project. Read from the server's side effects, never worked out here. */
export function sizeLine(sideEffects: SideEffects, projectId: string, units: UnitContext): string | null {
  const of = (field: string) => sideEffects.find((effect) => effect.entity === 'projects' && effect.id === projectId && effect.field === field);
  const size = of('sizeDays');
  const remaining = of('remainingDays');
  if (typeof size?.before === 'number' && (size.after ?? null) === null) {
    return `These are the project's first tasks with days: its entered Scope of ${effort(size.before, units)} is replaced by the sum of the tasks' days${typeof remaining?.before === 'number' ? `, and its remaining days (${effort(remaining.before, units)}) are cleared` : ''}.`;
  }
  return typeof remaining?.before === 'number' && (remaining.after ?? null) === null ? `These are the project's first tasks with days: its remaining days (${effort(remaining.before, units)}) are cleared; they are counted from the tasks.` : null;
}

/** The warnings of the dry run that the rows do not already say (a task without days, a name used twice), each once. */
export function warningLines(warnings: PreviewData['warnings']): string[] {
  const lines: string[] = [];
  for (const warning of warnings) {
    if (warning.code === 'task.unsized' || warning.code === 'task.name_duplicate') continue;
    const text = serverText(warning.message);
    if (!lines.includes(text)) lines.push(text);
  }
  return lines;
}

export interface Refusal { /** By row key: what the server said about that row. */ rows: ReadonlyMap<string, readonly string[]>; /** What it said about the set as a whole. */ general: readonly string[] }
interface ServerError { path?: string | undefined; code?: string | undefined; message?: string | undefined; operationIndex?: unknown }

/**
 * A refusal of the server in its own words, each error at the row whose operation it names. A text shaped like a secret is said the way every form
 * says it (UI-908). The whole set is refused: one bad row saves nothing.
 */
export function refusalOf(errors: readonly ServerError[] | undefined | null, detail: string, sent: readonly PasteRow[]): Refusal {
  const rows = new Map<string, string[]>();
  const general: string[] = [];
  for (const error of errors ?? []) {
    const index = typeof error.operationIndex === 'number' ? error.operationIndex : (/^\/operations\/(\d+)(?:\/|$)/.exec(error.path ?? '') ?? [])[1];
    const row = index === undefined ? undefined : sent[Number(index)];
    const text = secretWords(error.code ?? '') ?? serverText(error.message ?? '');
    if (text === '') continue;
    const lines = row ? rows.get(row.key) ?? rows.set(row.key, []).get(row.key) ?? [] : general;
    if (!lines.includes(text)) lines.push(text);
  }
  if (rows.size === 0 && general.length === 0) general.push(serverText(detail) || 'The server did not accept these tasks.');
  return { rows, general };
}

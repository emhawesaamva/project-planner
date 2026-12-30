// OWN-D132 (OWN-D124): the pure part of the Capacity dialog: the rows as they are typed, what they read as, and what a change does to the plan in
// words. The history is saved whole (`PUT /people/{personId}/capacity`), so every rule here is about the whole list.
import { loadPair } from '@pp/engine/internal';
import { copyOfStored, hasBidi, membersCut } from '@pp/schema/sent-text';
import type { components } from '../../api/generated/schema';
import { cutLine } from '../../components/entry/cutLine.ts';
import { dateFieldText, parseDateField } from '../../components/entry/fieldParse.ts';
import type { FieldParse } from '../../components/entry/fieldParse.ts';
import { numberText } from '../../components/entry/numberInput.ts';
import type { PreviewData, PreviewOp } from '../../components/entry/preview.ts';
import { secretError } from '../../components/entry/secretText.ts';
import { formatMonth } from '../../dates.ts';

type PersonDoc = components['schemas']['PeopleListData'][number];
export type CapacityRow = PersonDoc['capacity'][number];
export type LoadImpact = NonNullable<PreviewData['impact']>['load'];
export type CellChange = LoadImpact['changedCells'][number];

/** One row as typed. `unset`: it was stored without a percentage ("not set, counted as 100%"), so it may stay empty. */
export interface CapacityLine { key: string; from: string; percent: string; note: string; unset: boolean }
export type LineField = 'from' | 'percent' | 'note';
export type LineErrors = Partial<Record<LineField, string>>;

/** The words of `capacity.percent_range` (a unit test keeps them equal to the engine's). */
export const PERCENT_RANGE = 'Capacity must be from 0 to 100.';
export const PERCENT_DECIMALS = 'Capacity can have at most 1 decimal.';
export const DAY_TAKEN = 'Another row starts on this day.';
export const START_TAKEN = 'Another row already counts from the start. Enter a date.';

/** `60`, `60%`, `87.5`; 0 is "not available" (OWN-D48). An empty field is refused, unless the row was stored without a percentage. */
export function parseCapacity(text: string, unset = false): FieldParse<number | null> {
  const cleaned = text.trim().replace(/\s+/g, '');
  if (cleaned === '' && unset) return { ok: true, value: null };
  const match = /^(\d{1,6})(\.\d+)?%?$/.exec(cleaned);
  const value = match ? Number(`${match[1]}${match[2] ?? ''}`) : Number.NaN;
  if (!(value >= 0 && value <= 100)) return { ok: false, error: PERCENT_RANGE };
  if ((match?.[2] ?? '').length > 2) return { ok: false, error: PERCENT_DECIMALS };
  return { ok: true, value };
}
/** An empty From is "from the start". */
export const parseFrom = (text: string, today: string): FieldParse<string | null> => parseDateField(text, { today }, true);

const byFrom = (a: string | null, b: string | null): number => (a === b ? 0 : a === null ? -1 : b === null ? 1 : a < b ? -1 : 1);

export const linesOf = (rows: readonly CapacityRow[]): CapacityLine[] => [...rows].sort((a, b) => byFrom(a.from, b.from))
  .map((row, index) => ({ key: `row${index}`, from: dateFieldText(row.from), percent: numberText(row.percent), note: row.note ?? '', unset: row.percent === null }));

/** A row that was added and not typed in yet. */
const untouched = (line: CapacityLine): boolean => !line.unset && line.from.trim() === '' && line.percent.trim() === '' && line.note.trim() === '';

/** The rows in date order, each date written out as it reads; a date that cannot be read, and a row nothing was typed in, stay at the end. */
export function sortLines(lines: readonly CapacityLine[], today: string): CapacityLine[] {
  const read = lines.map((line) => ({ line, from: parseFrom(line.from, today) }));
  const placed = read.flatMap(({ line, from }) => (from.ok && !untouched(line) ? [{ line: { ...line, from: dateFieldText(from.value) }, from: from.value }] : []));
  return [...placed.sort((a, b) => byFrom(a.from, b.from)).map((entry) => entry.line), ...read.filter(({ line, from }) => !from.ok || untouched(line)).map(({ line }) => line)];
}

/** What is wrong with each row, by its key; a row with nothing wrong is not in the answer. `opened`: the notes that were there, which are not checked again. */
export function lineErrors(lines: readonly CapacityLine[], today: string, opened: readonly CapacityLine[] = []): Record<string, LineErrors> {
  const taken = new Set<string>();
  const out: Record<string, LineErrors> = {};
  for (const line of lines) {
    const errors: LineErrors = {};
    const from = parseFrom(line.from, today);
    if (!from.ok) errors.from = from.error;
    else if (taken.has(from.value ?? '')) errors.from = from.value === null ? START_TAKEN : DAY_TAKEN;
    else taken.add(from.value ?? '');
    const percent = parseCapacity(line.percent, line.unset);
    if (!percent.ok) errors.percent = percent.error;
    const secret = opened.find((other) => other.key === line.key)?.note === line.note ? null : secretError(line.note);
    if (secret !== null) errors.note = secret;
    if (Object.keys(errors).length > 0) out[line.key] = errors;
  }
  return out;
}

/** The history the rows say, in date order; null while a row is wrong. */
export function rowsOf(lines: readonly CapacityLine[], today: string, opened: readonly CapacityLine[] = []): CapacityRow[] | null {
  if (Object.keys(lineErrors(lines, today, opened)).length > 0) return null;
  return lines.map((line): CapacityRow => {
    const from = parseFrom(line.from, today);
    const percent = parseCapacity(line.percent, line.unset);
    // OWN-D176: a note nobody touched goes along as a copy of the stored one, without what the server refuses and nobody sees; a typed one is sent as it is
    const note = (opened.find((other) => other.key === line.key)?.note === line.note ? copyOfStored(line.note) : line.note).trim();
    return { from: from.ok ? from.value : null, percent: percent.ok ? percent.value : null, note: note === '' ? null : note };
  }).sort((a, b) => byFrom(a.from, b.from));
}

const plain = (rows: readonly CapacityRow[]): string => JSON.stringify([...rows].sort((a, b) => byFrom(a.from, b.from)).map((row) => [row.from, row.percent, copyOfStored(row.note)]));
export const sameRows = (a: readonly CapacityRow[], b: readonly CapacityRow[]): boolean => plain(a) === plain(b);

/** Owner 2026-12-30: said when a note loses characters with the save of the history, one nobody touched or a typed one; null while there is nothing to save. */
export function capacityCut(lines: readonly CapacityLine[], today: string, opened: readonly CapacityLine[], stored: readonly CapacityRow[]): string | null {
  const rows = rowsOf(lines, today, opened);
  if (rows === null || sameRows(rows, stored)) return null;
  return cutLine(lines.filter((line) => (opened.some((other) => other.key === line.key && other.note === line.note) ? membersCut({ note: line.note }).length > 0 : hasBidi(line.note)))
    .map((line) => `the note of the row from ${line.from.trim() === '' ? 'the start' : line.from.trim()}`));
}

/** Whether the dialog holds an edit: other rows than it opened with, or something that cannot be read yet. */
export function linesChanged(opened: readonly CapacityLine[], lines: readonly CapacityLine[], stored: readonly CapacityRow[], today: string): boolean {
  const rows = rowsOf(lines, today, opened);
  if (rows !== null) return !sameRows(rows, stored);
  const typed = (list: readonly CapacityLine[]): string => JSON.stringify(list.map((line) => [line.from, line.percent, line.note]));
  return typed(lines) !== typed(opened);
}

/** The operation the preview is asked about: a `people` update with the whole history. */
export const capacityOperation = (person: { id: string; version: number }, capacity: readonly CapacityRow[]): PreviewOp[] => [{ op: 'update', entity: 'people', id: person.id, expectedVersion: person.version, data: { capacity } }];

// ---- what a change does to the load ----

/** `2027-02` -> `Feb 27`, as the columns of the table of Workload are headed. */
export const monthLabel = (ym: string): string => `${formatMonth(ym).slice(0, 3)} ${ym.slice(2, 4)}`;

const figures = (change: CellChange): string => { const pair = loadPair(change); return `${pair.before} → ${pair.after}`; };
export const CELLS_NAMED = 6;
/** "Load: Avery Feb 27 47% → 50%, Avery Mar 27 0% → 6%": the cells of the table of Workload that change, up to six by name. */
export function loadSentence(load: Pick<LoadImpact, 'changedCells'>): string {
  const cells = load.changedCells;
  if (cells.length === 0) return 'No load changes';
  const named = cells.slice(0, CELLS_NAMED).map((change) => `${change.name} ${monthLabel(change.ym)} ${figures(change)}`);
  const more = cells.length - named.length;
  return `Load: ${named.join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
}

/**
 * Whether this person becomes or stops being over-allocated (the server's rule, OWN-D74). Owner 2026-12-30: the preview reads every month with load, so someone who
 * is over-allocated in a far month before and after the change can still gain or lose a month: the cells say so. Null when nothing changes.
 */
export function overChange(load: Pick<LoadImpact, 'changedCells' | 'overAllocatedBefore' | 'overAllocatedAfter'>, personId: string): 'becomes' | 'stops' | 'more' | 'fewer' | 'other' | null {
  const [before, after] = [load.overAllocatedBefore.includes(personId), load.overAllocatedAfter.includes(personId)];
  if (before !== after) return after ? 'becomes' : 'stops';
  if (!before) return null;
  const own = load.changedCells.filter((cell) => cell.personId === personId);
  const [gained, lost] = [own.some((cell) => cell.overAfter && !cell.overBefore), own.some((cell) => cell.overBefore && !cell.overAfter)];
  return gained && lost ? 'other' : gained ? 'more' : lost ? 'fewer' : null;
}
export const OVER_WORDS = { becomes: 'becomes over-allocated', stops: 'is no longer over-allocated', more: 'becomes over-allocated in more months', fewer: 'is over-allocated in fewer months', other: 'is over-allocated in other months' } as const;

/** What of the Workload page is on screen behind the dialog. */
export interface LoadView { months: readonly string[]; filtered: boolean }
/** Why the table behind the dialog does not show every new figure: the preview always covers the months from today on that have load, of all projects. */
export function viewSentences(load: Pick<LoadImpact, 'months'>, view: LoadView | undefined): string[] {
  if (view === undefined) return [];
  if (view.filtered) return ['The table is filtered by project, so it does not show the new figures'];
  const first = load.months[0];
  const last = load.months.at(-1);
  return first !== undefined && last !== undefined && view.months.some((month) => !load.months.includes(month)) ? [`The load preview covers ${monthLabel(first)} to ${monthLabel(last)} only`] : [];
}
/** The new figures the table shows, by `cellKey`. None while the table counts only some projects: its figures are not the ones of the preview. */
export function overlayOf(load: Pick<LoadImpact, 'changedCells'> | null, view: LoadView, key: (rowKey: string, ym: string) => string): ReadonlyMap<string, CellChange> {
  return new Map(load === null || view.filtered ? [] : load.changedCells.map((change): [string, CellChange] => [key(change.rowKey, change.ym), change]));
}

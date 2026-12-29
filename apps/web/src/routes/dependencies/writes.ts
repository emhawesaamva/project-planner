// R2-DEPS (OWN-D127): the writes of the Dependencies screen and the rules of its two dialogs. No React here. One line of the tracker can stand for
// dependencies of several projects, so every write is ONE change set (`changes.apply`, all or nothing) with an update per dependency, each with the
// version it was read at. No reason is sent: a write from the signed-in owner needs none (REL-AC-08). The dates, the owner choices and the words
// of a refusal are those of the project page's dependency form.
import { api, unwrap, unwrapRead } from '../../api/client';
import type { Written } from '../../api/writes.ts';
import { once } from '../../components/entry/attempt.ts';
import { CONFLICT_MESSAGE, parseDateField } from '../../components/entry/index.ts';
import type { DateContext, EntryFailure, FieldParse } from '../../components/entry/index.ts';
import { dateFieldText } from '../../components/entry/fieldParse.ts';
import { formatDate } from '../../dates.ts';
import { OWNER_TEXT, dependencyFailure, ownerOptions, readResolvedOn } from '../project/dependencyForm.ts';
import type { DependencyField } from '../project/dependencyForm.ts';
import type { Dependency } from '../project/project.ts';
import { isRestricted, milestoneText, needFromText } from './tracker.ts';
import type { TrackerGroup, TrackerRow } from './tracker.ts';

export type Dates = Pick<DateContext, 'today' | 'fiscalYearStartMonth'>;
export type StoredLineRow = Pick<Dependency, 'id' | 'version' | 'status' | 'needBy' | 'ownerId' | 'ownerText'>;
export interface LineOperation { op: 'update'; entity: 'dependencies'; id: string; expectedVersion: number; data: Record<string, unknown> }

export const lineName = (group: TrackerGroup): string => (isRestricted(group) ? 'Restricted project' : group.name);

/** "Beta Migration, Alpha Upgrade": the projects of the rows, each once. */
export const projectNames = (rows: readonly Pick<TrackerRow, 'projectTitle'>[]): string => [...new Set(rows.map((row) => row.projectTitle))].join(', ');

const countText = (count: number): string => `${count} ${count === 1 ? 'dependency' : 'dependencies'}`;

/** OWN-D173: with a key, as every change set (`attempt.ts`): sent again after a lost answer it gets that answer, and not "Already resolved by another user". */
export async function applyLine(operations: LineOperation[]): Promise<Written> {
  const body = { operations };
  return once(JSON.stringify(body), undefined, ({ key }) => unwrap(api.POST('/changes', { params: { header: { 'Idempotency-Key': key } }, body })));
}

/** The dependencies behind a line as they are stored: the tracker gives the date and the owner it worked out, not the ones that were entered. */
export async function readLine(ids: readonly string[]): Promise<StoredLineRow[]> {
  return await Promise.all(ids.map(async (dependencyId) => (await unwrapRead(() => api.GET('/dependencies/{dependencyId}', { params: { path: { dependencyId } } }))).data));
}

// ---- Resolve ----------------------------------------------------------------------------------------------------------------

export interface ResolveValues extends Record<string, string> { resolvedOn: string; rows: string }
export const PROJECT_REQUIRED = 'Choose at least one project.';

export const tickedRows = (group: TrackerGroup, values: ResolveValues): TrackerRow[] => { const ids = values.rows.split(','); return group.rows.filter((row) => ids.includes(row.dependencyId)); };
export const resolveInitial = (group: TrackerGroup): ResolveValues => ({ resolvedOn: '', rows: group.rows.map((row) => row.dependencyId).join(',') });
export const rowOptions = (group: TrackerGroup): { value: string; label: string }[] => group.rows.map((row) => ({ value: row.dependencyId, label: `${row.projectTitle}, ${milestoneText(row)}` }));

export function validateResolve(group: TrackerGroup, values: ResolveValues, dates: Dates): Partial<Record<keyof ResolveValues & string, string>> {
  const read = readResolvedOn(values.resolvedOn, dates);
  return { ...(read.ok ? {} : { resolvedOn: read.error }), ...(tickedRows(group, values).length > 0 ? {} : { rows: PROJECT_REQUIRED }) };
}

/** No date typed: none is sent and the server uses today. */
export function resolveOperations(group: TrackerGroup, values: ResolveValues, dates: Dates): LineOperation[] {
  const read = readResolvedOn(values.resolvedOn, dates);
  const resolvedOn = read.ok ? read.value : null;
  return tickedRows(group, values).map((row) => ({
    op: 'update', entity: 'dependencies', id: row.dependencyId, expectedVersion: row.dependencyVersion, data: { status: 'resolved', ...(resolvedOn === null ? {} : { resolvedOn }) },
  }));
}

export function resolvedText(group: TrackerGroup, count: number): string {
  const what = `"${lineName(group)}" resolved`;
  if (group.rows.length === 1) return `Dependency ${what}.`;
  return count === group.rows.length ? `${what} for all ${count} dependencies.` : `${what} for ${count} of ${group.rows.length} dependencies.`;
}

// ---- Needed by and owner ----------------------------------------------------------------------------------------------------

export interface LineValues extends Record<string, string> { needBy: string; owner: string; ownerText: string }
/** The owner choice of a line whose dependencies have different owners: each keeps its own until another choice is made. */
export const KEEP_OWNERS = '__keep';

/** What the dialog opened with. `null` for a value that differs between the dependencies of the line. */
export interface LineStart {
  group: TrackerGroup;
  records: readonly StoredLineRow[];
  /** The dependencies a needed-by date counts for: an event with a calendar window takes its date from the window, whatever is entered. */
  datedIds: readonly string[];
  needBy: { value: string | null } | null;
  owner: { ownerId: string | null; ownerText: string | null } | null;
}

export function lineStart(group: TrackerGroup, records: readonly StoredLineRow[]): LineStart {
  const datedIds = group.rows.filter((row) => row.needFrom !== 'window').map((row) => row.dependencyId);
  const dates = new Set(records.filter((record) => datedIds.includes(record.id)).map((record) => record.needBy));
  const [first] = records;
  const sameOwner = first !== undefined && records.every((record) => record.ownerId === first.ownerId && (record.ownerText ?? null) === (first.ownerText ?? null));
  return {
    group,
    records,
    datedIds,
    needBy: dates.size > 1 ? null : { value: [...dates][0] ?? null },
    owner: sameOwner ? { ownerId: first.ownerId, ownerText: first.ownerText ?? null } : null,
  };
}

export function lineValues(start: LineStart): LineValues {
  const { owner } = start;
  return {
    needBy: dateFieldText(start.needBy?.value),
    owner: owner === null ? KEEP_OWNERS : owner.ownerId ?? (owner.ownerText ? OWNER_TEXT : ''),
    ownerText: owner?.ownerText ?? '',
  };
}

export const settleLine = (next: LineValues, changed: keyof LineValues & string): LineValues => (changed === 'owner' && next.owner !== OWNER_TEXT ? { ...next, ownerText: '' } : next);

export function lineOwnerOptions(start: LineStart, people: Parameters<typeof ownerOptions>[0], current: string): { value: string; label: string }[] {
  const options = ownerOptions(people, current);
  return start.owner === null ? [{ value: KEEP_OWNERS, label: 'Keep the owner each one has' }, ...options] : options;
}

/** Read once for the whole line: "+2w" is the same day for every dependency. */
export const readLineNeedBy = (start: LineStart, values: LineValues, dates: Dates): FieldParse<string | null> => parseDateField(values.needBy, { ...dates, reference: start.needBy?.value ?? null }, true);

export function validateLine(start: LineStart, values: LineValues, dates: Dates): Partial<Record<keyof LineValues & string, string>> {
  const needBy = readLineNeedBy(start, values, dates);
  return {
    ...(needBy.ok ? {} : { needBy: needBy.error }),
    ...(values.owner === OWNER_TEXT && values.ownerText.trim() === '' ? { ownerText: "Type the owner's name, or choose No owner." } : {}),
  };
}

/** An update for each dependency that differs from what the form says, with the changed fields only. Different values left as they were are kept. */
export function lineOperations(start: LineStart, values: LineValues, dates: Dates): LineOperation[] {
  const read = readLineNeedBy(start, values, dates);
  const keepDates = !read.ok || (start.needBy === null && read.value === null);
  const keepOwners = values.owner === KEEP_OWNERS;
  const ownerId = values.owner === '' || values.owner === OWNER_TEXT ? null : values.owner;
  const ownerText = values.owner === OWNER_TEXT ? values.ownerText.normalize('NFC').trim() : null;
  const operations: LineOperation[] = [];
  for (const record of start.records) {
    const data: Record<string, unknown> = {};
    if (!keepDates && start.datedIds.includes(record.id) && read.value !== record.needBy) data.needBy = read.value;
    // both halves together: a person and a typed name exclude each other, and after a conflict the other half may have been set by someone else
    if (!keepOwners && (ownerId !== record.ownerId || ownerText !== (record.ownerText ?? null))) Object.assign(data, { ownerId, ownerText });
    if (Object.keys(data).length > 0) operations.push({ op: 'update', entity: 'dependencies', id: record.id, expectedVersion: record.version, data });
  }
  return operations;
}

/** What the tracker shows now, where the field alone does not say it. */
export function needByHint(start: LineStart): string | undefined {
  const { group } = start;
  if (start.datedIds.length === 0) return 'The date comes from the calendar window, so none is entered here.';
  if (start.needBy === null) {
    const now = group.rows.filter((row) => start.datedIds.includes(row.dependencyId)).map((row) => `${row.projectTitle} ${formatDateOr(start.records.find((record) => record.id === row.dependencyId)?.needBy)}`);
    return `Now: ${now.join('; ')}. A date here replaces them all. Leave it empty to keep them.`;
  }
  if (start.needBy.value === null && group.need !== null) return `Now ${formatDate(group.need)}, ${needFromText(group)}. A date here is used instead.`;
  return undefined;
}
const formatDateOr = (date: string | null | undefined): string => (date ? formatDate(date) : 'no date');

export function ownerHint(start: LineStart): string | undefined {
  const { group } = start;
  if (start.owner === null) return `Now: ${group.rows.map((row) => `${row.projectTitle} ${row.owner !== '' && row.ownerFrom === '' ? row.owner : 'no owner'}`).join('; ')}.`;
  if (start.owner.ownerId === null && start.owner.ownerText === null && group.owners.length > 0) return `Now ${group.owners.join(', ')} (${group.ownerFrom}). An owner here is used instead.`;
  return undefined;
}

export const savedText = (group: TrackerGroup, count: number): string => `Dependency "${lineName(group)}" saved${group.rows.length > 1 ? ` (${countText(count)})` : ''}.`;

// ---- Refusals ---------------------------------------------------------------------------------------------------------------

/**
 * After a version conflict was said, the next press means "keep mine": the same updates with the versions the page has read since (`rows`, the
 * tracker's rows now). A dependency that is not on the tracker any more keeps the version it was opened at, so it is refused again, never overwritten.
 */
export function withLatest(operations: readonly LineOperation[], rows: readonly Pick<TrackerRow, 'dependencyId' | 'dependencyVersion'>[]): LineOperation[] {
  return operations.map((one) => ({ ...one, expectedVersion: rows.find((row) => row.dependencyId === one.id)?.dependencyVersion ?? one.expectedVersion }));
}

export const ALREADY_RESOLVED = 'Already resolved by another user';
export const NOT_OPEN = 'This dependency is no longer open.';

/** A refused write in words. A refusal of anything but the needed-by date is said above the form: its field may not be shown. */
export function lineFailure(error: unknown, kind: 'resolve' | 'edit'): EntryFailure<DependencyField> {
  const failure = dependencyFailure(error, 'save');
  if (failure.conflict) {
    const status = failure.current?.status;
    const again = kind === 'resolve' ? 'Resolve again to resolve it as it is now, or Cancel.' : 'Save again to keep your values, or Cancel to see theirs.';
    if (status === 'resolved') return { ...failure, message: `${ALREADY_RESOLVED}. Nothing was saved. Cancel to see the latest.` };
    if (status === 'superseded') return { ...failure, message: `${NOT_OPEN} Nothing was saved. Cancel to see the latest.` };
    return { ...failure, message: `${CONFLICT_MESSAGE}. ${again}` };
  }
  const fields: EntryFailure<DependencyField>['fields'] = {};
  const lines = failure.message === '' ? [] : [failure.message];
  for (const [field, text] of Object.entries(failure.fields) as [DependencyField, string][]) {
    if (kind === 'edit' && field === 'needBy') fields[field] = text;
    else lines.push(text);
  }
  return { ...failure, message: lines.join(' '), fields };
}

// P8: pure helpers of the Dependencies screen (UI-520..522). No React, no DOM; unit-tested in `tracker.test.ts`.
// The engine decides every state, date and note (BR-DEPTRACK); this module only chooses words and groups lines.
import { formatDate, serverText } from '../../dates.ts';
import type { components } from '../../api/generated/schema';

export type TrackerData = components['schemas']['PlanDependencyTrackerData'];
export type TrackerGroup = TrackerData['groups'][number];
export type TrackerRow = TrackerGroup['rows'][number];
export type SectionState = TrackerGroup['state'];

/** UI-521: the section order. */
export const SECTION_ORDER: readonly SectionState[] = ['overdue', 'soon', 'later', 'nodate', 'done'];

const HINTS: Record<SectionState, string> = {
  overdue: 'The needed-by date has passed and the dependency is still open.',
  soon: 'Needed within the window before the date shown above the sections.',
  later: 'Needed after that window.',
  nodate: 'No needed-by date and no milestone with a date to take one from. Add a date or tie it to a milestone.',
  done: 'The milestone it blocks, or the work it waits for, is done. Resolve it, or tie it to the milestone that still needs it.',
};

export function sectionTitle(state: SectionState, soonDays: number | null): string {
  switch (state) {
    case 'overdue': return 'Overdue';
    case 'soon': return soonDays === null ? 'Due soon' : `Due in the next ${soonDays} days`;
    case 'later': return 'Later';
    case 'nodate': return 'No date';
    case 'done': return 'Tied to finished work';
  }
}

export function sectionHint(state: SectionState, soonUntil: string | null): string {
  if (state === 'soon') return soonUntil ? `Needed by ${formatDate(soonUntil)} or earlier.` : HINTS.soon;
  if (state === 'later') return soonUntil ? `Needed after ${formatDate(soonUntil)}.` : HINTS.later;
  return HINTS[state];
}

/** The tiles of UI-520 (the "Open" tile clears the view). `noOwner` counts open lines without an owner. */
export type TileKey = 'open' | 'overdue' | 'soon' | 'nodate' | 'noOwner' | 'done';
export const TILE_ORDER: readonly TileKey[] = ['open', 'overdue', 'soon', 'nodate', 'noOwner', 'done'];

export function tileLabel(tile: TileKey, soonDays: number | null): string {
  switch (tile) {
    case 'open': return 'Open';
    case 'overdue': return 'Overdue';
    case 'soon': return soonDays === null ? 'Due soon' : `Due in ${soonDays} days`;
    case 'nodate': return 'No date';
    case 'noOwner': return 'No owner';
    case 'done': return 'Tied to finished work';
  }
}

/** The tile whose view the URL names (`show`); anything else is "Open" (everything). */
export function parseShow(value: string | null): Exclude<TileKey, 'open'> | null {
  return value === 'overdue' || value === 'soon' || value === 'nodate' || value === 'noOwner' || value === 'done' ? value : null;
}

/** Applies a tile's view to the groups: a section tile keeps that section, "No owner" keeps open lines without an owner. */
export function groupsForShow(groups: readonly TrackerGroup[], show: Exclude<TileKey, 'open'> | null): TrackerGroup[] {
  if (show === null) return [...groups];
  if (show === 'noOwner') return groups.filter((g) => g.state !== 'done' && g.owners.length === 0);
  return groups.filter((g) => g.state === show);
}

/** The groups of each section in the engine's order (need ascending, null last, then first appearance). */
export function bySection(groups: readonly TrackerGroup[]): Map<SectionState, TrackerGroup[]> {
  const map = new Map<SectionState, TrackerGroup[]>();
  for (const state of SECTION_ORDER) {
    const list = groups.filter((g) => g.state === state);
    if (list.length > 0) map.set(state, list);
  }
  return map;
}

/** UI-522: the "needed by" source, from the row whose `dependencyId` is the group's `firstDependencyId`. Empty when there is none. */
export function needFromText(group: TrackerGroup): string {
  const row = group.rows.find((r) => r.dependencyId === group.firstDependencyId);
  if (!row) return '';
  switch (row.needFrom) {
    case 'milestone': return `date of ${row.projectTitle} milestone ${row.milestoneNumber ?? ''}`.trim();
    case 'window': return row.windowFinish ? `window to ${formatDate(row.windowFinish)}` : 'window';
    case 'page': return 'needed-by date on the dependency';
    default: return '';
  }
}

/** UI-522 Notes: the rows' notes and close reasons, de-duplicated in order of appearance. */
export function noteTexts(group: TrackerGroup): string[] {
  const out: string[] = [];
  for (const row of group.rows) for (const raw of [...row.notes, row.close]) { const text = serverText(raw); if (text !== '' && !out.includes(text)) out.push(text); }
  return out;
}

export const isRestricted = (group: TrackerGroup): boolean => group.key.endsWith('restricted');

/** A test-id and DOM-id safe form of a group key (`vendor|vendor licence key` -> `vendor-vendor-licence-key`). */
export const lineSlug = (key: string): string => key.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** What a row of a line waits on: "milestone 2" or "no milestone". */
export const milestoneText = (row: TrackerRow): string => (row.milestoneNumber === null ? 'no milestone' : `milestone ${row.milestoneNumber}`);

// ---- URL state (UC-42): every toggle is worked out from the live URL, so two quick clicks are two changes --------------------------

/** The dependency types the URL names (`type`, repeated or comma-separated), each once, unknown values dropped. */
export function parseTypes(params: URLSearchParams, known: readonly string[]): string[] {
  const values = params.getAll('type').flatMap((value) => value.split(',')).map((value) => value.trim());
  return [...new Set(values.filter((value) => known.includes(value)))];
}

/** The type list after one tick of a type's box: removed when it was there, added at the end when it was not. */
export const toggleType = (types: readonly string[], type: string): string[] => (types.includes(type) ? types.filter((t) => t !== type) : [...types, type]);

/** The `show` value after a tile is pressed: "Open", or the tile that is already showing, goes back to everything (null). */
export function nextShow(current: Exclude<TileKey, 'open'> | null, tile: TileKey): Exclude<TileKey, 'open'> | null {
  return tile === 'open' || current === tile ? null : tile;
}

// ---- OWN-D168: the Person filter as "owner only" (`role=owner` beside `person`); without it the filter is the server's: the projects the person is on or owns a dependency of

export const parseOwnerOnly = (params: URLSearchParams): boolean => params.get('role') === 'owner';

/** Whether the Owner cell of the line names one of the people; `none` is a line without an owner. The team that stands in for an owner is one text of several names. */
export function ownedBy(group: TrackerGroup, names: ReadonlySet<string>, none: boolean): boolean {
  if (group.owners.length === 0) return none;
  return group.rows.some((row) => names.has(row.owner) || (row.ownerFrom !== '' && row.owner.split(', ').some((name) => names.has(name))));
}

/** The answer with those lines only, whole, and the totals of the tiles counted over them as the server counts them. */
export function ownersOnly(data: TrackerData, names: ReadonlySet<string>, none: boolean): TrackerData {
  const groups = data.groups.filter((group) => ownedBy(group, names, none));
  const inState = (state: SectionState): number => groups.filter((group) => group.state === state).length;
  const open = groups.filter((group) => group.state !== 'done');
  const counts = { rows: groups.reduce((sum, group) => sum + group.rows.length, 0), open: open.length, overdue: inState('overdue'), soon: inState('soon'), later: inState('later'), nodate: inState('nodate'), done: inState('done'), noOwner: open.filter((group) => group.owners.length === 0).length };
  return { ...data, groups, counts };
}

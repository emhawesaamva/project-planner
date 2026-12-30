// Owner 2026-12-30: sort and filter of the project table of What if. No React and no DOM; unit-tested. A filter hides rows of this table and nothing else: what is
// hidden keeps its what-if start and stays in the figures, the load and Apply all.
import { workingDayShift } from '@pp/engine/internal';
import { clearFilters, planQuery } from '../../components/index.ts';
import type { FilterState } from '../../components/index.ts';
import { hasCustomLifecycle, isUnfiltered } from '../../components/filters.ts';
import { sortValueOf } from '../projects/projects.ts';
import type { ProjectRow } from '../projects/projects.ts';
import { endOf } from './whatif.ts';
import type { Impact } from './whatif.ts';

/** The columns of the table, by their key in the `sort` of the URL. */
export const SORT_KEYS = ['project', 'group', 'start', 'whatif', 'end', 'whatifEnd', 'difference'] as const;
export type SortKey = (typeof SORT_KEYS)[number];
export type SortValues = Readonly<Record<SortKey, string | number | null>>;

const NO_GOALS: ReadonlyMap<string, string> = new Map();

/** Working days from `before` to `after`; less than a working day is a half, so that it does not stand with "No change". */
function shift(before: string, after: string): number {
  return workingDayShift(before, after) || (after === before ? 0 : after > before ? 0.5 : -0.5);
}

/**
 * What each column sorts by; null is last in both directions. The three what-if columns go by the what-if values: `start` is the what-if start (null: none), and
 * `impact` the server's answer. An End date and its difference follow `endOf`: without an answer the End is the one of now. A gained or lost End date has no difference in days.
 */
export function sortValuesOf(row: ProjectRow, start: string | null, impact: Pick<Impact, 'finishChanges'> | null): SortValues {
  const end = sortValueOf('end', row, NO_GOALS);
  const change = impact?.finishChanges.find((one) => one.projectId === row.id);
  const none = !change || (!change.hasSchedule && row.schedule?.state === 'unscheduled');
  const kind = impact === null ? 'none' : endOf(row, start, impact).kind;
  return {
    project: row.title,
    group: row.groupName,
    start: row.startDate,
    whatif: start ?? row.startDate,
    end,
    whatifEnd: none ? end : change.hasSchedule ? change.after : null,
    difference: kind === 'none' ? 0 : (kind === 'later' || kind === 'earlier') && change?.before && change.after ? shift(change.before, change.after) : null,
  };
}

/** The filters the server answers (the text is looked for in the whole brief); null: none is on. Lifecycle is not among them: every row of the table has its own. */
export function serverQuery(filters: FilterState): Record<string, string> | null {
  const asked = { ...filters, lifecycle: [] };
  return isUnfiltered(asked) ? null : planQuery(asked);
}

/** `matching`: the ids the server answered, null when nothing was asked. `changed`: the rows of "Changed by the what-if only", null when it is off. */
export function visibleRows(rows: readonly ProjectRow[], filters: FilterState, matching: ReadonlySet<string> | null, changed: ReadonlySet<string> | null): ProjectRow[] {
  const lifecycle = hasCustomLifecycle(filters) ? filters.lifecycle : null;
  return rows.filter((row) => (matching === null || matching.has(row.id)) && (lifecycle === null || lifecycle.includes(row.lifecycle)) && (changed === null || changed.has(row.id)));
}

export const parseChanged = (params: URLSearchParams): boolean => params.get('changed') === '1';
export function withChanged(params: URLSearchParams, on: boolean): URLSearchParams {
  const next = new URLSearchParams(params);
  if (on) next.set('changed', '1'); else next.delete('changed');
  return next;
}
/** Every filter off; the sort and all else in the URL stay. */
export const clearTable = (params: URLSearchParams): URLSearchParams => withChanged(clearFilters(params), false);

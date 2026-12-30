// UI-110..112, Part 7 section 3.2: the filter bar's state is the URL query. This module is pure (no React, no DOM) so the
// URL rules are unit-tested; the screens read `parseFilters` and translate with `planQuery` / `projectsListQuery`.
// Lists are written comma-separated (the form the API reads, API-095) and read either comma-separated or repeated.

export type FilterKind = 'goal' | 'person' | 'group' | 'lifecycle' | 'q';

export interface FilterState {
  goal: string[];
  person: string[];
  group: string[];
  /** Empty means the default "In plan" set; the URL carries `lifecycle` only when it differs. */
  lifecycle: string[];
  q: string;
}

export const LIST_KINDS = ['goal', 'person', 'group', 'lifecycle'] as const;
export const FILTER_KEYS: readonly FilterKind[] = ['goal', 'person', 'group', 'lifecycle', 'q'];
export const DEFAULT_LIFECYCLE: readonly string[] = ['proposed', 'active', 'paused'];
/** The special value of goal, person and group: no goal / no one allocated / ungrouped. */
export const NONE = 'none';

function readList(params: URLSearchParams, key: string): string[] {
  const values = params.getAll(key).flatMap((value) => value.split(','));
  return [...new Set(values.map((value) => value.trim()).filter((value) => value !== ''))];
}

export function parseFilters(params: URLSearchParams): FilterState {
  return {
    goal: readList(params, 'goal'),
    person: readList(params, 'person'),
    group: readList(params, 'group'),
    lifecycle: readList(params, 'lifecycle'),
    q: (params.get('q') ?? '').trim(),
  };
}

/** True when no filter differs from the default. */
export function isUnfiltered(state: FilterState): boolean {
  return state.goal.length === 0 && state.person.length === 0 && state.group.length === 0 && state.q === '' && !hasCustomLifecycle(state);
}

export function hasCustomLifecycle(state: FilterState): boolean {
  if (state.lifecycle.length === 0) return false;
  return !(state.lifecycle.length === DEFAULT_LIFECYCLE.length && DEFAULT_LIFECYCLE.every((value) => state.lifecycle.includes(value)));
}

/** A copy of `params` with the filter members replaced by `patch`; every other parameter (zoom, from, open, sort, ...) is kept (UI-110). */
export function withFilters(params: URLSearchParams, patch: Partial<FilterState>): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const kind of LIST_KINDS) {
    if (!(kind in patch)) continue;
    const list = patch[kind] ?? [];
    next.delete(kind);
    const customLifecycle = kind !== 'lifecycle' || hasCustomLifecycle({ ...parseFilters(new URLSearchParams()), lifecycle: list });
    if (list.length > 0 && customLifecycle) next.set(kind, list.join(','));
  }
  if ('q' in patch) {
    const q = (patch.q ?? '').trim();
    if (q === '') next.delete('q');
    else next.set('q', q);
  }
  return next;
}

export function clearFilters(params: URLSearchParams): URLSearchParams {
  return withFilters(params, { goal: [], person: [], group: [], lifecycle: [], q: '' });
}

/** Toggles one value of a list kind. `none` excludes the real values and the reverse (a project cannot be both). */
export function toggleValue(list: string[], value: string): string[] {
  if (list.includes(value)) return list.filter((entry) => entry !== value);
  return value === NONE ? [NONE] : [...list.filter((entry) => entry !== NONE), value];
}

/**
 * Owner 2026-12-23, 2026-12-30: the Person filter offers team members and project managers only: no consultant, stakeholder or planned hire. They stay everywhere
 * else: in the rows, in the forms and on Team.
 */
const FILTER_KINDS: ReadonlySet<string> = new Set(['team', 'project-manager']);
interface FilterPerson { id: string; name: string; kind: string; active: boolean }

/**
 * The people of the Person filter. One who is not offered but is in the URL (a saved link) is listed while the filter is on, so that it has a name and can be
 * taken off; it is gone from the list after that.
 */
export const personOptions = (people: readonly FilterPerson[], chosen: readonly string[]): { value: string; label: string; offered: boolean }[] =>
  people.map((person) => ({ value: person.id, label: person.name, offered: person.active && FILTER_KINDS.has(person.kind) })).filter((option) => option.offered || chosen.includes(option.value));

/** The query of a `plan.*` operation (API-095): the URL names are the API names. Empty members are left out. */
export function planQuery(state: FilterState): Record<string, string> {
  const query: Record<string, string> = {};
  if (state.goal.length) query.goal = state.goal.join(',');
  if (state.person.length) query.person = state.person.join(',');
  if (state.group.length) query.group = state.group.join(',');
  if (hasCustomLifecycle(state)) query.lifecycle = state.lifecycle.join(',');
  if (state.q) query.q = state.q;
  return query;
}

/** The same filters for `projects.list` (UI 3.2: goal -> goalId, group -> groupId, person -> personId). */
export function projectsListQuery(state: FilterState): Record<string, string> {
  const query: Record<string, string> = {};
  if (state.goal.length) query.goalId = state.goal.join(',');
  if (state.person.length && !state.person.includes(NONE)) query.personId = state.person.join(',');
  if (state.group.length) query.groupId = state.group.join(',');
  if (state.lifecycle.length) query.lifecycle = state.lifecycle.join(',');
  if (state.q) query.q = state.q;
  return query;
}

export interface FilterChipSpec { key: string; kind: FilterKind; value: string }

/** One removable chip per active value (UI-112); the text filter is one chip. */
export function activeChips(state: FilterState): FilterChipSpec[] {
  const chips: FilterChipSpec[] = [];
  for (const kind of ['goal', 'person', 'group'] as const) for (const value of state[kind]) chips.push({ key: `${kind}-${value}`, kind, value });
  if (hasCustomLifecycle(state)) for (const value of state.lifecycle) chips.push({ key: `lifecycle-${value}`, kind: 'lifecycle', value });
  if (state.q) chips.push({ key: 'q', kind: 'q', value: state.q });
  return chips;
}

/** The polite result count (UI-112): "12 of 24 projects". */
export function resultCountText(shown: number, total: number, noun: string): string {
  return shown === total ? `${total} ${noun}` : `${shown} of ${total} ${noun}`;
}

/** The filters without the text search: the Roadmap has no search box, so a `q` in its URL is ignored and never sent to the API. */
export function withoutText(state: FilterState): FilterState {
  return { ...state, q: '' };
}

/** The filter button of the compact bar: "Goal" with nothing chosen, "Goal (2)" with two; the name also says how many are selected. */
export function filterButtonText(title: string, count: number): { text: string; name: string } {
  if (count <= 0) return { text: title, name: `${title} filter` };
  return { text: `${title} (${count})`, name: `${title} (${count}) filter, ${count} selected` };
}

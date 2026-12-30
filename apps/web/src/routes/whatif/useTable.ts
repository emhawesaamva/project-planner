// Owner 2026-12-30: the filters of the What if table in the URL, and what keeps its rows in place while a what-if start is being entered.
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useGoalOptions, useGroupOptions, usePeopleOptions } from '../../api/queries.ts';
import { activeChips, labelOf, parseFilters, withFilters } from '../../components/index.ts';
import type { FilterMenu, FilterState } from '../../components/index.ts';
import { NONE, hasCustomLifecycle, personOptions, toggleValue } from '../../components/filters.ts';
import { IN_PLAN_LIFECYCLES } from '../projects/projects.ts';
import { clearTable, parseChanged, withChanged } from './table.ts';

export const CHANGED_ONLY = 'Changed by the what-if only';
const named = (list: readonly { id: string; name: string; archived?: boolean }[] | undefined, none: string) => [...(list ?? []).filter((one) => !one.archived).map((one) => ({ value: one.id, label: one.name })), { value: NONE, label: none }];

/** The filters of Projects (goal, person, group, lifecycle, text) and "Changed by the what-if only". Every write starts from the live URL, as on the other screens. */
export function useTableFilters() {
  const [params, setParams] = useSearchParams();
  const goals = useGoalOptions();
  const people = usePeopleOptions();
  const groups = useGroupOptions();
  const filters = parseFilters(params);
  const changed = parseChanged(params);
  const live = () => new URLSearchParams(window.location.search);
  const update = (patch: Partial<FilterState>) => setParams(withFilters(live(), patch));
  const setChanged = (on: boolean) => setParams(withChanged(live(), on));

  const custom = hasCustomLifecycle(filters);
  const menu = (key: 'goal' | 'person' | 'group' | 'lifecycle', title: string, options: FilterMenu['options'], selected: string[] = filters[key], count = selected.length): FilterMenu => ({ key, title, options, selected, count, onToggle: (option) => update({ [key]: toggleValue(selected, option.value) }) });
  const menus = [
    menu('goal', 'Goal', named(goals.data, 'No goal')),
    menu('person', 'Person', personOptions(people.data ?? [], filters.person)),
    menu('group', 'Group', named(groups.data, 'No group')),
    // closed projects are not in this table: only the lifecycles of the plan
    menu('lifecycle', 'Lifecycle', IN_PLAN_LIFECYCLES.map((value) => ({ value, label: labelOf('lifecycle', value) })), custom ? filters.lifecycle : [...IN_PLAN_LIFECYCLES], custom ? filters.lifecycle.length : 0),
  ];
  const chips = [
    ...activeChips(filters).map(({ key, kind, value }) => {
      if (kind === 'q') return { key, text: `Text: ${value}`, onRemove: () => update({ q: '' }) };
      const of = menus.find((one) => one.key === kind);
      return { key, text: `${of?.title}: ${of?.options.find((option) => option.value === value)?.label ?? (kind === 'lifecycle' ? labelOf('lifecycle', value) : value)}`, onRemove: () => update({ [kind]: filters[kind].filter((one) => one !== value) }) };
    }),
    ...(changed ? [{ key: 'changed', text: CHANGED_ONLY, onRemove: () => setChanged(false) }] : []),
  ];
  return { params, setParams, live, filters, changed, setChanged, menus, chips, clear: () => setParams(clearTable(live())) };
}

/** The value as it was before `hold`, until that is over. `now` is memoised by the caller. */
export function useHeld<T>(now: T, hold: boolean): T {
  const [kept, setKept] = useState(now);
  if (!hold && kept !== now) setKept(now);
  return hold ? kept : now;
}

/**
 * True from a press of the pointer to just after its click, when the press leaves a what-if start: the start is entered as its field is left, and a row that
 * moved then would take the button from under the pointer, and the click with it.
 */
export function useLeavingByPointer(): boolean {
  const [pressed, setPressed] = useState(false);
  useEffect(() => {
    let after: ReturnType<typeof setTimeout> | undefined;
    const down = () => { if (document.activeElement?.closest('.whatif-start')) { clearTimeout(after); setPressed(true); } };
    const up = () => { clearTimeout(after); after = setTimeout(() => setPressed(false), 0); };
    const ends = ['pointerup', 'pointercancel', 'contextmenu', 'dragend'] as const;
    window.addEventListener('pointerdown', down, true);
    for (const end of ends) window.addEventListener(end, up, true);
    window.addEventListener('blur', up); // another window; not on the way down: that is every field that is left
    return () => {
      clearTimeout(after);
      window.removeEventListener('pointerdown', down, true);
      for (const end of ends) window.removeEventListener(end, up, true);
      window.removeEventListener('blur', up);
    };
  }, []);
  return pressed;
}

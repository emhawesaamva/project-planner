// UI-110..112 (Read): the filter bar's URL rules, as a pure module (the behaviour on a screen belongs to the screen lanes).
import { describe, expect, it } from 'vitest';
import { activeChips, clearFilters, filterButtonText, hasCustomLifecycle, parseFilters, personOptions, planQuery, projectsListQuery, resultCountText, toggleValue, withFilters, withoutText } from './filters.ts';

describe('filter URL state', () => {
  it('UI-110 [unit] filters are read from the URL, written back without losing other parameters, and translated for plan.* and projects.list', () => {
    const params = new URLSearchParams('goal=gol_A,gol_B&person=per_1&person=per_2&zoom=quarter&open=alpha-upgrade&q=%20vendor%20');
    const state = parseFilters(params);
    expect(state).toEqual({ goal: ['gol_A', 'gol_B'], person: ['per_1', 'per_2'], group: [], lifecycle: [], q: 'vendor' });
    expect(planQuery(state)).toEqual({ goal: 'gol_A,gol_B', person: 'per_1,per_2', q: 'vendor' });
    expect(projectsListQuery(state)).toEqual({ goalId: 'gol_A,gol_B', personId: 'per_1,per_2', q: 'vendor' });

    const next = withFilters(params, { goal: ['gol_C'], q: '' });
    expect(next.get('goal')).toBe('gol_C');
    expect(next.has('q')).toBe(false);
    expect(next.get('zoom')).toBe('quarter'); // view parameters survive a filter change
    expect(next.get('open')).toBe('alpha-upgrade');
    expect(clearFilters(params).toString()).toBe('zoom=quarter&open=alpha-upgrade');

    // the default lifecycle is not written; a different one is
    expect(withFilters(new URLSearchParams(), { lifecycle: ['proposed', 'active', 'paused'] }).has('lifecycle')).toBe(false);
    expect(withFilters(new URLSearchParams(), { lifecycle: ['complete'] }).get('lifecycle')).toBe('complete');
    expect(hasCustomLifecycle(parseFilters(new URLSearchParams('lifecycle=active,proposed,paused')))).toBe(false);
    expect(planQuery(parseFilters(new URLSearchParams('lifecycle=complete')))).toEqual({ lifecycle: 'complete' });

    // none excludes real values; person=none has no projects.list form
    expect(toggleValue(['gol_A'], 'none')).toEqual(['none']);
    expect(toggleValue(['none'], 'gol_A')).toEqual(['gol_A']);
    expect(toggleValue(['gol_A', 'gol_B'], 'gol_A')).toEqual(['gol_B']);
    expect(projectsListQuery(parseFilters(new URLSearchParams('person=none')))).toEqual({});
    expect(planQuery(parseFilters(new URLSearchParams('person=none')))).toEqual({ person: 'none' });
  });

  it('UI-112 [unit] one removable chip per active value and a result count that reads "12 of 24 projects"', () => {
    const chips = activeChips(parseFilters(new URLSearchParams('goal=gol_A&group=none&lifecycle=complete,deferred&q=x')));
    expect(chips.map((chip) => chip.key)).toEqual(['goal-gol_A', 'group-none', 'lifecycle-complete', 'lifecycle-deferred', 'q']);
    expect(activeChips(parseFilters(new URLSearchParams()))).toEqual([]);
    expect(resultCountText(12, 24, 'projects')).toBe('12 of 24 projects');
    expect(resultCountText(24, 24, 'projects')).toBe('24 projects');
  });

  it('OWN-D18 [unit] the Roadmap ignores a q in its URL: no chip, nothing sent to plan.roadmap, other filters kept; a view parameter is no filter', () => {
    const state = withoutText(parseFilters(new URLSearchParams('q=vendor&goal=gol_A&view=list')));
    expect(state.q).toBe('');
    expect(planQuery(state)).toEqual({ goal: 'gol_A' });
    expect(activeChips(state).map((chip) => chip.key)).toEqual(['goal-gol_A']);
    expect(activeChips(withoutText(parseFilters(new URLSearchParams('q=vendor'))))).toEqual([]);
    expect(planQuery(parseFilters(new URLSearchParams('view=list')))).toEqual({});
  });

  it('[unit] the Person filter offers active team members and project managers; a consultant, or anybody else who is not offered, is listed only while the URL names them (owner 2026-12-30)', () => {
    const person = (id: string, kind: string, active = true) => ({ id, name: `Name ${id}`, kind, active });
    const people = [person('a', 'team'), person('b', 'consultant'), person('c', 'project-manager'), person('d', 'stakeholder'), person('e', 'placeholder'), person('f', 'team', false)];
    const ids = (chosen: string[]) => personOptions(people, chosen).map((option) => option.value);
    expect(ids([])).toEqual(['a', 'c']);
    expect(ids(['a'])).toEqual(['a', 'c']);
    expect(ids(['b'])).toEqual(['a', 'b', 'c']);
    expect(ids(['none', 'f'])).toEqual(['a', 'c', 'f']);
    expect(ids(['gone'])).toEqual(['a', 'c']);
    expect(personOptions(people, ['b']).find((option) => option.value === 'b')).toEqual({ value: 'b', label: 'Name b', offered: false });
  });

  it('OWN-D18 [unit] a filter button shows its count and its accessible name says how many are selected', () => {
    expect(filterButtonText('Goal', 0)).toEqual({ text: 'Goal', name: 'Goal filter' });
    expect(filterButtonText('Goal', 2)).toEqual({ text: 'Goal (2)', name: 'Goal (2) filter, 2 selected' });
    expect(filterButtonText('Lifecycle', 1).text).toBe('Lifecycle (1)');
  });
});

// R3-NAV (OWN-D147, UI-135): quick add without a screen: which projects are offered, how typing narrows them, which one is chosen at the start.
import { describe, expect, it } from 'vitest';
import { ADD_KINDS, narrowed, noneText, offered, openProjectKey, picked, prefilled } from './quickAdd.ts';
import type { AddProject } from './quickAdd.ts';

const project = (key: string, title: string, over: Partial<AddProject> = {}): AddProject => ({ id: `prj_${key}`, key, title, type: 'work', lifecycle: 'active', ...over });
const ALL = [
  project('gamma-hand-over', 'Gamma Hand-over'), project('alpha-upgrade', 'Alpha Upgrade'), project('eta-reporting', 'Eta Reporting', { type: 'event', lifecycle: 'paused' }),
  project('zeta-portal', 'Zêta Portal', { lifecycle: 'proposed' }), project('theta-retire', 'Theta Retire', { lifecycle: 'complete' }), project('iota-pilot', 'Iota Pilot', { lifecycle: 'deferred' }),
  project('old-one', 'Old one', { lifecycle: 'cancelled' }),
];
const keys = (list: readonly AddProject[]): string[] => list.map((one) => one.key);

describe('quick add', () => {
  it('OWN-D147-AC-14 [unit] three choices; a milestone goes on any open project and a task on an open work project, by title; closed projects are not offered', () => {
    expect(ADD_KINDS.map((one) => one.label)).toEqual(['Project', 'Milestone', 'Task']);
    expect(keys(offered(ALL, 'milestone'))).toEqual(['alpha-upgrade', 'eta-reporting', 'gamma-hand-over', 'zeta-portal']);
    expect(keys(offered(ALL, 'task'))).toEqual(['alpha-upgrade', 'gamma-hand-over', 'zeta-portal']); // an event has no tasks
    expect(offered([], 'task')).toEqual([]);
    expect([noneText('task', false), noneText('milestone', false), noneText('task', true)]).toEqual(['There is no open work project to add a task to. Add a project first.', 'There is no open project to add a milestone to. Add a project first.', 'No project matches. Type less, or clear the box.']);
  });

  it('OWN-D147-AC-15 [unit] typing narrows the list by title or key, whatever the case and the accents, every word counting; the open page\'s project is chosen at the start, else the first of the list', () => {
    const open = offered(ALL, 'milestone');
    expect(keys(narrowed(open, ''))).toEqual(keys(open));
    expect(keys(narrowed(open, 'UPGR'))).toEqual(['alpha-upgrade']);
    expect(keys(narrowed(open, 'zeta'))).toEqual(['zeta-portal']); // "Zêta"
    expect(keys(narrowed(open, 'hand gamma'))).toEqual(['gamma-hand-over']);
    expect(keys(narrowed(open, 'a'))).toEqual(keys(open));
    expect(keys(narrowed(open, 'alpha zeta'))).toEqual([]);
    expect(keys(narrowed(open, '.*'))).toEqual([]); // text, not a pattern

    expect([openProjectKey('/projects/alpha-upgrade'), openProjectKey('/projects/alpha-upgrade/'), openProjectKey('/projects'), openProjectKey('/people/per_1'), openProjectKey('/projects/a/b'), openProjectKey('/projects/%E0%A4%A')]).toEqual(['alpha-upgrade', 'alpha-upgrade', null, null, null, null]);
    expect(prefilled(open, '/projects/alpha-upgrade')?.key).toBe('alpha-upgrade');
    expect(prefilled(open, '/projects/theta-retire')).toBeNull(); // a closed project's page: nothing is chosen
    expect(prefilled(offered(ALL, 'task'), '/projects/eta-reporting')).toBeNull(); // an event's page, for a task
    expect(prefilled(open, '/roadmap')).toBeNull();

    expect(picked(open, 'prj_alpha-upgrade')?.key).toBe('alpha-upgrade');
    expect(picked(open, null)?.key).toBe('alpha-upgrade'); // none chosen: the first of the list, which the list box shows as chosen
    expect(picked(narrowed(open, 'zeta'), null)?.key).toBe('zeta-portal'); // the only one left
    expect(picked(narrowed(open, 'zeta'), 'prj_alpha-upgrade')?.key).toBe('zeta-portal'); // the chosen one is not in the list any more
    expect(picked([], 'prj_alpha-upgrade')).toBeNull();
  });
});

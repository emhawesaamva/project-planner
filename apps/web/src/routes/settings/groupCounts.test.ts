// OWN-D146: the project counts of Settings, Groups.
import { describe, expect, it } from 'vitest';
import { NO_PROJECTS, countText, groupCounts, groupProjectsPath, groupsOnlyArchived } from './groupCounts.ts';

const of = (groupId: string | null, ...lifecycles: string[]) => lifecycles.map((lifecycle) => ({ groupId, lifecycle }));

describe('project counts of a group', () => {
  it('OWN-D146-AC-01 [unit] proposed, active and paused projects are in plan; closed ones count only in all; a project without a group counts nowhere', () => {
    const counts = groupCounts([...of('grp_a', 'proposed', 'active', 'paused', 'complete', 'deferred', 'cancelled'), ...of('grp_b', 'complete'), ...of(null, 'active')]);
    expect([...counts]).toEqual([['grp_a', { inPlan: 3, all: 6 }], ['grp_b', { inPlan: 0, all: 1 }]]);
    expect(NO_PROJECTS).toEqual({ inPlan: 0, all: 0 });
  });
  it('OWN-D148-AC-07 [unit] an archived project is not in plan, whatever its status, and counts in all, as the server counts it when it refuses the delete of the group; a group with archived projects only has no list to open', () => {
    const projects = [{ groupId: 'grp_a', lifecycle: 'active', archived: true }, { groupId: 'grp_a', lifecycle: 'active', archived: false }, { groupId: 'grp_a', lifecycle: 'complete', archived: true }, { groupId: 'grp_b', lifecycle: 'paused', archived: true }, { groupId: null, lifecycle: 'active', archived: true }];
    expect([...groupCounts(projects)]).toEqual([['grp_a', { inPlan: 1, all: 3 }], ['grp_b', { inPlan: 0, all: 1 }]]);
    expect(countText({ inPlan: 0, all: 1 })).toBe('0 in plan / 1 in all');
    expect([...groupsOnlyArchived(projects)]).toEqual(['grp_b']);
    expect([...groupsOnlyArchived([])]).toEqual([]);
  });
  it('OWN-D146-AC-01 [unit] the words, and the address of the Projects screen; with closed projects only its Closed box is on', () => {
    expect(countText({ inPlan: 3, all: 6 })).toBe('3 in plan / 6 in all');
    expect(countText({ inPlan: 0, all: 1 })).toBe('0 in plan / 1 in all');
    expect(countText(NO_PROJECTS)).toBe('No projects');
    expect(groupProjectsPath('grp_a', { inPlan: 3, all: 6 })).toBe('/projects?group=grp_a');
    expect(groupProjectsPath('grp_b', { inPlan: 0, all: 1 })).toBe('/projects?group=grp_b&closed=1');
  });
});

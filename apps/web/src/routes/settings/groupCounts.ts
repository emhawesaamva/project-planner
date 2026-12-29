// OWN-D146: how many projects each group has, for Settings, Groups. Pure logic only (no React, no I/O).
import { withFilters } from '../../components/filters.ts';
import { IN_PLAN_LIFECYCLES } from '../projects/projects.ts';

/**
 * `inPlan`: what the Projects screen shows for the group; `all`: closed ones too, which is also what the server refuses a delete on.
 * OWN-D148: an archived project is not in the plan, whatever its status, and still counts in `all`: the server refuses the delete of its group.
 */
export interface GroupCount { inPlan: number; all: number }
export const NO_PROJECTS: GroupCount = { inPlan: 0, all: 0 };

/** By group id, from every project that is not deleted, archived ones too (`useProjectRecords`). A group without a project is not in it. */
export function groupCounts(projects: readonly { groupId: string | null; lifecycle: string; archived?: boolean }[]): Map<string, GroupCount> {
  const counts = new Map<string, GroupCount>();
  for (const { groupId, lifecycle, archived } of projects) {
    if (groupId === null) continue;
    const { inPlan, all } = counts.get(groupId) ?? NO_PROJECTS;
    counts.set(groupId, { inPlan: inPlan + (IN_PLAN_LIFECYCLES.includes(lifecycle) && archived !== true ? 1 : 0), all: all + 1 });
  }
  return counts;
}

/** OWN-D148: the groups whose every project is archived: the Projects screen has nothing to show for them, so their figure is no link. */
export function groupsOnlyArchived(projects: readonly { groupId: string | null; archived?: boolean }[]): Set<string> {
  const shown = new Set(projects.filter((project) => project.archived !== true).map((project) => project.groupId));
  return new Set(projects.flatMap((project) => (project.groupId !== null && !shown.has(project.groupId) ? [project.groupId] : [])));
}

export const countText = ({ inPlan, all }: GroupCount): string => (all === 0 ? 'No projects' : `${inPlan} in plan / ${all} in all`);

/** The Projects screen filtered to the group. With closed projects only, its Closed box is on: the list would be empty without it. */
export function groupProjectsPath(groupId: string, { inPlan }: GroupCount): string {
  const params = withFilters(new URLSearchParams(), { group: [groupId] });
  if (inPlan === 0) params.set('closed', '1');
  return `/projects?${params.toString()}`;
}

// BR-FOLLOWS-1..3: in the roadmap only, a project that waits on another sits directly after it. It only reorders rows: it never
// derives a date (BR-FOLLOWS-3), so every schedule stays independent of every other.
import type { PlanDate } from './dates.ts';
import { byOrderThenId } from './calc-types.ts';
import type { CalcDependency, CalcProject, Id } from './calc-types.ts';

/**
 * `list` is the already filtered BR-ORDER list. The loop walks the original order and mutates a copy, so a later follower of the
 * same project lands directly after it, before the earlier ones (BR-FOLLOWS-2). Grouped projects never move or anchor a move.
 * `today` is ignored (BR-GEN-1a).
 */
export function applyFollows(snapshot: { projects: readonly Pick<CalcProject, 'id' | 'groupId'>[]; dependencies: readonly CalcDependency[] }, _today: PlanDate, list: readonly Id[]): Id[] {
  const groupOf = new Map(snapshot.projects.map((project) => [project.id, project.groupId]));
  const visible = new Set(list);
  const result = [...list];
  for (const id of list) {
    if (groupOf.get(id) !== null && groupOf.get(id) !== undefined) continue; // a grouped project never moves
    const dependencies = snapshot.dependencies.filter((d) => d.projectId === id).sort(byOrderThenId);
    // status is ignored; a dependency on a milestone (target.milestoneId set) never matches
    const match = dependencies.find((d) => d.type === 'project' && d.target !== null && d.target.milestoneId === null && d.target.projectId !== id && visible.has(d.target.projectId) && (groupOf.get(d.target.projectId) ?? null) === null);
    if (!match || match.target === null) continue;
    const from = result.indexOf(id);
    result.splice(from, 1);
    result.splice(result.indexOf(match.target.projectId) + 1, 0, id);
  }
  return result;
}

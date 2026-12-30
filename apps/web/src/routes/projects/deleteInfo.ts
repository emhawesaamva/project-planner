// OWN-D112 (UI-721, UI-305): what the Delete dialog says before a project is deleted. Pure text. A delete is a soft delete (DM-207): the project leaves
// the plan and every list, what it holds is kept with it, and nothing that points at it is changed. (Only Settings, Trash deletes for good: owner 2026-12-30.)
import type { PreviewOp } from '../../components/entry/preview.ts';
import type { ProjectBundle } from '../project/queries.ts';

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
const join = (words: readonly string[]): string => (words.length <= 1 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1) ?? ''}`);

type Held = Pick<ProjectBundle, 'milestones' | 'tasks' | 'waits' | 'assignments' | 'dependencies'> & { project: object };

export interface HeldCounts { tasks: number; milestones: number; deadlines: number; waits: number; people: number; dependencies: number; attachments: number }
export function heldText(bundle: Held): string {
  const milestones = bundle.milestones.filter((m) => m.kind === 'milestone').length;
  return countsText({
    tasks: bundle.tasks.length, milestones, deadlines: bundle.milestones.length - milestones, waits: bundle.waits.length, people: bundle.assignments.length, dependencies: bundle.dependencies.length,
    attachments: (bundle.project as { attachments?: readonly unknown[] }).attachments?.length ?? 0,
  });
}
/** The same from the numbers alone, as the permanent delete in Trash has them from the server (owner 2026-12-30). */
export function countsText({ tasks, milestones, deadlines, waits, people, dependencies, attachments }: HeldCounts): string {
  const parts = [
    ...(tasks > 0 ? [count(tasks, 'task')] : []),
    ...(milestones > 0 ? [count(milestones, 'milestone')] : []),
    ...(deadlines > 0 ? [count(deadlines, 'deadline')] : []),
    ...(waits > 0 ? [count(waits, 'wait')] : []),
    ...(people > 0 ? [count(people, 'person on it', 'people on it')] : []),
    ...(dependencies > 0 ? [count(dependencies, 'dependency', 'dependencies')] : []),
    ...(attachments > 0 ? [count(attachments, 'attachment')] : []),
  ];
  return parts.length === 0 ? 'It holds no tasks, milestones, people or dependencies.' : `Deleted with it: ${join(parts)}.`;
}

export const LEAVES = 'It leaves the plan and every list, and its people are no longer loaded by it.';
/** OWN-D148: an archived project is already out of the plan. */
export const LEAVES_ARCHIVED = 'It is archived, so it is already out of the plan and loads no one. It leaves Settings, Projects too.';
/** Owner 2026-12-30: true until the owner deletes it permanently, which only Trash offers. */
export const KEPT = 'It goes to Trash: the project and what it holds are kept there and can be restored in Settings, under Trash, until the owner deletes it there permanently. Its key stays taken while it is in Trash.';

export const deletePreview = (project: { id: string; version: number }): PreviewOp[] => [{ op: 'delete', entity: 'projects', id: project.id, expectedVersion: project.version }];

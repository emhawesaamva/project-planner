// OWN-D112 (UI-721, UI-305): what the Delete dialog says before a project is deleted. Pure text. A delete is a soft delete (DM-207): the project leaves
// the plan and every list, what it holds is kept with it, and nothing that points at it is changed.
import type { PreviewOp } from '../../components/entry/preview.ts';
import type { ProjectBundle } from '../project/queries.ts';

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
const join = (words: readonly string[]): string => (words.length <= 1 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1) ?? ''}`);

type Held = Pick<ProjectBundle, 'milestones' | 'tasks' | 'waits' | 'assignments' | 'dependencies'> & { project: object };

export function heldText(bundle: Held): string {
  const attachments = (bundle.project as { attachments?: readonly unknown[] }).attachments?.length ?? 0;
  const milestones = bundle.milestones.filter((m) => m.kind === 'milestone').length;
  const deadlines = bundle.milestones.length - milestones;
  const parts = [
    ...(bundle.tasks.length > 0 ? [count(bundle.tasks.length, 'task')] : []),
    ...(milestones > 0 ? [count(milestones, 'milestone')] : []),
    ...(deadlines > 0 ? [count(deadlines, 'deadline')] : []),
    ...(bundle.waits.length > 0 ? [count(bundle.waits.length, 'wait')] : []),
    ...(bundle.assignments.length > 0 ? [count(bundle.assignments.length, 'person on it', 'people on it')] : []),
    ...(bundle.dependencies.length > 0 ? [count(bundle.dependencies.length, 'dependency', 'dependencies')] : []),
    ...(attachments > 0 ? [count(attachments, 'attachment')] : []),
  ];
  return parts.length === 0 ? 'It holds no tasks, milestones, people or dependencies.' : `Deleted with it: ${join(parts)}.`;
}

export const LEAVES = 'It leaves the plan and every list, and its people are no longer loaded by it.';
/** OWN-D148: an archived project is already out of the plan. */
export const LEAVES_ARCHIVED = 'It is archived, so it is already out of the plan and loads no one. It leaves Settings, Projects too.';
export const KEPT = 'Nothing is erased: the project and what it holds are kept and can be restored in Settings, under Trash. Its key stays taken.';

export const deletePreview = (project: { id: string; version: number }): PreviewOp[] => [{ op: 'delete', entity: 'projects', id: project.id, expectedVersion: project.version }];

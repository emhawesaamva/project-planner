// OWN-D112: the one write of a project's status and of its closure (`projects.update`, `If-Match`). Apart from `entryWrites.ts` on purpose: that file is
// the project page's fields and rows, which change no status (OWN-D57; `entryChecks.test.ts` holds it to that). OWN-D115: the page reaches this one through `StatusChange.tsx`.
import { api, unwrap } from '../../api/client';
import type { components } from '../../api/generated/schema';
import { changeOnce } from '../../components/entry/attempt.ts';
import type { PreviewOp } from '../../components/entry/preview.ts';
import type { Written } from '../../api/writes.ts';
import { applyOperations } from '../fluent/changes.ts';

export type StatusPatch = Pick<components['schemas']['ProjectsUpdateRequest'], 'lifecycle' | 'closure'>;

/** `follow` (R3-FLUENT, UI-706): the follow-ups ticked in the dialog; with them the status and they are one change set. */
export async function saveStatus(project: { id: string; version: number }, patch: StatusPatch, follow: readonly PreviewOp[] = []): Promise<Written> {
  if (follow.length > 0) return applyOperations([{ op: 'update', entity: 'projects', id: project.id, expectedVersion: project.version, data: { ...patch } }, ...follow]);
  return changeOnce(`PATCH /projects/${project.id}`, project, patch, (header) => unwrap(api.PATCH('/projects/{projectRef}', { params: { path: { projectRef: project.id }, header }, body: patch })));
}

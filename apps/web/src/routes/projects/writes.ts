// OWN-D112: the writes of the Projects screen that the project page does not have, through the generated client only: create, the soft delete and the
// one change set of a bulk edit. Each resolves with the warnings and the change set of the accepted write and throws an `ApiError` the form turns into words.
import { api, unwrap } from '../../api/client';
import { addOnce, changeOnce, once } from '../../components/entry/attempt.ts';
import type { PreviewOp } from '../../components/entry/index.ts';
import type { Written } from '../../api/writes.ts';
import type { NewBody } from './newProjectForm.ts';

export async function createProject(body: NewBody): Promise<Written & { key: string }> {
  const made = await addOnce('/projects', body, (header) => unwrap(api.POST('/projects', { params: { header }, body })));
  return { key: made.data.key, warnings: made.warnings, changeSetId: made.changeSetId };
}

export async function deleteProject(project: { id: string; version: number }): Promise<Written> {
  return changeOnce(`DELETE /projects/${project.id}`, project, null, (header) => unwrap(api.DELETE('/projects/{projectRef}', { params: { path: { projectRef: project.id }, header } })));
}

/**
 * All or nothing (API-142): one change set, so one undo for whoever undoes it. Each operation carries the version it was made for. OWN-D173: with a key, as
 * every change set (`attempt.ts`): the same edit sent again after a lost answer gets that answer, not a version conflict with itself.
 */
export async function applyBulk(operations: PreviewOp[], reason: string): Promise<Written> {
  const body = { operations, ...(reason.trim() === '' ? {} : { reason: reason.trim() }) };
  return once(JSON.stringify(body), undefined, ({ key }) => unwrap(api.POST('/changes', { params: { header: { 'Idempotency-Key': key } }, body })));
}

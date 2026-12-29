// OWN-D26: the three requests of the Waits form, through the generated client only. A PATCH and a DELETE carry the wait's version as
// `If-Match` (API-043); the CSRF header is added by the client's middleware. Each throws an `ApiError` the form turns into words.
import { api, unwrap } from '../../api/client';
import type { Written } from '../../api/writes.ts';
import { addOnce, changeOnce } from '../../components/entry/attempt.ts';
import type { WaitBody } from './waitForm.ts';
import type { Wait } from './project.ts';

export async function createWait(projectId: string, body: WaitBody): Promise<Written> {
  return addOnce(`/projects/${projectId}/waits`, body, (header) => unwrap(api.POST('/projects/{projectRef}/waits', { params: { path: { projectRef: projectId }, header }, body })));
}

export async function updateWait(wait: Pick<Wait, 'id' | 'version'>, patch: Partial<WaitBody>): Promise<Written> {
  return changeOnce(`PATCH /waits/${wait.id}`, wait, patch, (header) => unwrap(api.PATCH('/waits/{waitId}', { params: { path: { waitId: wait.id }, header }, body: patch })));
}

export async function deleteWait(wait: Pick<Wait, 'id' | 'version'>): Promise<Written> {
  return changeOnce(`DELETE /waits/${wait.id}`, wait, null, (header) => unwrap(api.DELETE('/waits/{waitId}', { params: { path: { waitId: wait.id }, header } })));
}

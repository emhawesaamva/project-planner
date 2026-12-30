// The public `changes.preview` and `changes.apply` (API section 3.5, API-131, API-140..142, API-168, API-183). The core
// (change-set.ts) is the one way a plan entity is written; this layer adds what only the public routes need: the
// refusal of the safeguarded operations (ruling Q3) and the `previewHash` of a prior preview.
import { DomainError } from '../../problem/problem.ts';
import type { ProblemError } from '../../problem/problem.ts';
import { authorize } from '../authorize.ts';
import type { ChangeContext, ChangePreviewOutcome, ChangeService, ChangeSetResult } from './change-set.ts';

export interface PublicChangesService {
  /** API-140: validation results only until P5 (`impact` is null); a safeguarded operation may be previewed. */
  preview(ctx: ChangeContext, input: Record<string, unknown>, options?: { loadAfter?: boolean }): Promise<ChangePreviewOutcome>;
  /** API-142: atomic apply; a `previewHash` that no longer matches is 409 `preview_changed` and nothing is written. */
  apply(ctx: ChangeContext, input: Record<string, unknown>): Promise<ChangeSetResult>;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** API-131 (ruling Q3): the changes only `settings.update`, `projects.delete|restore`, `projects.archive|unarchive` (OWN-D148) and `people.delete|restore` may make. */
export function safeguardedOperations(operations: unknown): { index: number; what: string }[] {
  if (!Array.isArray(operations)) return [];
  const found: { index: number; what: string }[] = [];
  operations.forEach((op, index) => {
    if (!isRecord(op)) return;
    if (op.entity === 'settings') found.push({ index, what: 'a settings operation' });
    else if (op.op === 'delete' && (op.entity === 'projects' || op.entity === 'people')) found.push({ index, what: `a ${String(op.entity === 'projects' ? 'project' : 'person')} delete` });
    else if (op.op === 'update' && isRecord(op.data) && op.data.deletedAt === null && 'deletedAt' in op.data) found.push({ index, what: 'a restore' });
    else if (op.op === 'update' && op.entity === 'projects' && isRecord(op.data) && 'archived' in op.data) found.push({ index, what: 'an archive or unarchive of a project' }); // OWN-D148
  });
  return found;
}

export function createPublicChangesService(deps: { changes: ChangeService }): PublicChangesService {
  const { changes } = deps;
  const split = (input: Record<string, unknown>): { request: Record<string, unknown>; previewHash: string | undefined } => {
    const { previewHash, ...request } = input;
    return { request, previewHash: typeof previewHash === 'string' ? previewHash : undefined };
  };
  return {
    async preview(ctx, input, options) {
      authorize(ctx.actor, 'changes.preview');
      return changes.preview(ctx, split(input).request, options);
    },
    async apply(ctx, input) {
      authorize(ctx.actor, 'changes.apply');
      const { request, previewHash } = split(input);
      const refused = safeguardedOperations(request.operations);
      if (refused.length > 0) {
        const errors: ProblemError[] = refused.map(({ index, what }) => ({
          source: 'body', path: `/operations/${index}`, code: 'entity_not_allowed', message: `${what[0]?.toUpperCase()}${what.slice(1)} is made only by its dedicated operation.`, operationIndex: index,
        }));
        throw new DomainError('entity_not_allowed', { detail: 'The change set contains an operation that only its dedicated operation may make; nothing was written.', errors });
      }
      return changes.apply(ctx, request, previewHash === undefined ? {} : { previewHash });
    },
  };
}

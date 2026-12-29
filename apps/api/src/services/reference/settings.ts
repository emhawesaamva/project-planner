// settings.get, settings.update (DM-100..103; API section 3.2). The singleton is created by migration 0001; every update
// is a change set. From a token a `reason` is mandatory (core, REL-AC-08), and so is the `previewHash` of a prior
// `changes.preview` of the same update (owner rulings Z13, Z15, API-168): without it 428, a stale one 409.
import { DomainError } from '../../problem/problem.ts';
import { authorize } from '../authorize.ts';
import type { RefContext, RefDeps, Written } from './context.ts';
import { viewOf } from './views.ts';

export interface SettingsService {
  get(ctx: RefContext): Promise<{ view: Record<string, unknown>; etag: number }>;
  update(ctx: RefContext, input: { patch: Record<string, unknown>; ifMatch: number; reason?: string | undefined; previewHash?: string | undefined }): Promise<Written>;
}

export function createSettingsService(deps: RefDeps & { onChanged: () => void }): SettingsService {
  const read = async (ctx: RefContext) => {
    const doc = await deps.repo.byId(ctx.access, 'settings', 'settings', { session: ctx.session });
    if (!doc) throw new DomainError('not_found', { detail: 'The settings document does not exist; run the migrations.' });
    return doc;
  };
  return {
    async get(ctx) {
      authorize(ctx.actor, 'settings.get');
      const doc = await read(ctx);
      return { view: viewOf(doc), etag: doc.version };
    },
    async update(ctx, input) {
      authorize(ctx.actor, 'settings.update');
      // API-168: a token's settings change proves it was previewed; a session's hash is optional and checked when sent
      const reasonLength = input.reason === undefined ? 0 : [...input.reason].length;
      // (a missing or malformed reason is the core's 422 `reason_required`, which comes first)
      if ((ctx.channel === 'api' || ctx.channel === 'mcp') && input.previewHash === undefined && reasonLength >= 5 && reasonLength <= 500) {
        throw new DomainError('precondition_required', { detail: 'A settings change made with the API token needs the previewHash of a prior changes.preview of the same update.', errors: [{ source: 'body', path: '/previewHash', code: 'precondition_required', message: 'previewHash is required.' }] });
      }
      const result = await deps.changes.apply(
        ctx,
        { operations: [{ op: 'update', entity: 'settings', id: 'settings', expectedVersion: input.ifMatch, data: input.patch }], ...(input.reason !== undefined ? { reason: input.reason } : {}) },
        input.previewHash === undefined ? {} : { previewHash: input.previewHash },
      );
      deps.onChanged(); // the cached time zone behind "today" must not outlive a change of `settings.timezone`
      const doc = await read(ctx);
      return { view: viewOf(doc), etag: doc.version, changeSetId: result.changeSetId, warnings: result.warnings };
    },
  };
}

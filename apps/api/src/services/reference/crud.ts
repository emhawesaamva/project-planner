// The shared single-collection operations of goals, groups and events: no authorisation here, the services call it once each.
import type { Document, Filter } from 'mongodb';
import { runList } from '../list-query.ts';
import type { ListSpec, ParsedList } from '../../http/list.ts';
import { DomainError } from '../../problem/problem.ts';
import type { StoredDoc } from '../changes/entity-def.ts';
import type { RefContext, RefDeps, Written } from './context.ts';
import { viewOf } from './views.ts';
import type { ReferenceCollection } from '../../repositories/reference.ts';

const CI = { locale: 'en', strength: 2 } as const;
const notFound = (): DomainError => new DomainError('not_found', { detail: 'No such resource.' });

export interface ListedInput {
  list: ParsedList;
  spec: ListSpec;
}

export function crudParts(deps: RefDeps, collection: ReferenceCollection) {
  const { changes, repo } = deps;
  const one = async (ctx: RefContext, id: string): Promise<StoredDoc> => {
    const doc = await repo.byId(ctx.access, collection, id, { session: ctx.session });
    if (!doc) throw notFound();
    return doc;
  };
  return {
    async list(ctx: RefContext, input: ListedInput, base: Filter<Document>, fieldMap?: Record<string, string>) {
      return runList(repo.handle(ctx.access, collection), { access: ctx.access, list: input.list, spec: input.spec, base, session: ctx.session, collation: CI, ...(fieldMap ? { fieldMap } : {}), toRow: (doc) => viewOf(doc as StoredDoc) });
    },
    async get(ctx: RefContext, id: string) {
      const doc = await one(ctx, id);
      return { view: viewOf(doc), etag: doc.version };
    },
    async create(ctx: RefContext, data: Record<string, unknown>, reason?: string): Promise<Written> {
      const result = await changes.apply(ctx, { operations: [{ op: 'create', entity: collection, data }], ...(reason !== undefined ? { reason } : {}) });
      const doc = await one(ctx, result.entities.find((entity) => entity.entityType === collection)?.entityId ?? '');
      return { view: viewOf(doc), etag: doc.version, changeSetId: result.changeSetId, warnings: result.warnings };
    },
    async update(ctx: RefContext, id: string, patch: Record<string, unknown>, ifMatch: number, reason?: string): Promise<Written> {
      const result = await changes.apply(ctx, { operations: [{ op: 'update', entity: collection, id, expectedVersion: ifMatch, data: patch }], ...(reason !== undefined ? { reason } : {}) });
      const doc = await one(ctx, id);
      return { view: viewOf(doc), etag: doc.version, changeSetId: result.changeSetId, warnings: result.warnings };
    },
    async delete(ctx: RefContext, id: string, ifMatch: number, reason?: string): Promise<Written<{ id: string; deleted: true }>> {
      const result = await changes.apply(ctx, { operations: [{ op: 'delete', entity: collection, id, expectedVersion: ifMatch }], ...(reason !== undefined ? { reason } : {}) });
      return { view: { id, deleted: true }, etag: ifMatch + 1, changeSetId: result.changeSetId, warnings: result.warnings, ...(result.sideEffects.length > 0 ? { sideEffects: result.sideEffects } : {}) };
    },
  };
}


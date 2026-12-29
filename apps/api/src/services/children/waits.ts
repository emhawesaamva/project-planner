// Waits (OWN-D25, API section 3.5a): reads with the list grammar, writes as change sets through the core, so the rules of the `waits` entity (entities/waits.ts) apply to every
// route and to `changes.apply` alike. A wait has no status, owner or allocation. The views carry the calculated `firstDay` and `endDate` (engine `waitSpan`).
import type { Db, Document, Filter } from 'mongodb';
import { runList } from '../list-query.ts';
import type { ListSpec, ParsedList } from '../../http/list.ts';
import type { PageInfo } from '../../registry/types.ts';
import { authorize } from '../authorize.ts';
import type { ChangeService } from '../changes/change-set.ts';
import type { StoredDoc } from '../changes/entity-def.ts';
import { createProjectResolver, redactedPatterns, redacts } from '../projects/projects.ts';
import type { ProjectContext, WrittenProject } from '../projects/projects.ts';
import { OUT_OF_THE_APP } from '../changes/archived.ts';
import { childView, notFound, sess } from './common.ts';
import type { WrittenChild } from './milestones.ts';

type Rows = Promise<{ rows: Record<string, unknown>[]; page: PageInfo; meta?: Record<string, unknown> }>;

export interface WaitsService {
  list(ctx: ProjectContext, projectRef: string, input: { list: ParsedList; spec: ListSpec }): Rows;
  query(ctx: ProjectContext, input: { list: ParsedList; spec: ListSpec }): Rows;
  get(ctx: ProjectContext, id: string): Promise<{ view: Record<string, unknown>; etag: number; meta?: Record<string, unknown> }>;
  create(ctx: ProjectContext, projectRef: string, data: Record<string, unknown>, reason?: string): Promise<WrittenChild>;
  update(ctx: ProjectContext, id: string, patch: Record<string, unknown>, ifMatch: number, reason?: string): Promise<WrittenChild>;
  delete(ctx: ProjectContext, id: string, ifMatch: number, reason?: string): Promise<WrittenChild & { view: { id: string; deleted: true } }>;
}

const ID_SHAPE = /^wat_[0-9A-HJKMNP-TV-Z]{26}$/;

export function createWaitsService(deps: { db: Db; changes: ChangeService }): WaitsService {
  const { db, changes } = deps;
  const waits = db.collection('waits');
  const resolveProject = createProjectResolver(db);

  const load = async (ctx: ProjectContext, id: string): Promise<StoredDoc> => {
    if (!ID_SHAPE.test(id)) throw notFound();
    const doc = (await waits.findOne({ _id: id as never }, sess(ctx))) as unknown as StoredDoc | null;
    if (!doc) throw notFound();
    await resolveProject(ctx, String(doc.projectId)); // a restricted or deleted project's wait reads as unknown, as for tasks
    return doc;
  };
  const written = async (ctx: ProjectContext, id: string, result: { changeSetId: string | null; warnings: WrittenProject['warnings']; sideEffects: WrittenProject['sideEffects'] }): Promise<WrittenChild> => {
    const doc = (await waits.findOne({ _id: id as never }, sess(ctx))) as unknown as StoredDoc;
    return { view: childView('waits', ctx, doc), etag: doc.version, changeSetId: result.changeSetId, warnings: result.warnings, sideEffects: result.sideEffects };
  };
  const reasonOf = (reason: string | undefined) => (reason !== undefined ? { reason } : {});
  const redactionMeta = (ctx: ProjectContext, prefix: string) => (redacts(ctx) ? { meta: { redacted: redactedPatterns('waits', prefix) } } : {});

  const page = async (ctx: ProjectContext, input: { list: ParsedList; spec: ListSpec }, base: Filter<Document>) => {
    const out = await runList(waits, { access: ctx.access, list: input.list, spec: input.spec, base, session: ctx.session, toRow: (doc) => childView('waits', ctx, doc as unknown as StoredDoc) });
    return { ...out, ...redactionMeta(ctx, '/data/*') };
  };

  return {
    async list(ctx, projectRef, input) {
      authorize(ctx.actor, 'waits.list');
      const { doc: project } = await resolveProject(ctx, projectRef);
      return page(ctx, input, { projectId: project._id });
    },
    async query(ctx, input) {
      authorize(ctx.actor, 'waits.query');
      // a deleted project's children read as unknown (DM-207); a restricted project's waits are left out for a caller who cannot see it, as for tasks (`runList` over children applies the same rule below)
      const hidden = (await db.collection('projects').find(OUT_OF_THE_APP, { ...sess(ctx), projection: { _id: 1 } }).toArray()).map((row) => String(row._id));
      return page(ctx, input, hidden.length > 0 ? { projectId: { $nin: hidden } } : {});
    },
    async get(ctx, id) {
      authorize(ctx.actor, 'waits.get');
      const doc = await load(ctx, id);
      return { view: childView('waits', ctx, doc), etag: doc.version, ...redactionMeta(ctx, '/data') };
    },
    async create(ctx, projectRef, data, reason) {
      authorize(ctx.actor, 'waits.create');
      const { doc: project } = await resolveProject(ctx, projectRef);
      const result = await changes.apply(ctx, { operations: [{ op: 'create', entity: 'waits', data: { ...data, projectId: project._id } }], ...reasonOf(reason) });
      return written(ctx, result.entities.find((entity) => entity.entityType === 'waits')?.entityId ?? '', result);
    },
    async update(ctx, id, patch, ifMatch, reason) {
      authorize(ctx.actor, 'waits.update');
      const doc = await load(ctx, id);
      const result = await changes.apply(ctx, { operations: [{ op: 'update', entity: 'waits', id: doc._id, expectedVersion: ifMatch, data: patch }], ...reasonOf(reason) });
      return written(ctx, doc._id, result);
    },
    async delete(ctx, id, ifMatch, reason) {
      authorize(ctx.actor, 'waits.delete');
      const doc = await load(ctx, id);
      const result = await changes.apply(ctx, { operations: [{ op: 'delete', entity: 'waits', id: doc._id, expectedVersion: ifMatch }], ...reasonOf(reason) });
      return { view: { id: doc._id, deleted: true }, etag: ifMatch, changeSetId: result.changeSetId, warnings: result.warnings, sideEffects: result.sideEffects };
    },
  };
}

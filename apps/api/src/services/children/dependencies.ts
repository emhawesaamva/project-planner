// Dependencies (Part 3 section 10, API section 3.6): reads with the list grammar, writes as change sets through the
// core, so the rules, the status transition of section 21.4 and the cascades of the `dependencies` entity
// (entities/links.ts) apply to every route and to `changes.apply` alike. `resolve` is the status write.
import type { Db, Document, Filter } from 'mongodb';
import { filterOf, pageInMemory } from '../list-query.ts';
import type { ListSpec, ParsedList } from '../../http/list.ts';
import type { PageInfo } from '../../registry/types.ts';
import { authorize } from '../authorize.ts';
import type { ChangeService } from '../changes/change-set.ts';
import type { StoredDoc } from '../changes/entity-def.ts';
import { createProjectResolver, redactedPatterns, redacts } from '../projects/projects.ts';
import type { ProjectContext, WrittenProject } from '../projects/projects.ts';
import { ARCHIVED_NAME, OUT_OF_THE_APP } from '../changes/archived.ts';
import { childView, notFound, sess } from './common.ts';
import type { WrittenChild } from './milestones.ts';

type Rows = Promise<{ rows: Record<string, unknown>[]; page: PageInfo; meta?: Record<string, unknown> }>;

export interface DependenciesService {
  list(ctx: ProjectContext, projectRef: string, input: { list: ParsedList; spec: ListSpec }): Rows;
  query(ctx: ProjectContext, input: { list: ParsedList; spec: ListSpec }): Rows;
  get(ctx: ProjectContext, id: string): Promise<{ view: Record<string, unknown>; etag: number; meta?: Record<string, unknown> }>;
  create(ctx: ProjectContext, projectRef: string, data: Record<string, unknown>, reason?: string): Promise<WrittenChild>;
  update(ctx: ProjectContext, id: string, patch: Record<string, unknown>, ifMatch: number, reason?: string): Promise<WrittenChild>;
  resolve(ctx: ProjectContext, id: string, body: { resolvedOn?: string | undefined; reason?: string | undefined }, ifMatch: number): Promise<WrittenChild>;
  delete(ctx: ProjectContext, id: string, ifMatch: number, reason?: string): Promise<WrittenChild & { view: { id: string; deleted: true } }>;
}

const ID_SHAPE = /^dep_[0-9A-HJKMNP-TV-Z]{26}$/;
const FIELD_MAP = { targetProjectId: 'target.projectId' } as const;

export function createDependenciesService(deps: { db: Db; changes: ChangeService }): DependenciesService {
  const { db, changes } = deps;
  const dependencies = db.collection('dependencies');
  const resolveProject = createProjectResolver(db);

  const load = async (ctx: ProjectContext, id: string): Promise<StoredDoc> => {
    if (!ID_SHAPE.test(id)) throw notFound();
    const doc = (await dependencies.findOne({ _id: id as never }, sess(ctx))) as unknown as StoredDoc | null;
    if (!doc) throw notFound();
    await resolveProject(ctx, String(doc.projectId));
    return doc;
  };
  const written = async (ctx: ProjectContext, id: string, result: { changeSetId: string | null; warnings: WrittenProject['warnings']; sideEffects: WrittenProject['sideEffects'] }): Promise<WrittenChild> => {
    const doc = (await dependencies.findOne({ _id: id as never }, sess(ctx))) as unknown as StoredDoc;
    return { view: (await views(ctx, [doc]))[0] as Record<string, unknown>, etag: doc.version, changeSetId: result.changeSetId, warnings: result.warnings, sideEffects: result.sideEffects };
  };
  const reasonOf = (reason: string | undefined) => (reason !== undefined ? { reason } : {});
  const redactionMeta = (ctx: ProjectContext, prefix: string) => (redacts(ctx) ? { meta: { redacted: redactedPatterns('dependencies', prefix) } } : {});

  /** API-070: a restricted target the caller may not see is shown as `{ restricted: true }`. */
  const views = async (ctx: ProjectContext, docs: StoredDoc[]): Promise<Record<string, unknown>[]> => {
    const ids = [...new Set(docs.flatMap((doc) => ((doc.target as { projectId?: string } | null)?.projectId ? [String((doc.target as { projectId: string }).projectId)] : [])))];
    const restricted = new Set<string>();
    // OWN-D148: a target that is archived is shown as `{ archived: true }` and, for a project dependency, the title as "Archived project"
    const archived = ids.length === 0 ? new Set<string>() : new Set((await db.collection('projects').find({ _id: { $in: ids as never[] }, archived: true }, { ...sess(ctx), projection: { _id: 1 } }).toArray()).map((row) => String(row._id)));
    if (ids.length > 0 && ctx.access.restrictedProjectIds !== 'all') {
      const visible = ctx.access.restrictedProjectIds;
      for (const row of await db.collection('projects').find({ _id: { $in: ids as never[] }, visibility: 'restricted' }, { ...sess(ctx), projection: { _id: 1 } }).toArray()) if (!visible.has(String(row._id))) restricted.add(String(row._id));
    }
    return docs.map((doc) => {
      const view = childView('dependencies', ctx, doc);
      const target = doc.target as { projectId?: string } | null;
      if (target?.projectId && restricted.has(String(target.projectId))) {
        view.target = { restricted: true };
        if (doc.type === 'project') view.title = 'Restricted project'; // I-12: the title names the hidden project
      } else if (target?.projectId && archived.has(String(target.projectId))) {
        view.target = { archived: true };
        if (doc.type === 'project') view.title = ARCHIVED_NAME;
      }
      return view;
    });
  };

  const keyOf = (doc: Document, field: string): string | number | null => (field === 'needBy' ? ((doc.needBy as string | null) ?? null) : field === 'sortOrder' ? Number(doc.sortOrder) : String(doc._id));

  const page = async (ctx: ProjectContext, input: { list: ParsedList; spec: ListSpec }, base: Filter<Document>) => {
    const where = filterOf(input.list, input.spec, base, FIELD_MAP);
    const docs = (await dependencies.find(where, sess(ctx)).toArray()) as unknown as StoredDoc[];
    const { docs: pageDocs, page: info } = pageInMemory(docs, input.list, keyOf);
    return { rows: await views(ctx, pageDocs), page: info, ...redactionMeta(ctx, '/data/*') };
  };

  return {
    async list(ctx, projectRef, input) {
      authorize(ctx.actor, 'dependencies.list');
      const { doc: project } = await resolveProject(ctx, projectRef);
      return page(ctx, input, { projectId: project._id });
    },
    async query(ctx, input) {
      authorize(ctx.actor, 'dependencies.query');
      const gone = (await db.collection('projects').find(OUT_OF_THE_APP, { ...sess(ctx), projection: { _id: 1 } }).toArray()).map((row) => String(row._id));
      return page(ctx, input, gone.length > 0 ? { projectId: { $nin: gone } } : {});
    },
    async get(ctx, id) {
      authorize(ctx.actor, 'dependencies.get');
      const doc = await load(ctx, id);
      return { view: (await views(ctx, [doc]))[0] as Record<string, unknown>, etag: doc.version, ...redactionMeta(ctx, '/data') };
    },
    async create(ctx, projectRef, data, reason) {
      authorize(ctx.actor, 'dependencies.create');
      const { doc: project } = await resolveProject(ctx, projectRef);
      const result = await changes.apply(ctx, { operations: [{ op: 'create', entity: 'dependencies', data: { ...data, projectId: project._id } }], ...reasonOf(reason) });
      return written(ctx, result.entities.find((entity) => entity.entityType === 'dependencies')?.entityId ?? '', result);
    },
    async update(ctx, id, patch, ifMatch, reason) {
      authorize(ctx.actor, 'dependencies.update');
      const doc = await load(ctx, id);
      const result = await changes.apply(ctx, { operations: [{ op: 'update', entity: 'dependencies', id: doc._id, expectedVersion: ifMatch, data: patch }], ...reasonOf(reason) });
      return written(ctx, doc._id, result);
    },
    async resolve(ctx, id, body, ifMatch) {
      authorize(ctx.actor, 'dependencies.resolve');
      const doc = await load(ctx, id);
      // API section 3.6: `status: resolved`, `resolvedOn` (the given day or today). OWN-D14: the `note` that was appended to the removed `notes` is no longer accepted.
      const data: Record<string, unknown> = { status: 'resolved', resolvedOn: body.resolvedOn ?? ctx.today };
      const unchanged = doc.status === 'resolved' && doc.resolvedOn === data.resolvedOn;
      if (unchanged) return { view: (await views(ctx, [doc]))[0] as Record<string, unknown>, etag: doc.version, changeSetId: null, warnings: [], sideEffects: [] };
      const result = await changes.apply(ctx, { operations: [{ op: 'update', entity: 'dependencies', id: doc._id, expectedVersion: ifMatch, data }], ...(body.reason !== undefined ? { reason: body.reason } : {}) });
      return written(ctx, doc._id, result);
    },
    async delete(ctx, id, ifMatch, reason) {
      authorize(ctx.actor, 'dependencies.delete');
      const doc = await load(ctx, id);
      const result = await changes.apply(ctx, { operations: [{ op: 'delete', entity: 'dependencies', id: doc._id, expectedVersion: ifMatch }], ...reasonOf(reason) });
      return { view: { id: doc._id, deleted: true }, etag: ifMatch, changeSetId: result.changeSetId, warnings: result.warnings, sideEffects: result.sideEffects };
    },
  };
}

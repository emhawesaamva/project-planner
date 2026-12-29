// Milestones and deadlines (Part 3 section 7, API section 3.5): reads with the list grammar, writes as
// one-operation change sets through the core (API-134), so the numbering, the rules and the cascades of the
// `milestones` entity (entities/children.ts) apply to every route and to `changes.apply` alike. The only logic here is
// the status transition of API-023 and the reason that a status write gets when the caller sent none (API-162).
import type { Db, Document, Filter } from 'mongodb';
import { filterOf, pageInMemory } from '../list-query.ts';
import type { ListSpec, ParsedList } from '../../http/list.ts';
import type { PageInfo } from '../../registry/types.ts';
import { validationError } from '../../problem/problem.ts';
import { authorize } from '../authorize.ts';
import type { ChangeService } from '../changes/change-set.ts';
import type { StoredDoc } from '../changes/entity-def.ts';
import { createProjectResolver, redactedPatterns, redacts } from '../projects/projects.ts';
import type { ProjectContext, WrittenProject } from '../projects/projects.ts';
import { childView, milestoneStatusReason, notFound, sess, takeFilter, upsertRefs, withoutExternalFilters } from './common.ts';
import { OUT_OF_THE_APP } from '../changes/archived.ts';

export type WrittenChild = WrittenProject & { meta?: Record<string, unknown> };

export interface MilestonesService {
  list(ctx: ProjectContext, projectRef: string, input: { list: ParsedList; spec: ListSpec }): Promise<{ rows: Record<string, unknown>[]; page: PageInfo; meta?: Record<string, unknown> }>;
  query(ctx: ProjectContext, input: { list: ParsedList; spec: ListSpec }): Promise<{ rows: Record<string, unknown>[]; page: PageInfo; meta?: Record<string, unknown> }>;
  get(ctx: ProjectContext, id: string): Promise<{ view: Record<string, unknown>; etag: number; meta?: Record<string, unknown> }>;
  create(ctx: ProjectContext, projectRef: string, data: Record<string, unknown>, reason?: string): Promise<WrittenChild>;
  update(ctx: ProjectContext, id: string, patch: Record<string, unknown>, ifMatch: number, reason?: string): Promise<WrittenChild>;
  setStatus(ctx: ProjectContext, id: string, body: { status: string; upsertExternalRefs?: { system: string; key: string; url?: string | null | undefined; note?: string | null | undefined }[] | undefined; reason?: string | undefined }, ifMatch: number): Promise<WrittenChild>;
  delete(ctx: ProjectContext, id: string, input: { ifMatch: number; detach: boolean; reason?: string | undefined }): Promise<WrittenChild & { view: { id: string; deleted: true } }>;
}

const ID_SHAPE = /^mil_[0-9A-HJKMNP-TV-Z]{26}$/;
/** API-163: the keys that belong to the status group; an update that carries only these needs no reason (ruling V10). */
export const MILESTONE_STATUS_KEYS = ['status', 'externalRefs'] as const;

export function createMilestonesService(deps: { db: Db; changes: ChangeService }): MilestonesService {
  const { db, changes } = deps;
  const milestones = db.collection('milestones');
  const resolveProject = createProjectResolver(db);

  /** A milestone is visible while its project is: a deleted project's children read as unknown (DM-207). */
  const load = async (ctx: ProjectContext, id: string): Promise<StoredDoc> => {
    if (!ID_SHAPE.test(id)) throw notFound();
    const doc = (await milestones.findOne({ _id: id as never }, sess(ctx))) as unknown as StoredDoc | null;
    if (!doc) throw notFound();
    await resolveProject(ctx, String(doc.projectId));
    return doc;
  };
  const written = async (ctx: ProjectContext, id: string, result: { changeSetId: string | null; warnings: WrittenProject['warnings']; sideEffects: WrittenProject['sideEffects'] }, meta?: Record<string, unknown>): Promise<WrittenChild> => {
    const doc = (await milestones.findOne({ _id: id as never }, sess(ctx))) as unknown as StoredDoc;
    return { view: childView('milestones', ctx, doc), etag: doc.version, changeSetId: result.changeSetId, warnings: result.warnings, sideEffects: result.sideEffects, ...(meta ? { meta } : {}) };
  };
  const reasonOf = (reason: string | undefined) => (reason !== undefined ? { reason } : {});
  const redactionMeta = (ctx: ProjectContext, prefix: string) => (redacts(ctx) ? { meta: { redacted: redactedPatterns('milestones', prefix) } } : {});

  const keyOf = (doc: Document, field: string): string | number | null => {
    switch (field) {
      case 'date': return (doc.date as string | null) ?? null;
      case 'number': return (doc.number as number | null) ?? null;
      case 'name': return String(doc.name).toLowerCase();
      default: return String(doc._id);
    }
  };

  /** One page of milestones under a base filter; nullable sort keys (date, number) make the order and the cursor an in-memory job (a project holds tens of rows). */
  const page = async (ctx: ProjectContext, input: { list: ParsedList; spec: ListSpec }, base: Filter<Document>, extra: Filter<Document>[]) => {
    const { list, clauses } = withoutExternalFilters(input.list);
    const where = filterOf(list, input.spec, { $and: [base, ...extra, ...clauses] });
    const docs = (await db.collection('milestones').find(where, sess(ctx)).toArray()) as unknown as StoredDoc[];
    const { docs: pageDocs, page: info } = pageInMemory(docs, list, keyOf);
    return { rows: pageDocs.map((doc) => childView('milestones', ctx, doc)), page: info, ...redactionMeta(ctx, '/data/*') };
  };

  return {
    async list(ctx, projectRef, input) {
      authorize(ctx.actor, 'milestones.list');
      const { doc: project } = await resolveProject(ctx, projectRef);
      return page(ctx, input, { projectId: project._id }, []);
    },
    async query(ctx, input) {
      authorize(ctx.actor, 'milestones.query');
      // `kind` defaults to `milestone` across projects (a person's upcoming milestones, API section 3.5)
      let list = input.list;
      const extra: Filter<Document>[] = [];
      if (!list.filters.some((filter) => filter.field === 'kind')) extra.push({ kind: 'milestone' });
      const number = takeFilter(list, 'number');
      list = number.list;
      if (number.values) {
        const hasProject = list.filters.some((filter) => filter.field === 'projectId');
        if (!hasProject) throw validationError([{ source: 'query', path: 'number', code: 'filter_requires', message: 'number is used together with projectId.' }]);
      }
      if (number.values) extra.push({ number: { $in: number.values.map(Number) } });
      // OWN-D148, OWN-D154: what an archived or a deleted project holds is in no list (by id it is 404; before OWN-D154 this list
      // still held the milestones and tasks of a deleted project)
      const hidden = (await db.collection('projects').find(OUT_OF_THE_APP, { ...sess(ctx), projection: { _id: 1 } }).toArray()).map((row) => String(row._id));
      return page(ctx, { ...input, list }, hidden.length > 0 ? { projectId: { $nin: hidden } } : {}, extra);
    },
    async get(ctx, id) {
      authorize(ctx.actor, 'milestones.get');
      const doc = await load(ctx, id);
      return { view: childView('milestones', ctx, doc), etag: doc.version, ...redactionMeta(ctx, '/data') };
    },
    async create(ctx, projectRef, data, reason) {
      authorize(ctx.actor, 'milestones.create');
      const { doc: project } = await resolveProject(ctx, projectRef);
      const result = await changes.apply(ctx, { operations: [{ op: 'create', entity: 'milestones', data: { ...data, projectId: project._id } }], ...reasonOf(reason) });
      return written(ctx, result.entities.find((entity) => entity.entityType === 'milestones')?.entityId ?? '', result);
    },
    async update(ctx, id, patch, ifMatch, reason) {
      authorize(ctx.actor, 'milestones.update');
      const doc = await load(ctx, id);
      // API-162, ruling V10: an update that carries only the allow-listed keys is status-group work and needs no reason
      const exempt = Object.keys(patch).length > 0 && Object.keys(patch).every((key) => (MILESTONE_STATUS_KEYS as readonly string[]).includes(key));
      const result = await changes.apply({ ...ctx, ...(exempt ? { reasonExempt: true } : {}) }, { operations: [{ op: 'update', entity: 'milestones', id: doc._id, expectedVersion: ifMatch, data: patch }], ...reasonOf(reason) });
      return written(ctx, doc._id, result);
    },
    async setStatus(ctx, id, body, ifMatch) {
      authorize(ctx.actor, 'milestones.setStatus');
      const doc = await load(ctx, id);
      const data: Record<string, unknown> = { status: body.status };
      if (body.upsertExternalRefs !== undefined) data.externalRefs = upsertRefs((doc.externalRefs as never) ?? [], body.upsertExternalRefs);
      // ruling Q4: with no reason the service writes one, so that `changes.list` stays readable
      const reason = body.reason ?? milestoneStatusReason(doc as never, body.status);
      const result = await changes.apply({ ...ctx, reasonExempt: true }, { operations: [{ op: 'update', entity: 'milestones', id: doc._id, expectedVersion: ifMatch, data }], reason });
      return written(ctx, doc._id, result); // OWN-D37: nothing is defaulted (there is no actual date)
    },
    async delete(ctx, id, input) {
      authorize(ctx.actor, 'milestones.delete');
      const doc = await load(ctx, id);
      const result = await changes.apply(ctx, { operations: [{ op: 'delete', entity: 'milestones', id: doc._id, expectedVersion: input.ifMatch, ...(input.detach ? { detach: true } : {}) }], ...reasonOf(input.reason) });
      return { view: { id: doc._id, deleted: true }, etag: input.ifMatch, changeSetId: result.changeSetId, warnings: result.warnings, sideEffects: result.sideEffects };
    },
  };
}


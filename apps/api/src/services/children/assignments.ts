// Assignments (Part 3 section 9, API section 3.6): reads with the list grammar, writes as change sets through the core,
// so the rules of the `assignments` entity (entities/links.ts) apply to every route and to `changes.apply` alike. The
// only logic here is `assignments.upsert`: match on the person, then patch or create (API-029, ruling Q20).
import type { AccessContext } from '../context.ts';
import type { ClientSession, Db, Document, Filter } from 'mongodb';
import { runList } from '../list-query.ts';
import type { ListSpec, ParsedList } from '../../http/list.ts';
import { validationError } from '../../problem/problem.ts';
import type { PageInfo } from '../../registry/types.ts';
import { authorize } from '../authorize.ts';
import type { ChangeService } from '../changes/change-set.ts';
import type { StoredDoc } from '../changes/entity-def.ts';
import { createProjectResolver, redactedPatterns, redacts } from '../projects/projects.ts';
import type { ProjectContext, WrittenProject } from '../projects/projects.ts';
import { OUT_OF_THE_APP } from '../changes/archived.ts';
import { childView, notFound, sess, takeFilter } from './common.ts';
import type { WrittenChild } from './milestones.ts';

type Rows = Promise<{ rows: Record<string, unknown>[]; page: PageInfo; meta?: Record<string, unknown> }>;

export interface AssignmentsService {
  list(ctx: ProjectContext, projectRef: string, input: { list: ParsedList; spec: ListSpec }): Rows;
  query(ctx: ProjectContext, input: { list: ParsedList; spec: ListSpec }): Rows;
  get(ctx: ProjectContext, id: string): Promise<{ view: Record<string, unknown>; etag: number; meta?: Record<string, unknown> }>;
  create(ctx: ProjectContext, projectRef: string, data: Record<string, unknown>, reason?: string): Promise<WrittenChild>;
  upsert(ctx: ProjectContext, projectRef: string, data: Record<string, unknown>, input: { expectedVersion?: number | undefined; reason?: string | undefined }): Promise<WrittenChild & { created: boolean }>;
  update(ctx: ProjectContext, id: string, patch: Record<string, unknown>, ifMatch: number, reason?: string): Promise<WrittenChild>;
  delete(ctx: ProjectContext, id: string, ifMatch: number, reason?: string): Promise<WrittenChild & { view: { id: string; deleted: true } }>;
}

/**
 * The one assignment of a person on a project; null when there is none. OWN-D128: an older plan may hold two (two periods, before the dates were removed). Both count, so "the" allocation
 * has no answer: refused, and the caller changes or deletes one by its id. The MCP dry run asks the same question.
 */
export async function assignmentOf(_access: AccessContext, db: Db, projectId: unknown, personId: unknown, options: { session?: ClientSession } = {}): Promise<StoredDoc | null> {
  const found = (await db.collection('assignments').find({ projectId, personId } as never, { ...options, limit: 2 }).toArray()) as unknown as StoredDoc[];
  if (found.length > 1) throw validationError([{ source: 'body', path: '/personId', code: 'assignment.person_duplicate', message: 'This person has more than one assignment on the project; change or delete one of them by its id.' }]);
  return found[0] ?? null;
}

const ID_SHAPE = /^asg_[0-9A-HJKMNP-TV-Z]{26}$/;

export function createAssignmentsService(deps: { db: Db; changes: ChangeService }): AssignmentsService {
  const { db, changes } = deps;
  const assignments = db.collection('assignments');
  const resolveProject = createProjectResolver(db);

  const load = async (ctx: ProjectContext, id: string): Promise<StoredDoc> => {
    if (!ID_SHAPE.test(id)) throw notFound();
    const doc = (await assignments.findOne({ _id: id as never }, sess(ctx))) as unknown as StoredDoc | null;
    if (!doc) throw notFound();
    await resolveProject(ctx, String(doc.projectId));
    return doc;
  };
  const written = async (ctx: ProjectContext, id: string, result: { changeSetId: string | null; warnings: WrittenProject['warnings']; sideEffects: WrittenProject['sideEffects'] }): Promise<WrittenChild> => {
    const doc = (await assignments.findOne({ _id: id as never }, sess(ctx))) as unknown as StoredDoc;
    return { view: childView('assignments', ctx, doc), etag: doc.version, changeSetId: result.changeSetId, warnings: result.warnings, sideEffects: result.sideEffects };
  };
  const reasonOf = (reason: string | undefined) => (reason !== undefined ? { reason } : {});
  const redactionMeta = (ctx: ProjectContext, prefix: string) => (redacts(ctx) ? { meta: { redacted: redactedPatterns('assignments', prefix) } } : {});

  /** `hasAllocation` is a clause over `allocationPercent`; the other filters go through the generic grammar. */
  const page = async (ctx: ProjectContext, input: { list: ParsedList; spec: ListSpec }, base: Filter<Document>) => {
    const has = takeFilter(input.list, 'hasAllocation');
    const clauses: Filter<Document>[] = has.values ? [has.values[0] === true ? { allocationPercent: { $ne: null } } : { allocationPercent: null }] : [];
    const out = await runList(assignments, { access: ctx.access, list: has.list, spec: input.spec, base: { $and: [base, ...clauses] }, session: ctx.session, toRow: (doc) => childView('assignments', ctx, doc as unknown as StoredDoc) });
    return { ...out, ...redactionMeta(ctx, '/data/*') };
  };

  return {
    async list(ctx, projectRef, input) {
      authorize(ctx.actor, 'assignments.list');
      const { doc: project } = await resolveProject(ctx, projectRef);
      return page(ctx, input, { projectId: project._id });
    },
    async query(ctx, input) {
      authorize(ctx.actor, 'assignments.query');
      // a deleted project's children read as unknown (DM-207)
      const live = (await db.collection('projects').find(OUT_OF_THE_APP, { ...sess(ctx), projection: { _id: 1 } }).toArray()).map((row) => String(row._id));
      return page(ctx, input, live.length > 0 ? { projectId: { $nin: live } } : {});
    },
    async get(ctx, id) {
      authorize(ctx.actor, 'assignments.get');
      const doc = await load(ctx, id);
      return { view: childView('assignments', ctx, doc), etag: doc.version, ...redactionMeta(ctx, '/data') };
    },
    async create(ctx, projectRef, data, reason) {
      authorize(ctx.actor, 'assignments.create');
      const { doc: project } = await resolveProject(ctx, projectRef);
      const result = await changes.apply(ctx, { operations: [{ op: 'create', entity: 'assignments', data: { ...data, projectId: project._id } }], ...reasonOf(reason) });
      return written(ctx, result.entities.find((entity) => entity.entityType === 'assignments')?.entityId ?? '', result);
    },
    async upsert(ctx, projectRef, data, input) {
      authorize(ctx.actor, 'assignments.upsert');
      const { doc: project } = await resolveProject(ctx, projectRef);
      const existing = await assignmentOf(ctx.access, db, project._id, data.personId, sess(ctx));
      if (!existing) {
        const result = await changes.apply(ctx, { operations: [{ op: 'create', entity: 'assignments', data: { ...data, projectId: project._id } }], ...reasonOf(input.reason) });
        return { ...(await written(ctx, result.entities.find((entity) => entity.entityType === 'assignments')?.entityId ?? '', result)), created: true };
      }
      // a patch (API-029): the members absent from the body keep their stored values; the person is not rewritten
      const { personId: _person, ...patch } = data;
      void _person;
      const version = input.expectedVersion ?? existing.version; // absent: the version read inside the transaction (API-027)
      const result = await changes.apply(ctx, { operations: [{ op: 'update', entity: 'assignments', id: existing._id, expectedVersion: version, data: patch }], ...reasonOf(input.reason) });
      return { ...(await written(ctx, existing._id, result)), created: false };
    },
    async update(ctx, id, patch, ifMatch, reason) {
      authorize(ctx.actor, 'assignments.update');
      const doc = await load(ctx, id);
      const result = await changes.apply(ctx, { operations: [{ op: 'update', entity: 'assignments', id: doc._id, expectedVersion: ifMatch, data: patch }], ...reasonOf(reason) });
      return written(ctx, doc._id, result);
    },
    async delete(ctx, id, ifMatch, reason) {
      authorize(ctx.actor, 'assignments.delete');
      const doc = await load(ctx, id);
      const result = await changes.apply(ctx, { operations: [{ op: 'delete', entity: 'assignments', id: doc._id, expectedVersion: ifMatch }], ...reasonOf(reason) });
      return { view: { id: doc._id, deleted: true }, etag: ifMatch, changeSetId: result.changeSetId, warnings: result.warnings, sideEffects: result.sideEffects };
    },
  };
}

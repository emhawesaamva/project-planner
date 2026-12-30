// Tasks (Part 3 section 8, API section 3.5): reads with the list grammar, writes as change sets through the core. A task
// has no owner and no dates of its own (Y8, Y23); the service adds the status transition of API-023, the reorder and the
// generated reason of a status write (API-162, ruling Q4).
import type { Db, Document, Filter } from 'mongodb';
import { runList } from '../list-query.ts';
import type { ListSpec, ParsedList } from '../../http/list.ts';
import type { PageInfo } from '../../registry/types.ts';
import { validationError } from '../../problem/problem.ts';
import { authorize } from '../authorize.ts';
import type { ChangeService } from '../changes/change-set.ts';
import type { StoredDoc } from '../changes/entity-def.ts';
import { createProjectResolver, redactedPatterns, redacts } from '../projects/projects.ts';
import type { ProjectContext, WrittenProject } from '../projects/projects.ts';
import { childView, notFound, sess, takeFilter, taskStatusReason, upsertRefs, withoutExternalFilters } from './common.ts';
import { OUT_OF_THE_APP } from '../changes/archived.ts';
import type { WrittenChild } from './milestones.ts';

export interface TasksService {
  list(ctx: ProjectContext, projectRef: string, input: { list: ParsedList; spec: ListSpec }): Promise<{ rows: Record<string, unknown>[]; page: PageInfo; meta?: Record<string, unknown> }>;
  query(ctx: ProjectContext, input: { list: ParsedList; spec: ListSpec }): Promise<{ rows: Record<string, unknown>[]; page: PageInfo; meta?: Record<string, unknown> }>;
  get(ctx: ProjectContext, id: string): Promise<{ view: Record<string, unknown>; etag: number; meta?: Record<string, unknown> }>;
  create(ctx: ProjectContext, projectRef: string, data: Record<string, unknown>, reason?: string): Promise<WrittenChild>;
  update(ctx: ProjectContext, id: string, patch: Record<string, unknown>, ifMatch: number, reason?: string): Promise<WrittenChild>;
  setStatus(ctx: ProjectContext, id: string, body: { status: string; actualFinish?: string | undefined; upsertExternalRefs?: { system: string; key: string; url?: string | null | undefined; note?: string | null | undefined }[] | undefined; reason?: string | undefined }, ifMatch: number): Promise<WrittenChild>;
  reorder(ctx: ProjectContext, projectRef: string, taskIds: string[], reason?: string): Promise<{ rows: Record<string, unknown>[]; changeSetId: string | null; warnings: WrittenProject['warnings'] }>;
  delete(ctx: ProjectContext, id: string, ifMatch: number, reason?: string): Promise<WrittenChild & { view: { id: string; deleted: true } }>;
}

const CI = { locale: 'en', strength: 2 } as const;
const ID_SHAPE = /^tsk_[0-9A-HJKMNP-TV-Z]{26}$/;
/** API-163: the keys that belong to the status group; an update that carries only these needs no reason (ruling V10). */
export const TASK_STATUS_KEYS = ['status', 'actualFinish', 'externalRefs'] as const;

export function createTasksService(deps: { db: Db; changes: ChangeService }): TasksService {
  const { db, changes } = deps;
  const tasks = db.collection('tasks');
  const resolveProject = createProjectResolver(db);

  const load = async (ctx: ProjectContext, id: string): Promise<StoredDoc> => {
    if (!ID_SHAPE.test(id)) throw notFound();
    const doc = (await tasks.findOne({ _id: id as never }, sess(ctx))) as unknown as StoredDoc | null;
    if (!doc) throw notFound();
    await resolveProject(ctx, String(doc.projectId));
    return doc;
  };
  const written = async (ctx: ProjectContext, id: string, result: { changeSetId: string | null; warnings: WrittenProject['warnings']; sideEffects: WrittenProject['sideEffects'] }): Promise<WrittenChild> => {
    const doc = (await tasks.findOne({ _id: id as never }, sess(ctx))) as unknown as StoredDoc;
    return { view: childView('tasks', ctx, doc), etag: doc.version, changeSetId: result.changeSetId, warnings: result.warnings, sideEffects: result.sideEffects };
  };
  const reasonOf = (reason: string | undefined) => (reason !== undefined ? { reason } : {});
  const redactionMeta = (ctx: ProjectContext, prefix: string) => (redacts(ctx) ? { meta: { redacted: redactedPatterns('tasks', prefix) } } : {});

  const page = async (ctx: ProjectContext, input: { list: ParsedList; spec: ListSpec }, base: Filter<Document>, extra: Filter<Document>[]) => {
    const split = withoutExternalFilters(input.list);
    let { list } = split;
    const { clauses } = split;
    // `milestoneId=none` is the tasks that lead to no milestone
    const milestone = takeFilter(list, 'milestoneId');
    list = milestone.list;
    if (milestone.values) {
      const ids = milestone.values.map(String).filter((value) => value !== 'none');
      clauses.push(milestone.values.map(String).includes('none') ? { $or: [{ milestoneId: null }, { milestoneId: { $in: ids } }] } : { milestoneId: { $in: ids } });
    }
    const out = await runList(tasks, { access: ctx.access, list, spec: input.spec, base: { $and: [base, ...extra, ...clauses] }, session: ctx.session, collation: CI, toRow: (doc) => childView('tasks', ctx, doc as unknown as StoredDoc) });
    return { ...out, ...redactionMeta(ctx, '/data/*') };
  };

  return {
    async list(ctx, projectRef, input) {
      authorize(ctx.actor, 'tasks.list');
      const { doc: project } = await resolveProject(ctx, projectRef);
      return page(ctx, input, { projectId: project._id }, []);
    },
    async query(ctx, input) {
      authorize(ctx.actor, 'tasks.query');
      let list = input.list;
      const extra: Filter<Document>[] = [];
      const number = takeFilter(list, 'milestoneNumber');
      list = number.list;
      if (number.values) {
        const projectId = list.filters.find((filter) => filter.field === 'projectId')?.values[0];
        if (projectId === undefined) throw validationError([{ source: 'query', path: 'milestoneNumber', code: 'filter_requires', message: 'milestoneNumber is used together with projectId.' }]);
        const milestones = await db.collection('milestones').find({ projectId: String(projectId), kind: 'milestone', number: { $in: number.values.map(Number) } }, { ...sess(ctx), projection: { _id: 1 } }).toArray();
        extra.push({ milestoneId: { $in: milestones.map((milestone) => String(milestone._id)) } });
      }
      // OWN-D148, OWN-D154: what an archived or a deleted project holds is in no list (by id it is 404; before OWN-D154 this list
      // still held the milestones and tasks of a deleted project)
      const hidden = (await db.collection('projects').find(OUT_OF_THE_APP, { ...sess(ctx), projection: { _id: 1 } }).toArray()).map((row) => String(row._id));
      return page(ctx, { ...input, list }, hidden.length > 0 ? { projectId: { $nin: hidden } } : {}, extra);
    },
    async get(ctx, id) {
      authorize(ctx.actor, 'tasks.get');
      const doc = await load(ctx, id);
      return { view: childView('tasks', ctx, doc), etag: doc.version, ...redactionMeta(ctx, '/data') };
    },
    async create(ctx, projectRef, data, reason) {
      authorize(ctx.actor, 'tasks.create');
      const { doc: project } = await resolveProject(ctx, projectRef);
      const result = await changes.apply(ctx, { operations: [{ op: 'create', entity: 'tasks', data: { ...data, projectId: project._id } }], ...reasonOf(reason) });
      return written(ctx, result.entities.find((entity) => entity.entityType === 'tasks')?.entityId ?? '', result);
    },
    async update(ctx, id, patch, ifMatch, reason) {
      authorize(ctx.actor, 'tasks.update');
      const doc = await load(ctx, id);
      // API-162, ruling V10: `effortDays` and the other plan keys need a reason from a token; the allow-listed keys alone do not
      const exempt = Object.keys(patch).length > 0 && Object.keys(patch).every((key) => (TASK_STATUS_KEYS as readonly string[]).includes(key));
      const result = await changes.apply({ ...ctx, ...(exempt ? { reasonExempt: true } : {}) }, { operations: [{ op: 'update', entity: 'tasks', id: doc._id, expectedVersion: ifMatch, data: patch }], ...reasonOf(reason) });
      return written(ctx, doc._id, result);
    },
    async setStatus(ctx, id, body, ifMatch) {
      authorize(ctx.actor, 'tasks.setStatus');
      const doc = await load(ctx, id);
      const data: Record<string, unknown> = { status: body.status };
      if (body.actualFinish !== undefined) data.actualFinish = body.actualFinish;
      if (body.upsertExternalRefs !== undefined) data.externalRefs = upsertRefs((doc.externalRefs as never) ?? [], body.upsertExternalRefs);
      const reason = body.reason ?? taskStatusReason(String(doc.name), body.status);
      const result = await changes.apply({ ...ctx, reasonExempt: true }, { operations: [{ op: 'update', entity: 'tasks', id: doc._id, expectedVersion: ifMatch, data }], reason });
      return written(ctx, doc._id, result); // OWN-D86: done with no date sent records none, but for the project's last open task (`finishOfLastTask`)
    },
    async reorder(ctx, projectRef, taskIds, reason) {
      authorize(ctx.actor, 'tasks.reorder');
      const { doc: project } = await resolveProject(ctx, projectRef);
      const own = (await tasks.find({ projectId: project._id }, { ...sess(ctx), sort: { sortOrder: 1, _id: 1 } }).toArray()) as unknown as StoredDoc[];
      const live = own.map((task) => task._id).sort();
      const given = [...taskIds].sort();
      if (new Set(taskIds).size !== taskIds.length || live.length !== given.length || live.some((id, index) => id !== given[index])) {
        throw validationError([{ source: 'body', path: '/taskIds', code: 'invalid_value', message: 'taskIds must list every task of the project exactly once.' }]);
      }
      const byId = new Map(own.map((task) => [task._id, task]));
      // `concurrency: none`: versions are read inside the transaction; only the tasks whose position changes are written
      const operations = taskIds.flatMap((id, index) => {
        const task = byId.get(id) as StoredDoc;
        return task.sortOrder === index + 1 ? [] : [{ op: 'update', entity: 'tasks', id, expectedVersion: task.version, data: { sortOrder: index + 1 } }];
      });
      const result = operations.length === 0 ? { changeSetId: null, warnings: [] } : await changes.apply(ctx, { operations, ...reasonOf(reason) });
      const after = (await tasks.find({ projectId: project._id }, { ...sess(ctx), sort: { sortOrder: 1, _id: 1 } }).toArray()) as unknown as StoredDoc[];
      return { rows: after.map((task) => childView('tasks', ctx, task)), changeSetId: result.changeSetId, warnings: result.warnings };
    },
    async delete(ctx, id, ifMatch, reason) {
      authorize(ctx.actor, 'tasks.delete');
      const doc = await load(ctx, id);
      const result = await changes.apply(ctx, { operations: [{ op: 'delete', entity: 'tasks', id: doc._id, expectedVersion: ifMatch }], ...reasonOf(reason) });
      return { view: { id: doc._id, deleted: true }, etag: ifMatch, changeSetId: result.changeSetId, warnings: result.warnings, sideEffects: result.sideEffects };
    },
  };
}

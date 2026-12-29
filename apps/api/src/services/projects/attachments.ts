// Attachments (Part 3 section 17, API section 3.9): links on a project; the URL is stored, never fetched (DM-520).
// Writes are one-operation change sets. Under presentation redaction `note` is omitted (DM-017, API-072).
import type { Db } from 'mongodb';
import { DomainError } from '../../problem/problem.ts';
import { authorize } from '../authorize.ts';
import type { ChangeService } from '../changes/change-set.ts';
import type { StoredDoc } from '../changes/entity-def.ts';
import { viewOf } from '../reference/views.ts';
import { createProjectResolver, redactView, redacts } from './projects.ts';
import type { ProjectContext, WrittenProject } from './projects.ts';

export interface AttachmentsService {
  list(ctx: ProjectContext, projectRef: string, filter: { kind?: string | undefined }): Promise<{ rows: Record<string, unknown>[]; meta?: Record<string, unknown> }>;
  get(ctx: ProjectContext, attachmentId: string): Promise<{ view: Record<string, unknown>; etag: number }>;
  create(ctx: ProjectContext, projectRef: string, data: Record<string, unknown>, reason?: string): Promise<WrittenProject>;
  update(ctx: ProjectContext, attachmentId: string, patch: Record<string, unknown>, ifMatch: number, reason?: string): Promise<WrittenProject>;
  delete(ctx: ProjectContext, attachmentId: string, ifMatch: number, reason?: string): Promise<WrittenProject & { view: { id: string; deleted: true } }>;
}

const notFound = (): DomainError => new DomainError('not_found', { detail: 'No such resource.' });
const ID_SHAPE = /^att_[0-9A-HJKMNP-TV-Z]{26}$/;

export function createAttachmentsService(deps: { db: Db; changes: ChangeService }): AttachmentsService {
  const { db, changes } = deps;
  const attachments = db.collection('attachments');
  const resolveProject = createProjectResolver(db);
  const sess = (ctx: { session?: import('mongodb').ClientSession | undefined }) => (ctx.session ? { session: ctx.session } : {});
  const present = (ctx: ProjectContext, doc: StoredDoc): Record<string, unknown> => {
    const view = viewOf(doc);
    return redacts(ctx) ? redactView('attachments', view) : view;
  };
  /** An attachment is visible while its project is: a deleted project's children read as unknown (DM-207). */
  const load = async (ctx: ProjectContext, id: string): Promise<StoredDoc> => {
    if (!ID_SHAPE.test(id)) throw notFound();
    const doc = (await attachments.findOne({ _id: id as never }, sess(ctx))) as unknown as StoredDoc | null;
    if (!doc) throw notFound();
    await resolveProject(ctx, String(doc.projectId));
    return doc;
  };
  const written = async (ctx: ProjectContext, id: string, result: { changeSetId: string | null; warnings: WrittenProject['warnings']; sideEffects: WrittenProject['sideEffects'] }): Promise<WrittenProject> => {
    const doc = (await attachments.findOne({ _id: id as never }, sess(ctx))) as unknown as StoredDoc;
    return { view: present(ctx, doc), etag: doc.version, changeSetId: result.changeSetId, warnings: result.warnings, sideEffects: result.sideEffects };
  };
  const reasonOf = (reason: string | undefined) => (reason !== undefined ? { reason } : {});

  return {
    async list(ctx, projectRef, filter) {
      authorize(ctx.actor, 'attachments.list');
      const { doc: project, retired } = await resolveProject(ctx, projectRef);
      void retired;
      const docs = (await attachments.find({ projectId: project._id, ...(filter.kind ? { kind: filter.kind } : {}) }, { ...sess(ctx), sort: { createdAt: 1, _id: 1 } }).toArray()) as unknown as StoredDoc[];
      return { rows: docs.map((doc) => present(ctx, doc)) };
    },
    async get(ctx, attachmentId) {
      authorize(ctx.actor, 'attachments.get');
      const doc = await load(ctx, attachmentId);
      return { view: present(ctx, doc), etag: doc.version };
    },
    async create(ctx, projectRef, data, reason) {
      authorize(ctx.actor, 'attachments.create');
      const { doc: project } = await resolveProject(ctx, projectRef);
      const result = await changes.apply(ctx, { operations: [{ op: 'create', entity: 'attachments', data: { ...data, projectId: project._id } }], ...reasonOf(reason) });
      return written(ctx, result.entities.find((entity) => entity.entityType === 'attachments')?.entityId ?? '', result);
    },
    async update(ctx, attachmentId, patch, ifMatch, reason) {
      authorize(ctx.actor, 'attachments.update');
      const doc = await load(ctx, attachmentId);
      const result = await changes.apply(ctx, { operations: [{ op: 'update', entity: 'attachments', id: doc._id, expectedVersion: ifMatch, data: patch }], ...reasonOf(reason) });
      return written(ctx, doc._id, result);
    },
    async delete(ctx, attachmentId, ifMatch, reason) {
      authorize(ctx.actor, 'attachments.delete');
      const doc = await load(ctx, attachmentId);
      const result = await changes.apply(ctx, { operations: [{ op: 'delete', entity: 'attachments', id: doc._id, expectedVersion: ifMatch }], ...reasonOf(reason) });
      return { view: { id: doc._id, deleted: true }, etag: ifMatch, changeSetId: result.changeSetId, warnings: result.warnings, sideEffects: result.sideEffects };
    },
  };
}

// DM-500, DM-855: the audit repository exposes `insertMany` and queries only. There is no update and no delete method
// (the single narrow exception, the anonymisation rewrite of SEC-412, is built with R4-ACCOUNTS). Records are inserted
// inside the change-set transaction by the caller's session.
import type { ClientSession, Db, Document, Filter } from 'mongodb';
import { RETIRED_ENTITY_TYPES } from '@pp/schema';
import type { AccessContext } from '../context.ts';
import type { ListSpec, ParsedList } from '../../http/list.ts';
import type { PageInfo } from '../../registry/types.ts';
import { runList } from '../list-query.ts';
import type { DiffItem } from './diff.ts';

export interface AuditRecord {
  _id: string;
  at: Date;
  actor: { userId: string; tokenId: string | null; name: string };
  channel: string;
  requestId: string;
  tool: string | null;
  changeSetId: string | null;
  entityType: string;
  entityId: string;
  projectId: string | null;
  action: 'create' | 'update' | 'delete' | 'restore';
  diff: DiffItem[];
  detail: Record<string, unknown> | null;
  reason: string | null;
  proposalId: string | null;
  cascade: boolean;
  versionAfter: number | null;
}

export interface AuditRepository {
  insertMany(records: readonly AuditRecord[], options?: { session?: ClientSession }): Promise<void>;
  /** Reads take the caller's `AccessContext` first (SEC-101); restricted-project filtering joins with R4-RESTRICTED. */
  byChangeSet(access: AccessContext, changeSetId: string): Promise<AuditRecord[]>;
  byEntity(access: AccessContext, entityType: string, entityId: string): Promise<AuditRecord[]>;
  /** `audit.query` (API-073, DM-852): the list grammar over the records the caller may see, newest first. */
  query(access: AccessContext, input: { list: ParsedList; spec: ListSpec }): Promise<{ rows: AuditRecord[]; page: PageInfo }>;
  /** `audit.get`: one record, or null when it does not exist or the caller may not see it (DM-852: not a redacted shell). */
  find(access: AccessContext, id: string): Promise<AuditRecord | null>;
}

/**
 * SEC-115, DM-852: which records the caller may read. The owner (and `usr_system`) reads everything. Anyone else loses the
 * records with no `projectId` (users, tokens, settings, sessions), the records of a restricted project they are not
 * entitled to (judged against the project's current visibility, so restricting a project hides its earlier records at
 * once) and the records of the entity types that no longer exist (OWN-D120: a briefing could be restricted, so its history stays the owner's).
 */
async function visibility(db: Db, access: AccessContext): Promise<Filter<Document>> {
  if (access.role === 'owner' || access.restrictedProjectIds === 'all') return {};
  const entitled = access.restrictedProjectIds;
  const restricted = await db.collection('projects').find({ visibility: 'restricted' }, { projection: { _id: 1 } }).toArray();
  const hidden = restricted.map((row) => String(row._id)).filter((id) => !entitled.has(id));
  return { projectId: { $ne: null, ...(hidden.length > 0 ? { $nin: hidden } : {}) }, entityType: { $nin: [...RETIRED_ENTITY_TYPES] } };
}

export function createAuditRepository(db: Db): AuditRepository {
  const collection = db.collection<AuditRecord>('auditLog');
  // Frozen: the shape of the repository cannot be extended with a mutator at run time either.
  const repository: AuditRepository = {
    async insertMany(records, options) {
      if (records.length === 0) return;
      await collection.insertMany([...records], options?.session ? { session: options.session } : {});
    },
    byChangeSet: (access, changeSetId) => {
      void access;
      return collection.find({ changeSetId }).sort({ _id: 1 }).toArray();
    },
    byEntity: (access, entityType, entityId) => {
      void access;
      return collection.find({ entityType, entityId }).sort({ at: -1, _id: -1 }).toArray();
    },
    async query(access, { list, spec }) {
      // filters that are not a plain member comparison are lifted out of the list and become conditions of their own
      const lifted = new Set(['excludeChannel', 'hasReason', 'includeCascade']);
      const conditions: Filter<Document>[] = [await visibility(db, access)];
      for (const filter of list.filters) {
        if (filter.field === 'excludeChannel') conditions.push({ channel: { $nin: filter.values as string[] } });
        else if (filter.field === 'hasReason') conditions.push(filter.values[0] === true ? { reason: { $ne: null } } : { reason: null });
        else if (filter.field === 'includeCascade' && filter.values[0] === false) conditions.push({ cascade: false });
      }
      const rest: ParsedList = {
        ...list,
        filters: list.filters
          .filter((filter) => !lifted.has(filter.field))
          .map((filter) => (filter.field === 'actorId' ? { ...filter, values: filter.values.map((value) => (value === 'me' ? access.userId : value)) } : filter)),
      };
      return runList(collection as never, { access, list: rest, spec, base: { $and: conditions }, fieldMap: { actorId: 'actor.userId', tokenId: 'actor.tokenId' }, toRow: (doc) => doc as unknown as AuditRecord });
    },
    async find(access, id) {
      return (await db.collection('auditLog').findOne({ $and: [{ _id: id as never }, await visibility(db, access)] })) as AuditRecord | null;
    },
  };
  return Object.freeze(repository);
}

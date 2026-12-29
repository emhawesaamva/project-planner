// DM-004: indexes are declared as data. P1a adds those of the
// collections it creates (§3.1, §3.3, §18, §19); every other collection declares its indexes in the phase that builds it. `ensureIndexes` (apps/api/src/db) applies these declarations.
import type { CollectionName } from './collections.ts';

export interface IndexDeclaration {
  collection: CollectionName;
  name: string;
  keys: Record<string, 1 | -1>;
  options: {
    unique?: boolean;
    partialFilterExpression?: Record<string, unknown>;
    expireAfterSeconds?: number;
    /** Case-insensitive uniqueness of names (DM-140, DM-161): strength 2 compares case-insensitively. */
    collation?: { locale: string; strength: 1 | 2 | 3 };
  };
}

export const INDEXES: readonly IndexDeclaration[] = [
  // OWN-D24: there is no unique index on `projects.rank` (migration 0014 drops `projects_rank_unique`): the rank is a position inside a group.

  // users (§3.1). `email` is nullable in simple access mode (REL-115), so uniqueness is over strings only.
  { collection: 'users', name: 'users_email_unique', keys: { email: 1 }, options: { unique: true, partialFilterExpression: { email: { $type: 'string' } } } },
  { collection: 'users', name: 'users_personId_unique', keys: { personId: 1 }, options: { unique: true, partialFilterExpression: { personId: { $type: 'string' } } } },
  { collection: 'users', name: 'users_status_role', keys: { status: 1, role: 1 }, options: {} },
  // sessions (DM-118): the TTL index removes expired sessions.
  { collection: 'sessions', name: 'sessions_absoluteExpiresAt_ttl', keys: { absoluteExpiresAt: 1 }, options: { expireAfterSeconds: 0 } },
  { collection: 'sessions', name: 'sessions_userId', keys: { userId: 1 }, options: {} },
  // auditLog (§18).
  { collection: 'auditLog', name: 'auditLog_entity_at', keys: { entityType: 1, entityId: 1, at: -1 }, options: {} },
  { collection: 'auditLog', name: 'auditLog_projectId_at', keys: { projectId: 1, at: -1 }, options: {} },
  { collection: 'auditLog', name: 'auditLog_changeSetId', keys: { changeSetId: 1 }, options: {} },
  { collection: 'auditLog', name: 'auditLog_at', keys: { at: -1 }, options: {} },
  { collection: 'auditLog', name: 'auditLog_actor_userId_at', keys: { 'actor.userId': 1, at: -1 }, options: {} },
  { collection: 'auditLog', name: 'auditLog_actor_tokenId_at', keys: { 'actor.tokenId': 1, at: -1 }, options: { partialFilterExpression: { 'actor.tokenId': { $type: 'string' } } } },
  { collection: 'auditLog', name: 'auditLog_requestId', keys: { requestId: 1 }, options: {} },
  { collection: 'auditLog', name: 'auditLog_proposalId', keys: { proposalId: 1 }, options: { partialFilterExpression: { proposalId: { $type: 'string' } } } },
  // changeSets (DM-540) and changeFeed (DM-546).
  { collection: 'changeSets', name: 'changeSets_seq_unique', keys: { seq: 1 }, options: { unique: true } },
  { collection: 'changeSets', name: 'changeSets_at', keys: { at: -1 }, options: {} },
  { collection: 'changeSets', name: 'changeSets_proposalId', keys: { proposalId: 1 }, options: { partialFilterExpression: { proposalId: { $type: 'string' } } } },
  { collection: 'changeSets', name: 'changeSets_projectId_at', keys: { 'entities.projectId': 1, at: -1 }, options: {} },
  { collection: 'changeSets', name: 'changeSets_undoes', keys: { undoes: 1 }, options: { partialFilterExpression: { undoes: { $type: 'string' } } } },
  { collection: 'changeFeed', name: 'changeFeed_projectIds_id', keys: { projectIds: 1, _id: 1 }, options: {} },
  // idempotencyKeys (DM-550): 24 h TTL.
  { collection: 'idempotencyKeys', name: 'idempotencyKeys_expiresAt_ttl', keys: { expiresAt: 1 }, options: { expireAfterSeconds: 0 } },
];

const CI = { locale: 'en', strength: 2 } as const;

/** Indexes of the collections slice P2 creates (DM-140, DM-161, DM-410); migration 0002 applies them. */
export const P2_INDEXES: readonly IndexDeclaration[] = [
  { collection: 'people', name: 'people_name_unique_ci', keys: { name: 1 }, options: { unique: true, collation: CI } },
  // A multikey unique index indexes an empty array as one value, so people without aliases are excluded.
  { collection: 'people', name: 'people_aliases_unique_ci', keys: { aliases: 1 }, options: { unique: true, collation: CI, partialFilterExpression: { 'aliases.0': { $exists: true } } } },
  { collection: 'people', name: 'people_kind_active', keys: { kind: 1, active: 1 }, options: {} },
  { collection: 'people', name: 'people_deletedAt', keys: { deletedAt: 1 }, options: {} },
  { collection: 'goals', name: 'goals_name_unique_ci', keys: { name: 1 }, options: { unique: true, collation: CI } },
  { collection: 'goals', name: 'goals_sortOrder_name', keys: { sortOrder: 1, name: 1 }, options: {} },
  { collection: 'groups', name: 'groups_name_unique_ci', keys: { name: 1 }, options: { unique: true, collation: CI } },
  { collection: 'events', name: 'events_start_finish', keys: { start: 1, finish: 1 }, options: {} },
  { collection: 'events', name: 'events_projectIds', keys: { projectIds: 1 }, options: {} },
];

/** Indexes of the collections slice P3 creates (section 6, section 17); migration 0003 applies them with the P0 rank index. */
export const P3_INDEXES: readonly IndexDeclaration[] = [
  { collection: 'projects', name: 'projects_key_unique', keys: { key: 1 }, options: { unique: true } },
  { collection: 'projects', name: 'projects_previousKeys_key_unique', keys: { 'previousKeys.key': 1 }, options: { unique: true, partialFilterExpression: { 'previousKeys.key': { $type: 'string' } } } },
  { collection: 'projects', name: 'projects_lifecycle_rank', keys: { lifecycle: 1, rank: 1 }, options: {} },
  { collection: 'projects', name: 'projects_type', keys: { type: 1 }, options: {} }, // OWN-D47: was projects_kind (migration 0020 drops it)
  { collection: 'projects', name: 'projects_groupId', keys: { groupId: 1 }, options: {} },
  { collection: 'projects', name: 'projects_goalIds', keys: { goalIds: 1 }, options: {} },
  { collection: 'projects', name: 'projects_externalRefKeys', keys: { externalRefKeys: 1 }, options: {} },
  { collection: 'projects', name: 'projects_deletedAt', keys: { deletedAt: 1 }, options: {} },
  { collection: 'projects', name: 'projects_visibility', keys: { visibility: 1 }, options: {} },
  { collection: 'attachments', name: 'attachments_projectId_createdAt', keys: { projectId: 1, createdAt: 1 }, options: {} },
];

/** Indexes of the collections slice P4a creates (section 7, section 8); migration 0004 applies them. */
export const P4A_INDEXES: readonly IndexDeclaration[] = [
  // DM-300: a number identifies a milestone within its project; deadlines hold null and are outside the index
  { collection: 'milestones', name: 'milestones_projectId_number_unique', keys: { projectId: 1, number: 1 }, options: { unique: true, partialFilterExpression: { number: { $gt: 0 } } } },
  { collection: 'milestones', name: 'milestones_projectId_date', keys: { projectId: 1, date: 1 }, options: {} },
  { collection: 'milestones', name: 'milestones_projectId_kind', keys: { projectId: 1, kind: 1 }, options: {} },
  { collection: 'milestones', name: 'milestones_externalRefKeys', keys: { externalRefKeys: 1 }, options: {} },
  { collection: 'milestones', name: 'milestones_status_date', keys: { status: 1, date: 1 }, options: {} },
  { collection: 'tasks', name: 'tasks_projectId_sortOrder', keys: { projectId: 1, sortOrder: 1 }, options: {} },
  { collection: 'tasks', name: 'tasks_projectId_milestoneId', keys: { projectId: 1, milestoneId: 1 }, options: {} },
  { collection: 'tasks', name: 'tasks_projectId_status', keys: { projectId: 1, status: 1 }, options: {} },
  { collection: 'tasks', name: 'tasks_externalRefKeys', keys: { externalRefKeys: 1 }, options: {} },
];

/** Indexes of the collections slice P4b creates (section 9, section 10); migration 0005 applies them. */
export const P4B_INDEXES: readonly IndexDeclaration[] = [
  { collection: 'assignments', name: 'assignments_projectId_sortOrder', keys: { projectId: 1, sortOrder: 1 }, options: {} },
  { collection: 'assignments', name: 'assignments_projectId_personId', keys: { projectId: 1, personId: 1 }, options: {} },
  { collection: 'assignments', name: 'assignments_personId', keys: { personId: 1 }, options: {} },
  { collection: 'dependencies', name: 'dependencies_projectId_sortOrder', keys: { projectId: 1, sortOrder: 1 }, options: {} },
  { collection: 'dependencies', name: 'dependencies_projectId_status', keys: { projectId: 1, status: 1 }, options: {} },
  { collection: 'dependencies', name: 'dependencies_target_projectId', keys: { 'target.projectId': 1 }, options: {} },
  { collection: 'dependencies', name: 'dependencies_milestoneId', keys: { milestoneId: 1 }, options: {} },
  { collection: 'dependencies', name: 'dependencies_eventId', keys: { eventId: 1 }, options: { partialFilterExpression: { eventId: { $type: 'string' } } } },
  { collection: 'dependencies', name: 'dependencies_status_needBy', keys: { status: 1, needBy: 1 }, options: {} },
  { collection: 'dependencies', name: 'dependencies_ownerId', keys: { ownerId: 1 }, options: {} },
];

/** Indexes of the collection OWN-D25 creates (`waits`); migration 0015 applies them. */
export const WAIT_INDEXES: readonly IndexDeclaration[] = [
  { collection: 'waits', name: 'waits_projectId_startDate', keys: { projectId: 1, startDate: 1 }, options: {} },
  { collection: 'waits', name: 'waits_startDate', keys: { startDate: 1 }, options: {} },
];

/** Every declared index once all migrations have run; read by `pp verify` (OPS-331 item 4). Additive: no migration reads it. */
export const ALL_INDEXES: readonly IndexDeclaration[] = [...INDEXES, ...P2_INDEXES, ...P3_INDEXES, ...P4A_INDEXES, ...P4B_INDEXES, ...WAIT_INDEXES];

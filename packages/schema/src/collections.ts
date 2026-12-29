// DM-001 and DM-900..904: the collection registry. It lists the 26 collections and nothing else; fields, schemas,
// validators and indexes join the registry with the phase that builds each collection.

export const PLAN_COLLECTIONS = [
  'settings', 'users', 'apiTokens', 'people', 'goals', 'groups', 'projects', 'milestones', 'tasks', 'assignments',
  'dependencies', 'waits', 'events', 'proposals', 'savedViews', 'auditLog', 'attachments',
] as const;

export const SYSTEM_COLLECTIONS = [
  'sessions', 'changeSets', 'changeFeed', 'counters', 'idempotencyKeys', 'loginAttempts', 'userIdentities',
  'migrations', 'systemEvents',
] as const;

export const COLLECTION_NAMES = [...PLAN_COLLECTIONS, ...SYSTEM_COLLECTIONS] as const;
export type CollectionName = (typeof COLLECTION_NAMES)[number];

/** DM-901: addressed individually, own version/audit/feed, queried across projects: never embedded. */
export const CHILD_COLLECTIONS = ['milestones', 'tasks', 'assignments', 'dependencies', 'waits', 'attachments'] as const satisfies readonly CollectionName[];

/**
 * DM-902 / P00-AC-10: the only arrays of records embedded in another collection. (Value objects such as
 * `projects.brief` or `users.totp` are fields of a document, not child records, and are not listed.)
 */
export const EMBEDDED_RECORDS = [
  { collection: 'people', path: 'capacity' },
  { collection: 'proposals', path: 'operations' },
] as const satisfies readonly { collection: CollectionName; path: string }[];

/** Collections that exist only in test code (canon gap 19, Part 9); never part of the production registry. */
export const TEST_ONLY_COLLECTIONS = ['testMarkers'] as const;

export function isCollectionName(value: string): value is CollectionName {
  return (COLLECTION_NAMES as readonly string[]).includes(value);
}

// Owner 2026-12-30: how the history shows a permanent delete. A project or a person is deleted to the trash first, which leaves the record with a version; only
// the permanent delete (`services/trash/trash.ts`) takes the document away, so a `delete` of one without a version after it is that and nothing else.
import type { Db, Document } from 'mongodb';
import type { AccessContext } from '../context.ts';
import type { DiffItem } from './diff.ts';

/** The entity of a change set that deleted a project or a person permanently. */
export const PURGED_ENTITY = { entityType: { $in: ['projects', 'people'] }, action: 'delete', versionAfter: null };
export const isPurge = (entity: { entityType: string; action: string; versionAfter: number | null }): boolean => PURGED_ENTITY.entityType.$in.includes(entity.entityType) && entity.action === 'delete' && entity.versionAfter === null;
/** The audit record of a document that was taken away. */
export const PURGED_RECORD = { action: 'delete', versionAfter: null };

/** The projects or people among `ids` that were deleted permanently, as they were then. */
export async function purgedImages(_access: AccessContext, db: Db, entityType: 'projects' | 'people', ids: readonly string[]): Promise<Map<string, Document>> {
  if (ids.length === 0) return new Map();
  const records = await db.collection('auditLog').find({ entityType, entityId: { $in: [...ids] }, ...PURGED_RECORD }, { projection: { entityId: 1, diff: 1 } }).toArray();
  return new Map(records.flatMap((record) => {
    const image = (record.diff as DiffItem[]).find((item) => item.path === '')?.before;
    return image !== null && typeof image === 'object' ? [[String(record.entityId), image as Document] as const] : [];
  }));
}

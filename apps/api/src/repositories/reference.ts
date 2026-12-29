// Reads of the reference-data collections (DM-020: soft-deleted people are excluded unless asked for). Every read takes the
// caller's `AccessContext` first (SEC-101, SEC-630 a); no restricted-record filtering applies to these collections.
import type { ClientSession, Collection, Db, Document, Filter } from 'mongodb';
import type { AccessContext } from '../services/context.ts';
import type { StoredDoc } from '../services/changes/entity-def.ts';

export type ReferenceCollection = 'settings' | 'people' | 'goals' | 'groups' | 'events';

export interface ReadOptions {
  session?: ClientSession | undefined;
  includeDeleted?: boolean;
}

export interface ReferenceRepository {
  byId(access: AccessContext, collection: ReferenceCollection, id: string, options?: ReadOptions): Promise<StoredDoc | null>;
  find(access: AccessContext, collection: ReferenceCollection, filter: Filter<Document>, options?: ReadOptions & { sort?: Record<string, 1 | -1>; collation?: { locale: string; strength: 1 | 2 | 3 } }): Promise<StoredDoc[]>;
  count(access: AccessContext, collection: ReferenceCollection, filter: Filter<Document>, options?: ReadOptions): Promise<number>;
  /** The collection handle for the list machinery (`runList`); the caller applies the soft-delete filter. */
  handle(access: AccessContext, collection: ReferenceCollection): Collection<Document>;
}

export function createReferenceRepository(db: Db): ReferenceRepository {
  const live = (collection: ReferenceCollection, filter: Filter<Document>, options: ReadOptions | undefined): Filter<Document> =>
    collection === 'people' && !options?.includeDeleted ? { $and: [filter, { deletedAt: null }] } : filter;
  const session = (options: ReadOptions | undefined) => (options?.session ? { session: options.session } : {});
  return {
    async byId(access, collection, id, options) {
      void access;
      return (await db.collection(collection).findOne(live(collection, { _id: id as never }, options), session(options))) as StoredDoc | null;
    },
    async find(access, collection, filter, options) {
      void access;
      const cursor = db.collection(collection).find(live(collection, filter, options), { ...session(options), ...(options?.collation ? { collation: options.collation } : {}) });
      if (options?.sort) cursor.sort(options.sort);
      return (await cursor.toArray()) as unknown as StoredDoc[];
    },
    async count(access, collection, filter, options) {
      void access;
      return db.collection(collection).countDocuments(live(collection, filter, options), session(options));
    },
    handle(access, collection) {
      void access;
      return db.collection(collection);
    },
  };
}

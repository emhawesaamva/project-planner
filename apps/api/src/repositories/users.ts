// DM-112, DM-117: the `users` collection as the simple access mode uses it: the owner's display name and the free-form
// `preferences` object. Reads and writes take the caller's `AccessContext` first (SEC-101); users are never listed here.
import type { Db } from 'mongodb';
import type { AccessContext } from '../services/context.ts';

export type Preferences = Record<string, unknown>;

export interface UserRepository {
  displayName(access: AccessContext, userId: string): Promise<string | null>;
  getPreferences(access: AccessContext, userId: string): Promise<Preferences | null>;
  /** DM-117: a `$set` of the merged object; no version bump, no audit, no feed record. */
  setPreferences(access: AccessContext, userId: string, preferences: Preferences): Promise<void>;
}

export function createUserRepository(db: Db): UserRepository {
  const users = db.collection<{ _id: string; name: string; preferences: Preferences }>('users');
  return {
    async displayName(access, userId) {
      void access;
      return (await users.findOne({ _id: userId }, { projection: { name: 1 } }))?.name ?? null;
    },
    async getPreferences(access, userId) {
      void access;
      return (await users.findOne({ _id: userId }, { projection: { preferences: 1 } }))?.preferences ?? null;
    },
    async setPreferences(access, userId, preferences) {
      void access;
      await users.updateOne({ _id: userId }, { $set: { preferences } });
    },
  };
}

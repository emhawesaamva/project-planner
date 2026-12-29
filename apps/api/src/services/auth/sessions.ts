// SEC-020, SEC-023, REL-111 (3): server-side sessions. The cookie value is 32 random bytes; only a SHA-256 over it is stored.
// OWN-D158: that digest also covers the web password in force, so a session lives only as long as the password it was
// made under: after a change of the password no cookie of before finds its row. The API token is no session and is not touched.
// Lifetime is absolute (30 days from sign-in), never extended by use, no idle expiry; the row is deleted at sign-out
// and by the TTL index on `absoluteExpiresAt` (the code also rejects expired rows, so the TTL lag is harmless).
import type { ClientSession, Db } from 'mongodb';
import type { Clock } from '../clock.ts';
import { newSessionToken, sessionRowIdOf } from './crypto.ts';

export const SESSION_LIFETIME_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
/** The server-enforced session lifetime; the cookie's `Max-Age` derives from it (OWN-D2) so the two cannot drift apart. */
export const SESSION_LIFETIME_SECONDS = (SESSION_LIFETIME_DAYS * DAY_MS) / 1000;

interface SessionRow {
  _id: string;
  purpose: 'session' | 'mfa';
  userId: string;
  createdAt: Date;
  lastSeenAt: Date;
  idleExpiresAt: Date;
  absoluteExpiresAt: Date;
  amr: string[];
  reauthAt: Date | null;
  ua: string | null;
  ipPrefix: string | null;
  revokedAt: Date | null;
}

export interface SessionStore {
  /** Inserts a session for `userId` and returns the cookie value (shown once, never stored). */
  create(userId: string, userAgent: string | null, session?: ClientSession): Promise<string>;
  /** The user id of a live (unexpired) session, or null. Reads only: a read never extends or writes (REL-AC-04). */
  userIdOf(token: string): Promise<string | null>;
  remove(token: string, session?: ClientSession): Promise<void>;
}

/** `credentialMark`: `credentialMarkOf` of the web password in force; every row id is made with it (OWN-D158). */
export function createSessionStore(db: Db, clock: Clock, credentialMark: string): SessionStore {
  const rows = db.collection<SessionRow>('sessions');
  const sessionIdOf = (token: string): string => sessionRowIdOf(token, credentialMark);
  return {
    async create(userId, userAgent, session) {
      const token = newSessionToken();
      const now = clock.now();
      const expires = new Date(now.getTime() + SESSION_LIFETIME_DAYS * DAY_MS);
      await rows.insertOne(
        {
          _id: sessionIdOf(token),
          purpose: 'session',
          userId,
          createdAt: now,
          // No idle expiry in simple access mode (REL-111 (3)): the idle field equals the absolute one and is never moved.
          lastSeenAt: now,
          idleExpiresAt: expires,
          absoluteExpiresAt: expires,
          amr: ['pwd'],
          reauthAt: null,
          ua: userAgent === null ? null : userAgent.slice(0, 120),
          ipPrefix: null,
          revokedAt: null,
        },
        session ? { session } : {},
      );
      return token;
    },
    async userIdOf(token) {
      const row = await rows.findOne({ _id: sessionIdOf(token) });
      if (!row || row.purpose !== 'session' || row.revokedAt !== null) return null;
      return row.absoluteExpiresAt.getTime() > clock.now().getTime() ? row.userId : null;
    },
    async remove(token, session) {
      await rows.deleteOne({ _id: sessionIdOf(token) }, session ? { session } : {});
    },
  };
}

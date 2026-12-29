// REL-114, SEC-050: the only places a secret is compared. Both sides are hashed first, so the buffers have equal length
// and `timingSafeEqual` never throws or leaks the length. Never use `===` on a secret.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const digest = (text: string): Buffer => createHash('sha256').update(text, 'utf8').digest();

/** REL-114: constant-time equality of two secrets of any length. */
export function secretEquals(candidate: string, configured: string): boolean {
  return timingSafeEqual(digest(candidate), digest(configured));
}

/** The lower-case hex SHA-256 of a session token: the key of the session's rate-limit buckets (SEC-210); held in memory only. */
export function sessionIdOf(token: string): string {
  return digest(token).toString('hex');
}

/**
 * OWN-D158 (owner decision OWN-D155: "a password change ends sessions"): what a session is bound to besides its cookie
 * value. A digest of the web password as configured; held in memory only, never stored and never logged.
 */
export function credentialMarkOf(password: string | null): string {
  return digest(`pp-session-credential\u0000${password === null ? '' : `set\u0000${password}`}`).toString('hex');
}

/**
 * SEC-020, OWN-D158: the `sessions._id` of a cookie value under the password in force: the lower-case hex SHA-256 of the
 * value and the password's mark together. The row of a session made under another password has another id, so the cookie
 * finds no row once the password is changed: every session of the old password is ended, with nothing to delete and no
 * field to compare. The 32 random bytes of the cookie value keep the id as unguessable as before; nothing derived from
 * the password alone is stored.
 */
export function sessionRowIdOf(token: string, credentialMark: string): string {
  return digest(`${token}\u0000${credentialMark}`).toString('hex');
}

/** SEC-020: 32 CSPRNG bytes, base64url. */
export function newSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

/** SEC-050: `base64url(HMAC-SHA-256(PP_SESSION_SECRET, sessionId || "csrf"))`; derived, never stored. */
export function csrfTokenFor(sessionToken: string, secret: string): string {
  return createHmac('sha256', secret).update(`${sessionToken}csrf`, 'utf8').digest('base64url');
}

export function randomDummy(): string {
  return randomBytes(32).toString('base64url');
}

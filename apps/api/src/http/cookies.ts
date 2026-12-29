// SEC-021: the session cookie, written by hand (no cookie plugin): `Path=/; HttpOnly; SameSite=Lax; Max-Age=<session lifetime>`,
// `Secure` when the public base URL is https, no `Domain`, no `Expires`. OWN-D2 (R1A-D3): `Max-Age` is the server-enforced
// session lifetime (30 days), taken from the same constant the session store uses.
import { SESSION_LIFETIME_SECONDS } from '../services/auth/sessions.ts';

export interface CookieSettings {
  readonly name: string;
  readonly secure: boolean;
}

export function sessionCookie(cookie: CookieSettings, value: string): string {
  return `${cookie.name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_LIFETIME_SECONDS}${cookie.secure ? '; Secure' : ''}`;
}

export function clearCookie(cookie: CookieSettings): string {
  return `${cookie.name}=; Path=/; HttpOnly; SameSite=Lax${cookie.secure ? '; Secure' : ''}; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
}

/** The value of cookie `name` in a `Cookie` header, or undefined. Values are never decoded: a session token is base64url. */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index > 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return undefined;
}

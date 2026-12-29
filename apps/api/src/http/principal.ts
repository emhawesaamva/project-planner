// REL-111, REL-112, SEC-053: resolves the caller of a request. A request that carries `Authorization` is judged by the
// bearer alone and never falls back to the cookie; anything else is a cookie session (never on `/mcp`).
// A bad bearer throws `invalid_token` (401 with `WWW-Authenticate: Bearer`), so it is never mistaken for "no credential".
import { DomainError } from '../problem/problem.ts';
import { USR_OWNER, ownerPrincipal } from '../services/context.ts';
import type { Principal } from '../services/context.ts';
import type { Services } from '../services/services.ts';
import type { PrincipalResolver } from './routes.ts';
import { readCookie } from './cookies.ts';
import { pathOf, routePathOf as matchedRoute } from './path.ts';

const BEARER = /^Bearer[ ]+(\S+)$/i;

export function isMcpPath(path: string): boolean {
  return path === '/mcp' || path.startsWith('/mcp/');
}

export { pathOf, routePathOf } from './path.ts';

export function createPrincipalResolver(services: Services): PrincipalResolver {
  const bootstrap = ownerPrincipal('ui', 'Owner').access; // only to read the owner's display name; nobody is acting yet
  return async (request) => {
    // SEC-060: by the decoded path and by the route that matched, like every other access decision
    const mcp = isMcpPath(pathOf(request)) || isMcpPath(matchedRoute(request));
    const header = request.headers.authorization;
    if (header !== undefined) {
      const value = BEARER.exec(header)?.[1];
      // The comparison runs even for a malformed header, so every failure takes the same time (REL-114).
      const ok = services.access.tokenMatches(value ?? '');
      if (!value || !ok) throw new DomainError('invalid_token', { detail: 'The token is not valid.', headers: { 'www-authenticate': 'Bearer' } });
      return ownerPrincipal(mcp ? 'mcp' : 'api', 'API token', { kind: 'token' });
    }
    if (mcp) return null; // SEC-053: /mcp accepts only a bearer token
    const token = readCookie(request.headers.cookie, services.access.cookie.name);
    if (!token) return null;
    if ((await services.access.sessions.userIdOf(token)) !== USR_OWNER) return null;
    const name = (await services.users.displayName(bootstrap, USR_OWNER)) ?? 'Owner';
    return ownerPrincipal('ui', name, { kind: 'session', token });
  };
}

export type { Principal };

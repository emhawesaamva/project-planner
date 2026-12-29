// SEC-060: where a request goes, read the way the router reads it. Every access decision (sign-in, rate limit, host and origin checks,
// the MCP switch, cache headers) uses these, never the raw request line.
import type { FastifyRequest } from 'fastify';

/** The scheme and host of a request target in the absolute form (`http://host/path`). */
const ABSOLUTE_FORM = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/?#]*/;

/**
 * The path of a request as the router reads it: the query and a `#` fragment cut off and percent-encoding decoded. The router decodes before it
 * matches, so `/%61pi/...` IS `/api/...`; judging the raw text let such a path past the access hook (found 2026-12-22). A path that cannot be
 * decoded is returned as it came (the router refuses it). A request target in the absolute form (`http://host/mcp`, which a
 * client may send on a direct connection) is read as the router reads it too: its scheme and host are cut off. Before OWN-D154
 * such a target was judged as no `/mcp` path, so the rule that `/mcp` takes no session cookie (SEC-053) did not see it.
 */
export function pathOf(request: FastifyRequest): string {
  const target = request.raw.url ?? '/';
  const origin = target.startsWith('/') ? null : ABSOLUTE_FORM.exec(target);
  const raw = ((((origin ? target.slice(origin[0].length) : target) || '/').split('?')[0] ?? '/').split('#')[0] ?? '/') || '/';
  if (!raw.includes('%')) return raw;
  try { return decodeURIComponent(raw); } catch { return raw; }
}

/** The pattern of the route the router matched (`/api/v1/projects/:projectRef`), or '' when none matched: a second witness of where a request goes. */
export const routePathOf = (request: FastifyRequest): string => request.routeOptions?.url ?? '';

/**
 * SEC-345, SEC-632 (OWN-D154): a path the file server and the page fallback may be asked for. One with a control character (a NUL
 * among them), a backslash, an empty segment (`//`), a segment that begins with a dot (a dot segment, a hidden file) or a
 * segment longer than a file name can be (255 characters) names no file and no page; a browser never sends one for a page of
 * the application. It is judged decoded, as `pathOf` returns it.
 */
export function isPlainPath(path: string): boolean {
  if (!path.startsWith('/') || path.includes('\\') || path.includes('//') || /\p{Cc}/u.test(path)) return false;
  return !path.split('/').some((segment) => segment.startsWith('.') || segment.length > 255);
}

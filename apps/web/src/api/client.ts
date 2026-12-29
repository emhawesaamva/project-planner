// UI-002, UI-904: the one HTTP seam of the web app. Everything is typed by the client generated from the OpenAPI document
// (`pnpm api:client`); `fetch` appears nowhere else (lint rule). The CSRF token lives in memory only (UI-901).
import createClient from 'openapi-fetch';
import type { Middleware } from 'openapi-fetch';
import type { paths } from './generated/schema';
import { ApiError, retryAfterFrom } from './errors';
import { rateLimited, sessionExpired } from './events';

let csrfToken: string | null = null;
export const setCsrfToken = (token: string | null): void => { csrfToken = token; };

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const OWN_AUTH_PATHS = ['/auth/login', '/auth/session'];

let limitTimer: ReturnType<typeof setTimeout> | null = null;
/** P1 (OWN-D68): true from a 429 until its wait is over. The preview line asks nothing meanwhile, so what is left goes to the saves. */
export const isRateLimited = (): boolean => limitTimer !== null;
function holdPreviews(seconds: number): void {
  if (limitTimer !== null) clearTimeout(limitTimer);
  limitTimer = setTimeout(() => {
    limitTimer = null;
    const due = [...limitWaiters];
    limitWaiters.clear();
    for (const run of due) run();
  }, seconds * 1000);
}
const limitWaiters = new Set<() => void>();
/** Runs `run` once, when the wait of the last 429 is over. Only while `isRateLimited()`. Returns what cancels it. */
export function afterRateLimit(run: () => void): () => void {
  limitWaiters.add(run);
  return () => { limitWaiters.delete(run); };
}

const middleware: Middleware = {
  onRequest({ request }) {
    if (WRITE_METHODS.has(request.method) && csrfToken) request.headers.set('X-PP-CSRF', csrfToken);
    return request;
  },
  onResponse({ request, response }) {
    const path = new URL(request.url).pathname.replace(/^\/api\/v1/, '');
    if (response.status === 401 && !OWN_AUTH_PATHS.includes(path)) sessionExpired.emit();
    if (response.status === 429 && path !== '/auth/login') {
      const retryAfterSeconds = retryAfterFrom(response, null);
      holdPreviews(retryAfterSeconds ?? 5);
      // P1 (OWN-D68): the toast is for a read of the page. A write says it in its own form, and a poll or a preview is not worth a message.
      if (request.method === 'GET' && !request.headers.has('X-PP-Background')) rateLimited.emit({ retryAfterSeconds });
    }
    return undefined;
  },
};

export const api = createClient<paths>({ baseUrl: '/api/v1' });
api.use(middleware);

interface Result<T> { data?: T; error?: unknown; response: Response }

/** Returns `data` of a successful call; throws an `ApiError` for a problem or a network failure (status 0). */
export async function unwrap<T>(call: Promise<Result<T>>): Promise<T> {
  let result: Result<T>;
  try {
    result = await call;
  } catch {
    throw new ApiError(0, null, null, null);
  }
  if (result.response.ok) return result.data as T;
  const problem = (result.error ?? null) as Record<string, unknown> | null;
  throw new ApiError(result.response.status, problem as never, result.response.headers.get('x-request-id'), retryAfterFrom(result.response, problem));
}

/** A read of a query. After a 429 the query client waits and asks again (UI-909, `retryRead` in rate-limit.ts); any other failure is thrown as it is. */
export async function unwrapRead<T>(call: () => Promise<Result<T>>): Promise<T> {
  return await unwrap(call());
}

// UI-913: every failure of the API is one `ApiError` carrying the problem document (RFC 9457, CV-06) and the request id.
import type { components } from './generated/schema';

export type Problem = components['schemas']['Problem'];

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly title: string;
  readonly detail: string;
  readonly requestId: string | null;
  readonly errors: Problem['errors'];
  /** From the `Retry-After` header or the problem's `retryAfterSeconds`; null when neither is present. */
  readonly retryAfterSeconds: number | null;
  /** R2-PAGE: the whole problem document, for the members a code adds (a 409 `version_conflict` carries `current`, the document as it is now). */
  readonly problem: Readonly<Record<string, unknown>> | null;

  constructor(status: number, problem: Partial<Problem> | null, requestId: string | null, retryAfterSeconds: number | null) {
    const title = problem?.title ?? (status === 0 ? "Can't reach the server" : `Request failed (${status})`);
    super(title);
    this.name = 'ApiError';
    this.status = status;
    this.code = problem?.code ?? (status === 0 ? 'network' : 'unknown');
    this.title = title;
    this.detail = problem?.detail ?? (status === 0 ? "Can't reach the server." : '');
    this.requestId = problem?.requestId ?? requestId;
    this.errors = problem?.errors;
    this.retryAfterSeconds = retryAfterSeconds;
    this.problem = (problem as Record<string, unknown> | null) ?? null;
  }
}

export function retryAfterFrom(response: Response | undefined, problem: unknown): number | null {
  const header = response?.headers.get('retry-after');
  const fromHeader = header === null || header === undefined ? NaN : Number(header);
  if (Number.isFinite(fromHeader) && fromHeader >= 0) return Math.ceil(fromHeader);
  const body = problem as { retryAfterSeconds?: unknown } | null;
  return typeof body?.retryAfterSeconds === 'number' ? Math.ceil(body.retryAfterSeconds) : null;
}

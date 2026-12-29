// RFC 9457 problem documents (API-060..066, CV-06, SEC-304). One DomainError type carries a catalogue code; the HTTP
// layer turns it into a Problem. Nothing here reads a request, a stack trace or a driver message.
import type { z } from 'zod';
import { PROBLEM_CATALOGUE, isProblemCode } from './catalogue.ts';
import type { ProblemCode } from './catalogue.ts';

export type ProblemSource = 'body' | 'query' | 'path' | 'header';

export interface ProblemError {
  source: ProblemSource;
  /** JSON Pointer for the body; the parameter name otherwise (API-060). */
  path: string;
  /** A Zod issue code, an API validation code (API-166) or a Part 4 code, unchanged. */
  code: string;
  message: string;
  params?: Record<string, unknown>;
  entity?: string;
  entityId?: string | null;
  projectId?: string | null;
  operationIndex?: number;
}

export interface Problem {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance: string;
  code: ProblemCode;
  requestId: string;
  errors?: ProblemError[];
  [member: string]: unknown;
}

export interface DomainErrorOptions {
  detail?: string;
  errors?: ProblemError[];
  /** Code-specific members of the problem body (`current`, `retryAfterSeconds`, ...). */
  extra?: Record<string, unknown>;
  /** Response headers the problem needs (`Retry-After`, `Allow`, `WWW-Authenticate`). */
  headers?: Record<string, string>;
  /** For the security log line only (SEC-431, OPS-401): which limit refused. Never part of the problem body. */
  log?: { limit?: 'signin' | 'global' | 'read' | 'write' | 'heavy' | 'concurrency' };
}

/** A failure the catalogue names. The status and title come from the catalogue, never from the thrower (API-061). */
export class DomainError extends Error {
  readonly code: ProblemCode;
  readonly status: number;
  readonly title: string;
  readonly detail: string;
  readonly errors: ProblemError[] | undefined;
  readonly extra: Record<string, unknown>;
  readonly headers: Record<string, string>;
  /** Log-only facts (never serialised into the problem document). */
  readonly log: { limit?: 'signin' | 'global' | 'read' | 'write' | 'heavy' | 'concurrency' };

  constructor(code: ProblemCode, options: DomainErrorOptions = {}) {
    const entry = PROBLEM_CATALOGUE[code];
    super(options.detail ?? entry.title);
    this.name = 'DomainError';
    this.code = code;
    this.status = entry.status;
    this.title = entry.title;
    this.detail = options.detail ?? `${entry.title}.`;
    this.errors = options.errors;
    this.extra = options.extra ?? {};
    this.headers = options.headers ?? {};
    this.log = options.log ?? {};
  }
}

export function toProblem(error: DomainError, instance: string, requestId: string): Problem {
  const problem: Problem = {
    // A 5xx uses about:blank and reveals nothing beyond the request id (SEC-304).
    type: error.status >= 500 && error.code === 'internal' ? 'about:blank' : `urn:pp:problem:${error.code}`,
    title: error.title,
    status: error.status,
    detail: error.detail,
    instance,
    code: error.code,
    requestId,
  };
  for (const [key, value] of Object.entries(error.extra)) problem[key] = value;
  if (error.errors && error.errors.length > 0) problem.errors = error.errors;
  return problem;
}

export function validationError(errors: ProblemError[], detail = 'The request failed validation.'): DomainError {
  return new DomainError('validation', { detail, errors });
}

// ---- Zod issues to errors[] (API-060, API-063) --------------------------------------------------------------------

/**
 * Domain codes a schema check may carry in `params.code` that Part 4 defines (ruling Q19: reported as such, with the
 * library's message replaced by ours). Any other `params.code` is mapped by FALLBACK_CODES below.
 */
export const PART4_PASS_THROUGH_CODES: readonly string[] = [
  'value.precision_exceeded', 'assignment.allocation_invalid', 'capacity.percent_range', 'task.effort_invalid',
  // P2 (reference data): codes of section 26.1 that a schema check raises (Q19).
  'settings.invalid', 'capacity.from_duplicate', 'capacity.from_invalid', 'event.dates_invalid', 'event.scope_projects_required',
  // P3 (projects): codes of section 26.1 that a schema check raises.
  'project.key_invalid',
  // OWN-D25 (waits): `days` outside 1 to 1305 or not whole
  'wait.days_invalid',
  // P4a (milestones, tasks)
  'milestone.date_invalid',
  // P4b (assignments, dependencies, external references): API-166 `duplicate_external_ref` is an API code with no dot
  'dependency.date_invalid', 'dependency.window_invalid', 'duplicate_external_ref',
];

/**
 * P0's primitives tag their refinements with `params.code` values that Part 4 does not define; API-028 and API-025
 * name the Zod spelling a client sees: over a limit is `too_big`, a malformed date or URL is `invalid_format`.
 */
export const FALLBACK_CODES: Readonly<Record<string, string>> = {
  'value.too_long': 'too_big',
  'value.control_character': 'invalid_format',
  'value.invalid_url': 'invalid_format',
  'value.invalid_date': 'invalid_format',
  'value.not_allowed': 'invalid_value',
};

const SENSITIVE_NAME = /(password|token|secret|code|hash)$/i;

export function jsonPointer(path: readonly PropertyKey[]): string {
  return path.map((segment) => `/${String(segment).replaceAll('~', '~0').replaceAll('/', '~1')}`).join('');
}

function codeOf(issue: z.core.$ZodIssue): string {
  if (issue.code === 'custom') {
    const tagged = (issue as { params?: Record<string, unknown> }).params?.code;
    if (typeof tagged === 'string') {
      if (PART4_PASS_THROUGH_CODES.includes(tagged)) return tagged;
      const fallback = FALLBACK_CODES[tagged];
      if (fallback !== undefined) return fallback;
    }
  }
  return issue.code;
}

function paramsOf(issue: z.core.$ZodIssue): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  const bag = issue as unknown as Record<string, unknown>;
  for (const key of ['origin', 'minimum', 'maximum', 'inclusive', 'expected', 'format']) {
    if (bag[key] !== undefined && (typeof bag[key] === 'string' || typeof bag[key] === 'number' || typeof bag[key] === 'boolean')) {
      out[key] = bag[key];
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Maps Zod issues one-to-one to `errors[]` (API-060). `unrecognized_keys` becomes one entry per key; on `source: query`
 * the code is `unknown_parameter` and the path is the parameter's name (API-063). A message about a field named
 * `password`, `token`, `secret`, `code` or `*Hash` is replaced by a generic one so no value is echoed (SEC-300).
 */
export function zodIssuesToErrors(issues: readonly z.core.$ZodIssue[], source: ProblemSource, base: readonly PropertyKey[] = []): ProblemError[] {
  const out: ProblemError[] = [];
  for (const issue of issues) {
    const full = [...base, ...issue.path];
    if (issue.code === 'unrecognized_keys') {
      for (const key of issue.keys) {
        if (source === 'body') {
          out.push({ source, path: jsonPointer([...full, key]), code: 'unrecognized_keys', message: 'Unrecognised key.' });
        } else {
          out.push({ source, path: String(key), code: source === 'query' ? 'unknown_parameter' : 'unrecognized_keys', message: `Unknown ${source} parameter.` });
        }
      }
      continue;
    }
    const last = full[full.length - 1];
    const sensitive = typeof last === 'string' && SENSITIVE_NAME.test(last);
    const entry: ProblemError = {
      source,
      path: source === 'body' ? jsonPointer(full) : String(full[0] ?? ''),
      code: codeOf(issue),
      message: sensitive ? 'Invalid value.' : issue.message,
    };
    const params = sensitive ? undefined : paramsOf(issue);
    if (params) entry.params = params;
    out.push(entry);
  }
  return out;
}

export { PROBLEM_CATALOGUE, isProblemCode };
export type { ProblemCode };

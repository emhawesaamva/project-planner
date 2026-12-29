// SEC-430, SEC-431, OPS-400, OPS-401 (OWN-D154): what the application log may say about a failure.
//
// Two things live here. `describeError` is the only form in which an unexpected error reaches the log: its type, its
// code, its message with every quoted, braced and bracketed part removed, and the frames of its stack. A database
// driver's error carries the field values of the document it refused (`keyValue`, `errInfo`, `writeErrors`, the
// `dup key: { ... }` part of its message); none of that is logged. `logSecurityEvent` writes the one `warn` line of a
// failed sign-in, a refused token, a denied call (403) and a rate-limit rejection (429). Neither logs a header, a
// cookie, a query string, a body, a password or a token: only the fields named below.
import type { FastifyBaseLogger, FastifyRequest } from 'fastify';
import { TOKEN_PREFIX } from '@pp/schema';
import type { DomainError } from '../problem/problem.ts';
import type { EventCounters } from '../services/event-counters.ts';
import { principalOf } from './access.ts';

export interface ErrorDescription {
  /** The error's class name (`MongoServerError`, `TypeError`). */
  type: string;
  /** The error's own code when it is a short string or a number (`11000`, `ECONNREFUSED`). */
  code?: string | number;
  /** The driver's name for the code (`DuplicateKey`). */
  codeName?: string;
  /** The message with quoted, braced and bracketed parts and token-shaped values removed, at most 300 characters. */
  message: string;
  /** The `at ...` frames of the stack, at most 12; never a line of the message. */
  stack: string[];
  /** The class name of the cause, when there is one. */
  cause?: string;
}

// shorter than a whole token on purpose: a message may hold a cut one. The prefixes are those of `scanText` (SEC-630 g).
const TOKEN_SHAPED = new RegExp(`\\b${TOKEN_PREFIX}[A-Za-z0-9_-]{16,}`, 'g');
const IDENTIFIER = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;

/** A message with what may be a stored or sent value removed: anything quoted, anything in braces or brackets, anything token-shaped. */
export function scrubMessage(message: string): string {
  let out = message;
  for (const [open, close] of [['{', '}'], ['[', ']']] as const) {
    const from = out.indexOf(open);
    const to = out.lastIndexOf(close);
    if (from !== -1 && to > from) out = `${out.slice(0, from)}${open}…${close}${out.slice(to + 1)}`;
  }
  out = out.replace(/"[^"]*"|'[^']*'|`[^`]*`/g, '"…"').replace(TOKEN_SHAPED, '[redacted]').replace(/\p{Cc}+/gu, ' ');
  return out.length > 300 ? `${out.slice(0, 300)}…` : out;
}

/** A line of a V8 stack: a function, if any, and a place in a file, in Node itself or in no file. */
const FRAME = /^ {4}at (?:(?:async )?(?:new )?[\w$.<>#]+(?: \[as [\w$.<>#]+\])? \((?:(?:file:\/\/|node:|\/)[^\s()]+:\d+:\d+|<anonymous>|index \d+|native)\)|(?:async )?(?:file:\/\/|node:|\/)[^\s()]+:\d+:\d+)$/;

/** What V8 writes before the message: the name, and the code Node adds to it. */
const NAME = /^[\w$.]+(?: \[[\w$.]+\])?/;

/**
 * The frames of an error's stack. The stack begins with the message, and a line of the message can look exactly like a frame, so
 * the name and the message are cut off first. When the stack does not begin with exactly those (the message was changed after the
 * error was made), it is not known where the message ends, and no line is trusted.
 */
function framesOf(error: Error): string[] {
  const stack = String(error.stack ?? '');
  const message = String(error.message ?? '');
  const afterName = stack.slice(NAME.exec(stack)?.[0].length ?? 0);
  const head = [`: ${message}`, ...(message === '' ? [''] : [])].find((text) => afterName.startsWith(`${text}\n`));
  if (head === undefined) return [];
  return afterName.slice(head.length).split('\n').filter((line) => FRAME.test(line)).map((line) => line.trim()).slice(0, 12);
}

/** The loggable description of a thrown value (SEC-430): never the value itself, never one of its own properties beyond the code. */
export function describeError(error: unknown): ErrorDescription {
  if (!(error instanceof Error)) return { type: typeof error, message: 'a value that is not an Error was thrown', stack: [] };
  const bag = error as Error & { code?: unknown; codeName?: unknown; cause?: unknown };
  const type = typeof error.name === 'string' && IDENTIFIER.test(error.name) ? error.name : 'Error';
  const description: ErrorDescription = {
    type,
    message: scrubMessage(String(error.message ?? '')),
    stack: framesOf(error),
  };
  if (typeof bag.code === 'number' || (typeof bag.code === 'string' && IDENTIFIER.test(bag.code))) description.code = bag.code;
  if (typeof bag.codeName === 'string' && IDENTIFIER.test(bag.codeName)) description.codeName = bag.codeName;
  if (bag.cause instanceof Error && IDENTIFIER.test(bag.cause.name)) description.cause = bag.cause.name;
  return description;
}

export type SecurityEvent = 'auth.signin_failed' | 'auth.signin_blocked' | 'auth.token_rejected' | 'access.denied' | 'rate.limited';

/** The event a problem stands for, or null when it is none of the logged ones (a 401 without a credential is not logged: every expired page sends one). */
export function securityEventOf(error: DomainError, operation: string | null): SecurityEvent | null {
  if (error.code === 'invalid_credentials') return 'auth.signin_failed';
  if (error.code === 'invalid_token') return 'auth.token_rejected';
  if (error.status === 429) return operation === 'auth.login' && error.log.limit === 'signin' ? 'auth.signin_blocked' : 'rate.limited';
  if (error.status === 403) return 'access.denied';
  return null;
}

export interface SecurityLine {
  event: SecurityEvent;
  /** The problem code and status answered. */
  code: string;
  status: number;
  method: string;
  /** The route template, never the URL; null when no route matched. */
  route: string | null;
  /** The registry operation, or the MCP tool's operation; null when none. */
  operation: string | null;
  /** The MCP tool, for a refusal inside a tool call. */
  tool?: string;
  /** How the caller was known when the request was refused. */
  principal: 'anonymous' | 'session' | 'token';
  /** The first `errors[].code` of the problem: which check refused (`host_not_allowed`, `csrf_token_invalid`). */
  reason?: string;
  /** Which limit refused: the sign-in throttle (`signin`), the global window (`global`), a rate class (`read`, `write`, `heavy`) or the token's in-flight limit (`concurrency`). */
  limit?: string;
  /** SEC-431: what the sign-in throttle did with the attempt. */
  throttle?: 'counted' | 'blocked';
  retryAfterSeconds?: number;
  /** SEC-431: the client address, on the sign-in and rate-limit events only (it is what those limits are keyed on). */
  ip?: string;
}

export function securityLine(error: DomainError, at: { method: string; route: string | null; operation: string | null; principal: SecurityLine['principal']; ip?: string; tool?: string }): SecurityLine | null {
  const event = securityEventOf(error, at.operation);
  if (event === null) return null;
  const line: SecurityLine = { event, code: error.code, status: error.status, method: at.method, route: at.route, operation: at.operation, principal: at.principal };
  if (at.tool !== undefined) line.tool = at.tool;
  const reason = error.errors?.[0]?.code;
  if (typeof reason === 'string' && IDENTIFIER.test(reason)) line.reason = reason;
  if (typeof error.log.limit === 'string') line.limit = error.log.limit;
  if (event === 'auth.signin_failed') line.throttle = 'counted';
  if (event === 'auth.signin_blocked') line.throttle = 'blocked';
  const retry = error.extra.retryAfterSeconds;
  if (typeof retry === 'number') line.retryAfterSeconds = retry;
  if (event !== 'access.denied' && at.ip !== undefined) line.ip = at.ip;
  return line;
}

const MESSAGE = 'security event';

/** The class of the caller: how it authenticated, or for a resolver that names no credential, the channel it acts on. */
function principalClass(request: FastifyRequest): SecurityLine['principal'] {
  const principal = principalOf(request);
  if (!principal) return 'anonymous';
  return principal.credential?.kind ?? (principal.access.channel === 'ui' ? 'session' : 'token');
}

/** Writes the line of a REST or `/mcp` HTTP refusal. The request's logger adds the request id. */
export function logSecurityEvent(request: FastifyRequest, error: DomainError): void {
  if (error.status !== 403 && error.status !== 429 && error.code !== 'invalid_credentials' && error.code !== 'invalid_token') return;
  const line = securityLine(error, {
    method: request.method,
    route: request.routeOptions?.url ?? null,
    operation: (request.routeOptions?.config as { operation?: string } | undefined)?.operation ?? null,
    principal: principalClass(request),
    ip: request.ip,
  });
  if (!line) return;
  request.log.warn(line, MESSAGE);
  request.server.eventCounters?.record(line.event); // OPS-410: the 24-hour counts of `system.status`
}

/** Writes the line of a refusal inside an MCP tool call (the HTTP answer is 200 with a tool error, so the request log does not show it). */
export function logToolSecurityEvent(log: FastifyBaseLogger, error: DomainError, at: { requestId: string; tool: string; operation: string }, counters?: EventCounters): void {
  const line = securityLine(error, { method: 'POST', route: '/mcp', operation: at.operation, principal: 'token', tool: at.tool });
  if (!line) return;
  log.warn({ reqId: at.requestId, ...line }, MESSAGE);
  counters?.record(line.event);
}

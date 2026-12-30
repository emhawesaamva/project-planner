// CV-06, SEC-304: every failure leaves the server as an RFC 9457 problem document with no stack trace, path, driver
// message or library detail. Fastify's own errors (body too large, unsupported media type, invalid JSON, 404) are
// mapped to catalogue codes here, so nothing answers in another shape.
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { MongoNetworkTimeoutError, MongoServerError } from 'mongodb';
import { CommitUnknownError, tookTooLong } from '../db/time-limit.ts';
import { DomainError, toProblem } from '../problem/problem.ts';
import type { ProblemCode } from '../problem/catalogue.ts';
import { describeError, logSecurityEvent } from './security-log.ts';

const FASTIFY_CODES: Record<string, ProblemCode> = {
  FST_ERR_CTP_BODY_TOO_LARGE: 'payload_too_large',
  FST_ERR_CTP_INVALID_MEDIA_TYPE: 'unsupported_media_type',
  FST_ERR_CTP_INVALID_JSON_BODY: 'bad_request',
  FST_ERR_CTP_EMPTY_JSON_BODY: 'bad_request',
  FST_ERR_CTP_INVALID_CONTENT_LENGTH: 'bad_request',
  FST_ERR_CTP_BODY_TIMEOUT: 'request_timeout',
  FST_ERR_CTP_EMPTY_TYPE: 'bad_request',
};

/** Owner 2026-12-30: the client's limits (`db/client.ts`), the server's own for a cursor (code 50), and a commit without an answer. */
const isDatabaseTimeout = (error: unknown): boolean =>
  error instanceof MongoNetworkTimeoutError || error instanceof CommitUnknownError || (error instanceof MongoServerError && error.code === 50) || (error as Error | null)?.name === 'MongoWaitQueueTimeoutError';

/** Maps a thrown value to a DomainError; unknown errors become `internal` and are logged by the caller. */
export function toDomainError(error: unknown): { domain: DomainError; unexpected: boolean } {
  if (error instanceof DomainError) return { domain: error, unexpected: false };
  // a database call that ran out of time is told as such, and still logged as what it is: a fault of the server
  if (isDatabaseTimeout(error)) return { domain: tookTooLong(), unexpected: true };
  const fastify = error as Partial<FastifyError> | null;
  const mapped = fastify?.code ? FASTIFY_CODES[fastify.code] : undefined;
  if (mapped) return { domain: new DomainError(mapped, { detail: GENERIC_DETAIL[mapped] }), unexpected: false };
  if (fastify?.statusCode === 413) return { domain: new DomainError('payload_too_large', { detail: GENERIC_DETAIL.payload_too_large }), unexpected: false };
  if (fastify?.statusCode === 415) return { domain: new DomainError('unsupported_media_type', { detail: GENERIC_DETAIL.unsupported_media_type }), unexpected: false };
  if (typeof fastify?.statusCode === 'number' && fastify.statusCode >= 400 && fastify.statusCode < 500) {
    return { domain: new DomainError('bad_request', { detail: 'The request is malformed.' }), unexpected: false };
  }
  return { domain: new DomainError('internal', { detail: 'An internal error occurred.' }), unexpected: true };
}

const GENERIC_DETAIL: Partial<Record<ProblemCode, string>> = {
  payload_too_large: 'The request body is larger than this operation accepts.',
  unsupported_media_type: 'The request body must be application/json.',
  bad_request: 'The request body is not valid JSON.',
  request_timeout: 'The request was not completed in time.',
};

export function sendProblem(request: FastifyRequest, reply: FastifyReply, error: DomainError): FastifyReply {
  // `instance` is the path only: a query string may carry a credential a client should not have sent (SEC-054, REL-AC-10).
  const problem = toProblem(error, (request.raw.url ?? request.url).split('?')[0] ?? '/', request.id);
  for (const [name, value] of Object.entries(error.headers)) void reply.header(name, value);
  // SEC-431, OPS-401: a failed sign-in, a refused token, a denied call and a rate-limit rejection each leave one line in the log.
  logSecurityEvent(request, error);
  // A problem document is never cached, whatever the path it answers (the API paths already say so, SEC-340).
  return reply.code(error.status).header('cache-control', 'no-store').header('content-type', 'application/problem+json; charset=utf-8').send(problem);
}

/**
 * SEC-304, SEC-340 (OWN-D154): the whole HTTP answer to a request the parser refused, for the socket. The code is Node's
 * (`HPE_HEADER_OVERFLOW`, `ERR_HTTP_REQUEST_TIMEOUT`, any other parse error); the path is unknown, so `instance` is `/`.
 */
const REASON_PHRASES: Record<number, string> = { 400: 'Bad Request', 408: 'Request Timeout', 431: 'Request Header Fields Too Large' };

export function clientErrorResponse(nodeCode: string | undefined, requestId: string, headers: Record<string, string>): string {
  const error =
    nodeCode === 'HPE_HEADER_OVERFLOW' ? new DomainError('header_too_large', { detail: 'The request headers are larger than 16 KiB.' })
    : nodeCode === 'ERR_HTTP_REQUEST_TIMEOUT' ? new DomainError('request_timeout', { detail: GENERIC_DETAIL.request_timeout })
    : new DomainError('bad_request', { detail: 'The request is malformed.' });
  const body = JSON.stringify(toProblem(error, '/', requestId));
  const lines = [
    `HTTP/1.1 ${error.status} ${REASON_PHRASES[error.status] ?? 'Error'}`,
    ...Object.entries(headers).map(([name, value]) => `${name}: ${value}`),
    'content-type: application/problem+json; charset=utf-8',
    `content-length: ${Buffer.byteLength(body)}`,
    'connection: close',
  ];
  return `${lines.join('\r\n')}\r\n\r\n${body}`;
}

/**
 * SEC-345: an unknown path outside `/api` and `/mcp` answers `index.html` (200, GET only, only when `Accept` includes
 * `text/html`); everything else stays the 404 problem. `serveSpa` sends the page and returns true, or returns false.
 */
export type SpaFallback = (request: FastifyRequest, reply: FastifyReply) => Promise<boolean>;

export function installProblemHandlers(app: FastifyInstance, notFound: (request: FastifyRequest) => DomainError, spaFallback?: SpaFallback): void {
  app.setErrorHandler((error, request, reply) => {
    const { domain, unexpected } = toDomainError(error);
    // Detail goes to the log, never to the client (SEC-304); the log record carries the request id. The error object itself is
    // never logged: a driver error carries the values of the document it refused (SEC-430), so the log gets a description of it
    // (under `error`, not `err`: the logger's own `err` serializer would rebuild it).
    if (unexpected) {
      request.log.error({ error: describeError(error) }, 'unhandled error');
      request.server.eventCounters?.record('error'); // OPS-410
    }
    return sendProblem(request, reply, domain);
  });
  app.setNotFoundHandler(async (request, reply) => {
    if (spaFallback && (await spaFallback(request, reply))) return reply;
    return sendProblem(request, reply, notFound(request));
  });
}

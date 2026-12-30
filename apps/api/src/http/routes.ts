// API-001, API-008: every REST route is generated from a registry entry. The adapter authenticates, parses input with
// the registry's Zod schemas, builds the OpContext, calls the handler and wraps the result in the envelope. It holds no
// business logic (CV-03) and never gives a handler a raw HTTP object.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Env } from '../config/env.ts';
import { DomainError, validationError, zodIssuesToErrors } from '../problem/problem.ts';
import type { ProblemError } from '../problem/problem.ts';
import type { OpContext, OperationDef, OperationInput } from '../registry/types.ts';
import type { ParsedList } from './list.ts';
import type { AccessContext, Actor, Principal } from '../services/context.ts';
import type { Services } from '../services/services.ts';
import { todayIn } from '../services/clock.ts';
import { SETTINGS_DEFAULTS } from '@pp/schema';
import { execute } from './execute.ts';
import type { Executed } from './execute.ts';
import { parseList, shapeListBody } from './list.ts';
import { asSent } from '@pp/schema';
import { bodyFaults, queryFaults, sentBody } from './input-guard.ts';
import { IDEMPOTENCY_KEY, requestHashOf } from '../services/idempotency.ts';
import { sendProblem } from './problem-handlers.ts';
import { principalOf } from './access.ts';

/** Resolves the caller of a request, or null (`createPrincipalResolver` is the real one; `denyAll` fails closed). */
export type PrincipalResolver = (request: FastifyRequest) => Promise<Principal | null>;

export const denyAll: PrincipalResolver = async () => null;

export const ANONYMOUS: Principal = {
  access: { userId: 'anonymous', role: 'viewer', tokenId: null, scopes: new Set(), includeRestricted: false, restrictedProjectIds: new Set(), channel: 'api' } satisfies AccessContext,
  actor: { userId: 'anonymous', tokenId: null, name: 'anonymous', tool: null } satisfies Actor,
};

export interface RouteDeps {
  env: Env;
  services: Services;
}

/** OpenAPI path template to Fastify path: `/projects/{projectRef}` becomes `/projects/:projectRef`. */
export function fastifyPath(operation: OperationDef): string {
  const template = operation.rest.path.replace(/\{([A-Za-z0-9_]+)\}/g, ':$1');
  return operation.rest.base === 'root' ? template : `/api/v1${template}`;
}

export function restUrl(operation: OperationDef): string {
  return operation.rest.base === 'root' ? operation.rest.path : `/api/v1${operation.rest.path}`;
}

/** SEC-300: the two headers an operation reads, parsed like the rest of the request. */
const IfMatch = z.string().regex(/^"\d{1,12}"$/).transform((value) => Number(value.slice(1, -1)));
const IdempotencyKey = z.string().regex(IDEMPOTENCY_KEY);

function acceptsJson(header: string | undefined): boolean {
  if (header === undefined || header.trim() === '') return true;
  return header.split(',').some((range) => {
    const type = (range.split(';')[0] ?? '').trim().toLowerCase();
    return type === '*/*' || type === 'application/*' || type === 'application/json';
  });
}

function rawQuery(request: FastifyRequest): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(request.query as Record<string, unknown>)) {
    // A repeated parameter equals a comma list (API-053).
    out[key] = Array.isArray(value) ? value.map(String).join(',') : String(value);
  }
  return out;
}

function parseWith(schema: z.ZodObject<z.ZodRawShape> | undefined, value: unknown, source: 'path' | 'query' | 'body', errors: ProblemError[]): Record<string, unknown> {
  if (!schema) {
    if (source === 'query' && value && typeof value === 'object' && Object.keys(value).length > 0) {
      for (const key of Object.keys(value)) errors.push({ source: 'query', path: key, code: 'unknown_parameter', message: 'Unknown query parameter.' });
    }
    return {};
  }
  const result = schema.safeParse(value);
  if (result.success) return result.data as Record<string, unknown>;
  errors.push(...zodIssuesToErrors(result.error.issues, source));
  return {};
}

function hasRequiredKeys(schema: z.ZodObject<z.ZodRawShape>): boolean {
  return Object.values(schema.shape).some((field) => !(field as z.ZodType).safeParse(undefined).success);
}

export function registerRegistryRoutes(app: FastifyInstance, operations: readonly OperationDef[], deps: RouteDeps): void {
  for (const operation of operations) {
    app.route({
      method: operation.rest.method,
      url: fastifyPath(operation),
      ...(operation.rest.bodyLimit ? { bodyLimit: operation.rest.bodyLimit } : {}),
      config: { operation: operation.name },
      handler: async (request, reply) => handle(operation, deps, request, reply),
    });
  }
}

async function handle(operation: OperationDef, deps: RouteDeps, request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
  if (operation.outputKind === 'json' && !acceptsJson(request.headers.accept)) {
    throw new DomainError('not_acceptable', { detail: 'This operation answers application/json.' });
  }
  for (const value of Object.values((request.params ?? {}) as Record<string, string>)) {
    if (value.length > 128) throw new DomainError('uri_too_long', { detail: 'A path parameter is longer than 128 characters.' });
  }
  const response = await runOperation(operation, deps, {
    principal: principalOf(request) ?? ANONYMOUS,
    requestId: request.id,
    client: { ip: request.ip, userAgent: typeof request.headers['user-agent'] === 'string' ? request.headers['user-agent'] : null },
    path: request.params,
    query: rawQuery(request),
    body: request.body,
    ifMatch: request.headers['if-match'],
    idempotencyKey: request.headers['idempotency-key'],
    url: request.url,
  });
  if (reply.sent) return reply; // answered already, as it took too long
  for (const [name, value] of Object.entries(response.headers)) void reply.header(name, value);
  if (response.replayed) void reply.header('idempotent-replayed', 'true');
  if (operation.outputKind === 'none' || response.status === 308) return reply.code(response.status).send(); // a 308 carries `Location` only
  return reply.code(response.status).header('content-type', 'application/json; charset=utf-8').send(response.body);
}

/**
 * One call of an operation, in the transport-neutral form both adapters build (REST here, MCP in `mcp/`): the raw path,
 * the query as the strings a URL carries, the body, and the two precondition headers as their wire values. MCP-002,
 * MCP-613: parsing, the list grammar, `asOf`, audience, `If-Match`, idempotency, the handler and the envelope are this one
 * function, so a tool can differ from REST only in what its adapter feeds in.
 */
export interface OperationCall {
  principal: Principal;
  requestId: string;
  client: { ip: string; userAgent: string | null };
  path: unknown;
  query: Record<string, string>;
  body: unknown;
  /** The `If-Match` wire value (a quoted integer), if any. */
  ifMatch?: unknown;
  /** The `Idempotency-Key` wire value, if any. */
  idempotencyKey?: unknown;
  /** The request URL, hashed with the body for the idempotency comparison. */
  url: string;
  /**
   * Set by the MCP adapter for the preview of a dry run: `judgeSent` had the caller's words before the adapter put stored ones beside them, and those are
   * not judged (OWN-D176). Every other rule of the operation holds.
   */
  judged?: true;
  /** Set by the MCP adapter: the tool name the audit record carries (DM-501). */
  tool?: string;
}

/** SEC-303: judges what a caller sent for an operation before anything is added to it, as `runOperation` does; the query and the body as they go on. */
export function judgeSent(operation: OperationDef, query: Record<string, string>, body: Record<string, unknown>): { query: Record<string, string>; body: Record<string, unknown> } {
  const errors = [...queryFaults(query), ...bodyFaults(body)];
  if (errors.length > 0) throw validationError(errors);
  return {
    query: operation.input.query ? (asSent(operation.input.query, query) as Record<string, string>) : query,
    body: operation.input.body ? (sentBody(operation.input.body, body) as Record<string, unknown>) : body,
  };
}

export async function runOperation(operation: OperationDef, deps: RouteDeps, call: OperationCall): Promise<Executed> {
  const errors: ProblemError[] = [];
  const pathErrors: ProblemError[] = [];
  const path = parseWith(operation.input.path, call.path ?? {}, 'path', pathErrors);
  // A path parameter that does not parse (a wrong id prefix) names no entity: 404, never 422 (API-175).
  if (pathErrors.length > 0) throw new DomainError('not_found', { detail: 'No such resource.' });

  // SEC-303: a control character in a query value is refused before anything reads it (a NUL cannot be part of a database pattern)
  const queryErrors = queryFaults(call.query);
  if (queryErrors.length > 0) throw validationError(queryErrors);

  // A list operation's grammar (API-051..058) is parsed first; what is left goes to its own query schema.
  let listInput: ParsedList | undefined;
  let queryRaw = call.query;
  if (operation.list) {
    const itemSchema = (operation.output as unknown as { element?: { shape?: Record<string, unknown> } }).element;
    const split = parseList(queryRaw, {
      operation: operation.name,
      spec: operation.list,
      extraKeys: Object.keys(operation.input.query?.shape ?? {}),
      itemFields: Object.keys(itemSchema?.shape ?? {}),
    });
    listInput = split.list;
    queryRaw = split.rest;
  }
  const query = parseWith(operation.input.query, operation.input.query ? asSent(operation.input.query, queryRaw) : queryRaw, 'query', errors);
  let body: Record<string, unknown> = {};
  if (operation.input.body) {
    if (call.body === undefined || call.body === null) {
      if (hasRequiredKeys(operation.input.body)) throw new DomainError('bad_request', { detail: 'A JSON request body is required.' });
    }
    // a public operation is the sign-in: a password is compared, never cleaned and never judged
    const judge = !operation.rest.public && call.judged !== true;
    body = parseWith(operation.input.body, (judge ? sentBody(operation.input.body, call.body) : call.body) ?? {}, 'body', errors);
    // SEC-302, SEC-303: keys, levels and characters, once the schema found nothing
    if (errors.length === 0 && judge) errors.push(...bodyFaults(call.body));
  }

  // API-043: If-Match is a quoted integer; weak validators and `*` are 422, a missing one 428.
  let ifMatch: number | undefined;
  const ifMatchHeader = call.ifMatch;
  if (operation.concurrency === 'if_match') {
    if (ifMatchHeader === undefined) {
      if (errors.length === 0) throw new DomainError('precondition_required', { detail: 'The If-Match header is required.' });
    } else {
      const version = IfMatch.safeParse(ifMatchHeader);
      if (!version.success) errors.push({ source: 'header', path: 'If-Match', code: 'invalid_if_match', message: 'If-Match must be a quoted version number.' });
      else ifMatch = version.data;
    }
  }
  // API-047: a malformed key is 422; an operation that does not honour keys ignores the header (API-050).
  const keyHeader = call.idempotencyKey;
  const honoursKey = operation.mutating && operation.idempotency === 'key';
  if (honoursKey && keyHeader !== undefined && !IdempotencyKey.safeParse(keyHeader).success) {
    errors.push({ source: 'header', path: 'Idempotency-Key', code: 'invalid_idempotency_key', message: 'Idempotency-Key must be 1-128 characters from A-Z a-z 0-9 _ . : -.' });
  }
  if (errors.length > 0) throw validationError(errors);

  const principal = call.principal;
  // API-084, F3: `asOf` overrides "today" for this request only, for an owner or a planner
  const asOf = operation.asOf && typeof query.asOf === 'string' ? query.asOf : null;
  if (asOf !== null && principal.access.role !== 'owner' && principal.access.role !== 'planner') {
    throw new DomainError('forbidden', { detail: 'asOf is for the owner and planners.', errors: [{ source: 'query', path: 'asOf', code: 'as_of_not_permitted', message: 'asOf is not permitted for this role.' }] });
  }
  const actor = call.tool ? { ...principal.actor, tool: call.tool } : principal.actor;
  const ctx: OpContext = {
    access: principal.access,
    actor,
    channel: principal.access.channel,
    requestId: call.requestId,
    // Public operations answer without a database call (system.live must work with the database stopped).
    today: asOf ?? (operation.rest.public ? todayIn(SETTINGS_DEFAULTS.timezone, deps.services.clock.now()) : await deps.services.today()),
    asOf,
    // API-072: `audience=presentation` redacts the internal fields of an operation that declares it
    audience: operation.audience === 'redacts' && query.audience === 'presentation' ? 'presentation' : 'internal',
    services: deps.services,
    client: call.client,
    ...(principal.credential ? { credential: principal.credential } : {}),
    ...(ifMatch !== undefined ? { ifMatch } : {}),
    ...(honoursKey && typeof keyHeader === 'string' ? { idempotencyKey: keyHeader } : {}),
  };
  const input: OperationInput = { path, query, body, ...(listInput ? { list: listInput } : {}) };
  const idempotency =
    honoursKey && typeof keyHeader === 'string'
      ? {
          principalId: principal.access.tokenId ?? principal.access.userId,
          key: keyHeader,
          method: operation.rest.method,
          pathTemplate: operation.rest.path,
          requestHash: requestHashOf({ method: operation.rest.method, url: call.url, body: call.body, ifMatch: typeof ifMatchHeader === 'string' ? ifMatchHeader : undefined }),
        }
      : undefined;
  const response = await execute(operation, ctx, input, idempotency ? { idempotency } : {});
  if (operation.list && listInput && response.status === 200) shapeListBody(response.body as { data?: unknown; meta?: Record<string, unknown> }, listInput, operation.list);
  return response;
}

export { sendProblem };

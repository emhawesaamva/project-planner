// API-110..113, API-116: the OpenAPI 3.1 document, generated from the registry and from the Zod schemas the requests are
// validated with (no handwritten fragments except `info.description` and the tag descriptions). The output is
// deterministic: operations sorted by path then method, every object's keys sorted, no timestamps.
import { RATE_DEFAULTS } from '../config/limits.ts';
import { z } from 'zod';
import { ProblemErrorSchema, ProblemSchema } from '@pp/schema';
import { PROBLEM_CATALOGUE } from '../problem/catalogue.ts';
import type { Area, OperationDef, ObjectSchema } from '../registry/types.ts';
import { restUrl } from '../http/routes.ts';

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };

export interface GenerateOptions {
  /** The product name for `info.title` (`APP_NAME`); never an installation name. */
  productName: string;
  /** The API minor (API-120); `info.version` is `1.<minor>`. */
  minor: number;
}

const AREA_DESCRIPTIONS: Readonly<Record<Area, string>> = {
  system: 'Liveness, readiness and version of the service.',
  auth: 'Sign-in, second factor, session and password operations.',
  users: 'User accounts and per-user preferences.',
  tokens: 'Personal access tokens for scripted and tool access.',
  settings: 'Application-wide settings.',
  people: 'People who own and are assigned to work.',
  goals: 'Strategic goals that projects serve.',
  groups: 'Groups of projects.',
  events: 'Calendar events that constrain plans.',
  projects: 'Projects and their lifecycle.',
  milestones: 'Dated milestones of a project.',
  tasks: 'Tasks of a project.',
  waits: 'Waits of a project: pauses in which its allocated people do no work (OWN-D25).',
  assignments: 'Assignments of people to projects.',
  dependencies: 'Dependencies between projects, milestones and tasks.',
  attachments: 'Attachments on plan entities.',
  externalRefs: 'References to external systems.',
  proposals: 'Proposed changes awaiting review.',
  changes: 'The change feed and change sets.',
  savedViews: 'Saved views of lists and boards.',
  trash: 'The permanent delete of a deleted project or person.',
  audit: 'The audit log.',
  search: 'Search across entities.',
  lookup: 'Lookup values for pickers.',
  guide: 'The built-in guide.',
  exports: 'Exports of plan data.',
  plan: 'Planning computations and explanations.',
};

const STATUS_PHRASES: Readonly<Record<number, string>> = {
  400: 'Bad request', 401: 'Authentication required', 403: 'Forbidden', 404: 'Not found', 405: 'Method not allowed',
  308: 'Permanent redirect', 406: 'Not acceptable', 409: 'Conflict', 413: 'Payload too large', 414: 'URI too long', 415: 'Unsupported media type',
  422: 'Validation failed', 428: 'Precondition required', 429: 'Too many requests', 500: 'Internal error', 503: 'Service unavailable', 504: 'Took too long',
};

const INFO_DESCRIPTION = [
  'Programmatic access to the project plan. Every operation is described once in the service registry; this document, the REST routes and the typed client are generated from it.',
  '',
  'Authentication: a browser session cookie (`__Host-pp_session`, with the `X-PP-CSRF` header on every write) or the single API token (`Authorization: Bearer pp_...`, REL-112). Public operations are marked `security: []`.',
  '',
  'Envelope: a successful response is `{ "data": ... }`, with `page` on lists, `warnings` and `changeSetId` on writes, and `meta` where noted. Errors are RFC 9457 `application/problem+json` documents carrying a stable `code` and, for validation failures, `errors[]`.',
  '',
  'Concurrency: a write to an existing entity carries `If-Match: "<version>"` taken from the `ETag` of the last read; a missing header is 428, a stale one 409.',
  '',
  'Idempotency: a write may carry `Idempotency-Key`; a repeat with the same key and body replays the first response (`Idempotent-Replayed: true`), a repeat with a different body is 422.',
  '',
  `Rate limits: requests are counted per caller in a rolling 60 seconds, in the class of the operation (\`x-pp-rate-limit\`: \`read\`, \`write\` or \`heavy\`; \`auth\` is counted in none). The API token: ${RATE_DEFAULTS.token.read} reads, ${RATE_DEFAULTS.token.write} writes and ${RATE_DEFAULTS.token.heavy} heavy calls a minute, and ${RATE_DEFAULTS.token.concurrency} requests in flight at one time; a browser session: ${RATE_DEFAULTS.session.read} reads, ${RATE_DEFAULTS.session.write} writes and ${RATE_DEFAULTS.session.heavy} heavy calls a minute. REST and MCP share the token's counts, and a deployment may lower the token's. Over a limit the answer is 429 \`rate_limited\` with \`Retry-After\` and \`retryAfterSeconds\`; nothing was done and no \`Idempotency-Key\` was used up. Every address is also limited as a whole, before the caller is known.`,
  '',
  'Clients must ignore unknown response fields and tolerate unknown enum values; the API evolves by minor versions without notice of compatible changes.',
].join('\n');

// ---- helpers ------------------------------------------------------------------------------------------------------

function sortKeys(value: Json): Json {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    const out: JsonObject = {};
    for (const key of Object.keys(value).sort()) out[key] = sortKeys(value[key] as Json);
    return out;
  }
  return value;
}

function pascal(name: string): string {
  return name.split('.').map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join('');
}

/** A Zod schema as a JSON Schema 2020-12 fragment (OpenAPI 3.1 is a superset of that dialect). */
export function jsonSchemaOf(schema: z.ZodType, io: 'input' | 'output' = 'input'): JsonObject {
  const converted = z.toJSONSchema(schema, { target: 'draft-2020-12', io, unrepresentable: 'throw' }) as JsonObject;
  delete converted.$schema;
  return converted;
}

function propertiesOf(schema: ObjectSchema): { name: string; schema: JsonObject; required: boolean }[] {
  const json = jsonSchemaOf(schema);
  const properties = (json.properties ?? {}) as JsonObject;
  const required = new Set((json.required ?? []) as string[]);
  return Object.keys(properties).sort().map((name) => ({ name, schema: properties[name] as JsonObject, required: required.has(name) }));
}

function ref(kind: 'schemas' | 'parameters' | 'responses' | 'headers', name: string): JsonObject {
  return { $ref: `#/components/${kind}/${name}` };
}

// ---- components ---------------------------------------------------------------------------------------------------

export function standardParameters(): JsonObject {
  const header = (name: string, description: string, schema: JsonObject, required = false): JsonObject => ({ name, in: 'header', required, description, schema });
  const query = (name: string, description: string, schema: JsonObject): JsonObject => ({ name, in: 'query', required: false, description, schema });
  return {
    IfMatch: header('If-Match', 'The version of the entity being changed, as the quoted integer of its `ETag` (API-043).', { type: 'string', pattern: '^"\\d{1,12}"$' }, true),
    IdempotencyKey: header('Idempotency-Key', 'A client-chosen key making a retried write safe (API-047).', { type: 'string', pattern: '^[A-Za-z0-9_.:-]{1,128}$' }),
    XRequestId: header('X-Request-Id', 'A client request id, echoed on the response (API-013).', { type: 'string', pattern: '^[A-Za-z0-9_-]{8,64}$' }),
    Limit: query('limit', 'Page size, 1-200, default 50 (API-051).', { type: 'integer', minimum: 1, maximum: 200, default: 50 }),
    Cursor: query('cursor', 'Opaque cursor from `page.nextCursor` (API-051).', { type: 'string' }),
    Sort: query('sort', 'Comma list of sortable fields, a leading `-` for descending (API-052).', { type: 'string' }),
    Fields: query('fields', 'Comma list of top-level members to return (API-055).', { type: 'string' }),
    Expand: query('expand', 'Comma list of related members to embed (API-056).', { type: 'string' }),
    Compact: query('compact', 'Omit empty members and truncate Markdown (API-058).', { type: 'boolean' }),
    Audience: query('audience', 'Read as `internal` or `presentation` (redacted).', { type: 'string', enum: ['internal', 'presentation'] }),
    AsOf: query('asOf', 'Evaluate relative to this plan date, `YYYY-MM-DD` (API-084).', { type: 'string', format: 'date' }),
  };
}

function standardHeaders(): JsonObject {
  const text = (description: string, schema: JsonObject = { type: 'string' }): JsonObject => ({ description, schema });
  return {
    ETag: text('The version of the returned entity as a quoted integer (API-040).'),
    Location: text('The URL of the created resource.'),
    'X-Request-Id': text('The request id, client-supplied or generated (API-013).'),
    'X-API-Version': text('The API version, `1.<minor>` (API-120).'),
    'X-RateLimit-Limit': text('Requests allowed in a window of 60 seconds for the limit that applied: the rate class of the operation for a known caller, the limit of the address otherwise (API-081).', { type: 'integer' }),
    'X-RateLimit-Remaining': text('Requests left in the current window of that limit (API-081).', { type: 'integer' }),
    'X-RateLimit-Reset': text('The time at which that window has refilled, in seconds since the epoch, UTC (API-081).', { type: 'integer' }),
    'Retry-After': text('Seconds to wait before retrying (API-081).', { type: 'integer' }),
    'Idempotent-Replayed': text('`true` when the response is a replay of the first answer to this key (API-047).'),
  };
}

function problemResponses(): JsonObject {
  const out: JsonObject = {};
  for (const status of Object.keys(STATUS_PHRASES).map(Number).filter((s) => s >= 400)) {
    out[`Problem${status}`] = {
      description: STATUS_PHRASES[status] ?? 'Error',
      headers: { 'X-Request-Id': ref('headers', 'X-Request-Id') },
      content: { 'application/problem+json': { schema: ref('schemas', 'Problem') } },
    };
  }
  return out;
}

// ---- operations ---------------------------------------------------------------------------------------------------

/** The statuses an operation can answer besides its success status (API-111 (2)). */
export function problemStatusesOf(operation: OperationDef): number[] {
  const statuses = new Set<number>(operation.problemStatuses ?? []);
  statuses.add(429);
  if (!operation.rest.public) {
    statuses.add(401);
    statuses.add(403);
  }
  if (operation.input.path && Object.keys(operation.input.path.shape).length > 0) statuses.add(404);
  if (operation.input.query || operation.input.body || operation.mutating || operation.list) statuses.add(422);
  if (operation.concurrency === 'if_match') {
    statuses.add(409);
    statuses.add(428);
  }
  if (operation.idempotency === 'key') statuses.add(409);
  if (operation.mutating) statuses.add(409);
  return [...statuses].filter((status) => status !== operation.rest.successStatus).sort((a, b) => a - b);
}

export function parametersOf(operation: OperationDef): Json[] {
  const parameters: Json[] = [];
  if (operation.input.path) {
    for (const p of propertiesOf(operation.input.path)) parameters.push({ name: p.name, in: 'path', required: true, schema: p.schema });
  }
  if (operation.input.query) {
    for (const p of propertiesOf(operation.input.query)) parameters.push({ name: p.name, in: 'query', required: p.required, schema: p.schema });
  }
  if (operation.list) {
    for (const name of ['Limit', 'Cursor', 'Sort', 'Fields', 'Compact']) parameters.push(ref('parameters', name));
    const query = (name: string, schema: JsonObject): Json => ({ name, in: 'query', required: false, schema });
    parameters.push(query('count', { type: 'boolean' }));
    if (operation.list.textFields && operation.list.textFields.length > 0) parameters.push(query('q', { type: 'string', maxLength: 200 }));
    for (const [name, filter] of Object.entries(operation.list.filters).sort(([a], [b]) => a.localeCompare(b))) {
      const type: JsonObject = filter.type === 'date' || filter.type === 'plandate' ? { type: 'string', format: 'date' } : { type: filter.type, ...(filter.values ? { enum: [...filter.values] } : {}) };
      parameters.push(query(name, type));
      if (filter.type === 'number' || filter.type === 'date' || filter.type === 'plandate') for (const suffix of ['gt', 'gte', 'lt', 'lte']) parameters.push(query(`${name}.${suffix}`, type));
      if (filter.nullable) parameters.push(query(`${name}.null`, { type: 'boolean' }));
    }
    if (operation.list.expandable && operation.list.expandable.length > 0) parameters.push(ref('parameters', 'Expand'));
  }
  if (operation.asOf) parameters.push(ref('parameters', 'AsOf'));
  if (operation.audience === 'redacts') parameters.push(ref('parameters', 'Audience'));
  if (operation.concurrency === 'if_match') parameters.push(ref('parameters', 'IfMatch'));
  if (operation.idempotency === 'key') parameters.push(ref('parameters', 'IdempotencyKey'));
  parameters.push(ref('parameters', 'XRequestId'));
  return parameters;
}

function envelopeSchema(operation: OperationDef, dataRef: JsonObject): JsonObject {
  if (operation.rest.bare) return dataRef;
  const properties: JsonObject = { data: dataRef, meta: { type: 'object', additionalProperties: true } };
  const required = ['data'];
  if (operation.list) {
    properties.page = {
      type: 'object',
      properties: { limit: { type: 'integer' }, nextCursor: { type: ['string', 'null'] }, hasMore: { type: 'boolean' }, total: { type: 'integer' } },
      required: ['limit', 'nextCursor', 'hasMore'],
    };
    required.push('page');
  } else if (operation.area === 'plan') {
    // `plan.scheduleNotes` pages with `limit` and `cursor` (API-103); every other model leaves `page` out
    properties.page = { type: 'object', properties: { limit: { type: 'integer' }, nextCursor: { type: ['string', 'null'] }, hasMore: { type: 'boolean' } }, required: ['limit', 'nextCursor', 'hasMore'] };
  } else if (operation.mutating) {
    properties.warnings = { type: 'array', items: { type: 'object', additionalProperties: true } };
    properties.changeSetId = { type: ['string', 'null'] };
    required.push('warnings', 'changeSetId');
  }
  return { type: 'object', properties, required: required.sort() };
}

function operationObject(operation: OperationDef, schemas: JsonObject): JsonObject {
  const name = pascal(operation.name);
  const dataName = `${name}Data`;
  if (operation.outputKind !== 'none') schemas[dataName] = jsonSchemaOf(operation.output, 'output');
  const body = operation.input.body;
  if (body) schemas[`${name}Request`] = jsonSchemaOf(body);

  const successHeaders: JsonObject = { 'X-Request-Id': ref('headers', 'X-Request-Id') };
  if (!operation.rest.bare) {
    if (operation.rest.successStatus === 201) successHeaders.Location = ref('headers', 'Location');
    if (operation.mutating && operation.concurrency !== 'none') successHeaders.ETag = ref('headers', 'ETag');
    if (!operation.mutating && !operation.list && Object.keys(operation.input.path?.shape ?? {}).length > 0) successHeaders.ETag = ref('headers', 'ETag');
    if (operation.idempotency === 'key') successHeaders['Idempotent-Replayed'] = ref('headers', 'Idempotent-Replayed');
  }

  const responses: JsonObject = {};
  const successExamples: JsonObject = {};
  const problemExamples = new Map<number, JsonObject>();
  const extraStatuses = new Map<number, JsonObject>();
  for (const example of operation.examples) {
    const status = example.status ?? operation.rest.successStatus;
    if (status === operation.rest.successStatus) {
      successExamples[example.name] = { value: example.response as Json };
    } else if (status >= 400) {
      const group = problemExamples.get(status) ?? {};
      group[example.name] = { value: example.response as Json };
      problemExamples.set(status, group);
    } else {
      const group = extraStatuses.get(status) ?? {};
      group[example.name] = { value: example.response as Json };
      extraStatuses.set(status, group);
    }
  }

  const success: JsonObject = { description: 'Success', headers: successHeaders };
  if (operation.outputKind === 'none') {
    // A 204 carries no body; sign-in and sign-out set or clear the session cookie.
    success.description = 'No content';
    if (operation.area === 'auth') successHeaders['Set-Cookie'] = { description: 'The session cookie (sign-in) or its removal (sign-out).', schema: { type: 'string' } };
  } else if (operation.outputKind === 'json') {
    success.content = { 'application/json': { schema: envelopeSchema(operation, ref('schemas', dataName)), ...(Object.keys(successExamples).length > 0 ? { examples: successExamples } : {}) } };
  } else {
    success.content = { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } };
  }
  responses[String(operation.rest.successStatus)] = success;

  for (const [status, examples] of [...extraStatuses.entries()].sort(([a], [b]) => a - b)) {
    responses[String(status)] = { description: 'Alternative success', content: { 'application/json': { schema: envelopeSchema(operation, ref('schemas', dataName)), examples } } };
  }
  const problemStatuses = new Set([...problemStatusesOf(operation), ...problemExamples.keys()]);
  for (const status of [...problemStatuses].sort((a, b) => a - b)) {
    const examples = problemExamples.get(status);
    // A bare operation's failure (readiness 503) is its own body, not a problem document.
    const bareFailure = operation.rest.bare && examples !== undefined && !(Object.values(examples)[0] as { value: { code?: unknown } }).value.code;
    if (bareFailure) {
      responses[String(status)] = { description: STATUS_PHRASES[status] ?? 'Error', content: { 'application/json': { schema: ref('schemas', `${name}Failure`), examples } } };
      schemas[`${name}Failure`] = { type: 'object', properties: { status: { const: 'fail' } }, required: ['status'], additionalProperties: false };
    } else if (examples) {
      responses[String(status)] = {
        description: STATUS_PHRASES[status] ?? 'Error',
        headers: { 'X-Request-Id': ref('headers', 'X-Request-Id') },
        content: { 'application/problem+json': { schema: ref('schemas', 'Problem'), examples } },
      };
    } else if (status < 400) {
      // a redirect (a retired project key answers 308) carries `Location` and no body
      responses[String(status)] = { description: STATUS_PHRASES[status] ?? 'Redirect', headers: { Location: { description: 'The canonical URL of the resource.', schema: { type: 'string' } } } };
    } else {
      responses[String(status)] = ref('responses', `Problem${status}`);
    }
  }

  const requestExamples: JsonObject = {};
  for (const example of operation.examples) {
    if (example.request?.body !== undefined) requestExamples[example.name] = { value: example.request.body as Json };
  }

  const out: JsonObject = {
    operationId: operation.name,
    tags: [operation.area],
    summary: operation.summary,
    description: operation.description,
    parameters: parametersOf(operation),
    responses,
    security: operation.rest.public ? [] : [{ bearerAuth: [] }, { cookieAuth: [] }],
    'x-pp-required-role': operation.authz.minRole,
    'x-pp-required-scopes': [...operation.authz.scopes],
    'x-pp-session-only': operation.rest.sessionOnly === true,
    'x-pp-mcp-tool': operation.mcp ? operation.mcp.toolName : null,
    'x-pp-idempotency': operation.idempotency,
    'x-pp-rate-limit': operation.rateLimit,
    'x-pp-audit': operation.audit === 'none' ? 'none' : { actions: [...operation.audit.actions], entities: [...operation.audit.entities] },
    'x-pp-audience': operation.audience,
    'x-pp-since': operation.since,
  };
  if (body) {
    out.requestBody = {
      required: Object.values(body.shape).some((field) => !(field as z.ZodType).safeParse(undefined).success),
      content: { 'application/json': { schema: ref('schemas', `${name}Request`), ...(Object.keys(requestExamples).length > 0 ? { examples: requestExamples } : {}) } },
    };
  }
  if (operation.deprecated) {
    out.deprecated = true;
    if (operation.deprecated.sunset) out['x-pp-sunset'] = operation.deprecated.sunset;
  }
  return out;
}

export function generateOpenApi(operations: readonly OperationDef[], options: GenerateOptions): JsonObject {
  const schemas: JsonObject = { Problem: jsonSchemaOf(ProblemSchema, 'output'), ProblemError: jsonSchemaOf(ProblemErrorSchema, 'output') };
  const paths: JsonObject = {};
  const sorted = [...operations].sort((a, b) => {
    const left = restUrl(a);
    const right = restUrl(b);
    return left === right ? a.rest.method.localeCompare(b.rest.method) : left.localeCompare(right);
  });
  const areas = new Set<Area>();
  for (const operation of sorted) {
    areas.add(operation.area);
    // `servers` is `/api/v1`; the two root health routes live outside it, so their path item overrides the server.
    const key = operation.rest.path;
    const item = (paths[key] ?? (operation.rest.base === 'root' ? { servers: [{ url: '/' }] } : {})) as JsonObject;
    item[operation.rest.method.toLowerCase()] = operationObject(operation, schemas);
    paths[key] = item;
  }

  // The catalogue's codes document the `code` of a problem; kept as an extension so a client can enumerate them.
  const document: JsonObject = {
    openapi: '3.1.0',
    info: { title: options.productName, version: `1.${options.minor}`, description: INFO_DESCRIPTION },
    servers: [{ url: '/api/v1' }],
    tags: [...areas].sort().map((area) => ({ name: area, description: AREA_DESCRIPTIONS[area] })),
    paths,
    components: {
      schemas,
      parameters: standardParameters(),
      headers: standardHeaders(),
      responses: problemResponses(),
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'pp_<32 or more URL-safe characters>' },
        cookieAuth: { type: 'apiKey', in: 'cookie', name: '__Host-pp_session' },
      },
    },
    'x-pp-problem-codes': Object.keys(PROBLEM_CATALOGUE).sort(),
  };
  return sortKeys(document) as JsonObject;
}

/** The committed file's exact bytes: two-space JSON and a final newline. */
export function serialiseOpenApi(document: JsonObject): string {
  return `${JSON.stringify(document, null, 2)}\n`;
}

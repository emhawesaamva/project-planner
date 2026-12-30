// MCP-061: the only module of the application that imports an MCP SDK package.
// P12a (spike) state: the transport glue only. A server factory is run once per request (stateless, MCP-021, SEC-219:
// never a shared transport), the existing access hook has already required the bearer token for every `/mcp` path
// (SEC-060, REL-111/-112), and `GET`/`DELETE` are refused with 405 `Allow: POST` (MCP-022). Nothing here registers a
// tool, resource or prompt and `buildApp` does not mount it: P12b builds the registry adapter on this seam and wires it.
import { Readable } from 'node:stream';
import type { FastifyBaseLogger, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { McpServer, ProtocolError, ProtocolErrorCode, ResourceNotFoundError, ResourceTemplate, WebStandardStreamableHTTPServerTransport, createMcpHandler, isLegacyRequest } from '@modelcontextprotocol/server';
import type { AuthInfo, McpServerFactory, StandardSchemaWithJSON } from '@modelcontextprotocol/server';
import { APP_NAME } from '@pp/schema';
import { toDomainError } from '../http/problem-handlers.ts';
import { describeError, logToolSecurityEvent } from '../http/security-log.ts';
import { judgeSent, runOperation } from '../http/routes.ts';
import type { RouteDeps } from '../http/routes.ts';
import { DomainError, toProblem } from '../problem/problem.ts';
import type { OperationDef } from '../registry/types.ts';
import type { Principal } from '../services/context.ts';
import { guide } from '../services/guide/guide.ts';
import { createResolver, resolveArguments, resolveOperations } from '../services/reference/refs.ts';
import { previewRequestOf } from './dry-run.ts';
import { registeredToolNames } from '../registry/guide.ts';
import { availablePrompts, renderPrompt } from './prompts.ts';
import { schemaDocument } from './schema-resource.ts';
import { MAX_TEXT_CHARS, instructionsFor, buildToolSpecs, capStructured, envelopeOf, errorText, splitArguments, summaryText } from './tools.ts';
import type { ToolSpec } from './tools.ts';
import { principalOf } from '../http/access.ts';
import { rateClassOf, rateGateOf } from '../http/rate-classes.ts';
import type { RateGate } from '../http/rate-classes.ts';

export interface McpMountOptions {
  /** Builds a fresh server for one request (the SDK calls it once per request, for both protocol eras). */
  factory: McpServerFactory;
  /** `PP_PUBLIC_BASE_URL`: where the clients reach the application. */
  publicBaseUrl: string;
  /** Reports out-of-band SDK errors; the response is never altered by it. */
  onerror?: (error: Error) => void;
  /** True for a message that reaches a tool of the factory: the tool counts it in its rate class (SEC-210). Every other message is a read. */
  countsItself?: (message: unknown) => boolean;
}

export interface McpMount {
  /** Aborts in-flight exchanges and closes the per-request servers; call from the application's `onClose`. */
  close(): Promise<void>;
}

/** MCP-052. */
const MAX_OPERATIONS = 50;

/** The SDK's own limit of messages in one JSON-RPC list. */
const MAX_LIST = 100;

/** MCP-024: the request body limit of `/mcp`. */
const MAX_BODY = 256 * 1024;

/** The hop-by-hop and framing headers Fastify sets itself. */
const SKIPPED_RESPONSE_HEADERS = new Set(['content-length', 'transfer-encoding', 'connection', 'keep-alive']);

function webRequest(request: FastifyRequest, url: string): Request {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    if (value === undefined) continue;
    for (const item of Array.isArray(value) ? value : [value]) headers.append(name, item);
  }
  // The body is handed over already parsed (`parsedBody`), so the Request itself carries none. Its address is the configured one (OWN-D167): built
  // from what the client or the proxy sent, a forwarded host that is no host name made every such request an internal error.
  return new Request(url, { method: request.method, headers });
}

/** What the SDK passes to a handler as `ctx.http.authInfo`: who the access hook let in. The token value is never copied. */
function authInfoOf(request: FastifyRequest): AuthInfo | undefined {
  const principal = principalOf(request);
  if (!principal) return undefined;
  // `rate`: the gate of this request's rate class (SEC-210); a tool call counts itself in it, see `callTool`
  return { token: '', clientId: principal.actor.name, scopes: [...principal.access.scopes], extra: { principal, rate: rateGateOf(request) } };
}

const methodOf = (message: unknown): unknown => (typeof message === 'object' && message !== null ? (message as { method?: unknown }).method : undefined);

/** The SDK's own answer to a list it does not take, given before any of the list runs; null for a list that is taken. */
function refusalOf(list: readonly unknown[]): Response | null {
  const why = list.length > MAX_LIST ? `Batch must not exceed ${MAX_LIST} messages` : list.length > 1 && list.some((message) => methodOf(message) === 'initialize') ? 'Only one initialization request is allowed' : null;
  return why === null ? null : Response.json({ jsonrpc: '2.0', error: { code: -32600, message: `Invalid Request: ${why}` }, id: null }, { status: 400 });
}

async function sendWebResponse(reply: FastifyReply, response: Response): Promise<FastifyReply> {
  if (reply.sent) return reply; // answered already, as it took too long
  void reply.status(response.status);
  for (const [name, value] of response.headers) {
    if (!SKIPPED_RESPONSE_HEADERS.has(name.toLowerCase())) void reply.header(name, value);
  }
  if (!response.body) return reply.send();
  const type = response.headers.get('content-type') ?? '';
  // A single JSON body is buffered; anything streamed (an SSE answer to a legacy client) is piped through.
  if (type.startsWith('application/json')) return reply.send(Buffer.from(await response.arrayBuffer()));
  return reply.send(Readable.fromWeb(response.body as import('node:stream/web').ReadableStream<Uint8Array>));
}

/** Mounts `POST /mcp` (and the 405 answer for the other methods) on an application that has not started yet. */
export function mountMcp(app: FastifyInstance, options: McpMountOptions): McpMount {
  // `responseMode: 'json'` is the SDK option that forces single JSON bodies for the 2026-07-28 era (MCP-023);
  // `legacy: 'stateless'` answers 2025-era `initialize` traffic without a session id (MCP-022).
  // `legacy: 'reject'` plus the hand-wired 2025 leg below: the SDK's own stateless fallback answers SSE, MCP-023 wants one JSON body.
  const handler = createMcpHandler(options.factory, { responseMode: 'json', legacy: 'reject', maxRequestBodySize: MAX_BODY, ...(options.onerror ? { onerror: options.onerror } : {}) });
  const answerOne = async (request: Request, parsedBody: unknown, authInfo: AuthInfo | undefined): Promise<Response> => {
    const server = await (options.factory as unknown as (ctx: unknown) => Promise<McpServer> | McpServer)({ http: { authInfo } }); // the factory may be async (the instructions name the installation)
    const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
    await server.connect(transport);
    try {
      return await transport.handleRequest(request, { parsedBody, ...(authInfo ? { authInfo } : {}) });
    } finally {
      await server.close();
    }
  };
  const url = `${new URL(options.publicBaseUrl).origin}/mcp`;
  app.post('/mcp', { bodyLimit: MAX_BODY }, async (request, reply) => {
    const { body } = request;
    const gate = rateGateOf(request);
    const web = webRequest(request, url);
    const authInfo = authInfoOf(request);
    const countsItself = (message: unknown): boolean => options.countsItself?.(message) ?? false;
    const list = Array.isArray(body) ? (body as unknown[]) : null;
    const refusal = list && refusalOf(list);
    // SEC-215, MCP section 2.3 (OWN-D167): every message is counted, a list being as many messages as it holds. All but a tool call are reads and are
    // counted here, before any of the list runs, so over the limit the answer is HTTP 429 and nothing was done. A tool call is counted in `callTool`
    // and answers a tool error, with the rate-limit headers on this response. A list that is not taken, or is empty, is one read.
    for (const message of list && !refusal && list.length > 0 ? list : [refusal ? undefined : body]) if (!countsItself(message)) gate?.count('read');
    if (refusal) return sendWebResponse(reply, refusal);

    // One message; or a list the SDK does not take (it holds something that is no message, or one of the 2026 revision), which it refuses as a whole.
    const legacy = await isLegacyRequest(web, body);
    if (!list || !legacy) {
      const response = legacy ? await answerOne(web, body, authInfo) : await handler.fetch(web, { parsedBody: body, ...(authInfo ? { authInfo } : {}) });
      if (gate?.asked === 0) gate.count('read'); // a tool call that the SDK refused before it reached the tool
      return sendWebResponse(reply, response);
    }
    // SEC-215 (OWN-D167): a list is answered message by message, not handed to the SDK as one, so it is never more than one piece of work at a time in
    // its one slot. The SDK starts all of a list at once and answers when it has one result for each id: a list that cancels its own request was never
    // answered and its handler waited for ever, and with one id given twice the calls went on after the answer.
    const answers: unknown[] = [];
    for (const message of list) {
      const response = await answerOne(web, message, authInfo);
      if (!response.ok) { // a header the SDK refuses: it refuses the first message, before any ran
        if (gate?.asked === 0) gate.count('read');
        return sendWebResponse(reply, response);
      }
      if (response.status !== 202) answers.push(await response.json());
    }
    if (answers.length === 0) return sendWebResponse(reply, new Response(null, { status: 202 }));
    return sendWebResponse(reply, Response.json(answers.length === 1 ? answers[0] : answers)); // one answer is sent as the SDK sends it, without a list
  });
  const refuse = async (): Promise<never> => {
    throw new DomainError('method_not_allowed', { detail: 'MCP is served by POST only.', headers: { allow: 'POST' } });
  };
  app.get('/mcp', refuse);
  app.delete('/mcp', refuse);
  app.addHook('onClose', async () => {
    await handler.close();
  });
  return { close: () => handler.close() };
}

// ---- the registry adapter (MCP-001): tools, resources and instructions generated per request ------------------------------

export interface PpMcpDeps extends RouteDeps {
  operations: readonly OperationDef[];
  /** The application log (OPS-401): a tool call that fails unexpectedly, is denied or is rate-limited leaves a line; `buildApp` passes it. */
  log?: FastifyBaseLogger;
}

const principalFrom = (authInfo: AuthInfo | undefined): Principal | null => ((authInfo?.extra as { principal?: Principal } | undefined)?.principal ?? null);

/** Section 3.5: a delete needs `allowDeletes: true` (canon C14.12); the refusal names the argument, or the operation, and writes nothing. */
function checkAllowDeletes(spec: ToolSpec, allowDeletes: boolean, body: Record<string, unknown>): void {
  if (allowDeletes) return;
  if (spec.tool === 'apply_changes') {
    const operations = Array.isArray(body.operations) ? (body.operations as Array<{ op?: unknown }>) : [];
    const at = operations.findIndex((operation) => operation?.op === 'delete');
    if (at >= 0) throw new DomainError('field_not_permitted', { detail: 'A delete needs allowDeletes true.', errors: [{ source: 'body', path: `/operations/${at}/op`, code: 'field_not_permitted', message: 'A delete needs allowDeletes true.', operationIndex: at }] });
  } else if (spec.extra.includes('allowDeletes')) {
    throw new DomainError('field_not_permitted', { detail: `${spec.tool} needs allowDeletes true.`, errors: [{ source: 'body', path: '/allowDeletes', code: 'field_not_permitted', message: 'allowDeletes must be true.' }] });
  }
}

async function callTool(spec: ToolSpec, deps: PpMcpDeps, args: Record<string, unknown>, authInfo: AuthInfo | undefined): Promise<{ content: Array<{ type: 'text'; text: string }>; structuredContent: Record<string, unknown>; isError?: true }> {
  const principal = principalFrom(authInfo);
  const requestId = `req_${spec.tool}_${Date.now().toString(36)}`;
  const fail = (error: unknown) => {
    const { domain, unexpected } = toDomainError(error);
    // The HTTP answer of a failed tool call is a 200 with a tool error, so the request log does not show it: the failure is
    // logged here, as a description of the error and never the error or the arguments (SEC-430, OPS-401).
    if (unexpected) {
      deps.log?.error({ reqId: requestId, tool: spec.tool, operation: spec.operation.name, error: describeError(error) }, 'unhandled error');
      deps.services.eventCounts.record('error'); // OPS-410
    } else if (deps.log) logToolSecurityEvent(deps.log, domain, { requestId, tool: spec.tool, operation: spec.operation.name }, deps.services.eventCounts);
    const problem = toProblem(domain, '/mcp', requestId);
    return { isError: true as const, content: [{ type: 'text' as const, text: errorText(problem) }], structuredContent: problem as unknown as Record<string, unknown> };
  };
  if (!principal) return fail(new Error('no principal'));
  try {
    const mutating = spec.operation.mutating;
    // SEC-210, MCP-053: the class of the operation the tool maps to; a dry run is heavy. Counted first, before anything is refused. Over the limit
    // this throws `rate_limited`, which leaves as a tool error with `retryAfterSeconds` like every other refusal here.
    const dryRun = args.dryRun === true && Object.hasOwn((spec.inputSchema.properties ?? {}) as object, 'dryRun');
    (authInfo?.extra as { rate?: RateGate } | undefined)?.rate?.count(dryRun ? 'heavy' : (rateClassOf(spec.operation) ?? 'read'));
    // SEC-213: with PP_MCP_READONLY the mutating tools are not listed and a forced call is a tool error
    if (mutating && deps.env.mcpReadonly) throw new DomainError('read_only_mode', { detail: 'MCP is in read-only mode.' });
    const { call, unknown } = splitArguments(spec, args);
    if (unknown.length > 0) {
      const { validationError } = await import('../problem/problem.ts');
      throw validationError(unknown.map((key) => ({ source: 'query' as const, path: key, code: 'unrecognized_keys', message: 'Unknown argument.' })));
    }
    // MCP-052: at most 50 operations per call, in every release; the refusal names the limit and the count.
    if (Array.isArray(call.body.operations) && call.body.operations.length > MAX_OPERATIONS) {
      throw new DomainError('limits_exceeded', { detail: `A call may carry at most ${MAX_OPERATIONS} operations.`, extra: { limit: MAX_OPERATIONS, used: call.body.operations.length } });
    }
    checkAllowDeletes(spec, call.allowDeletes, call.body);
    const resolver = createResolver(deps.services.db, principal.access);
    // The restore tools look among soft-deleted records (section 3.1, ruling Q5).
    if (spec.tool === 'restore_project' && typeof call.path.projectRef === 'string') call.path.projectRef = await resolver.deletedProject(call.path.projectRef);
    if (spec.tool === 'restore_person' && typeof call.path.personId === 'string') call.path.personId = await resolver.deletedPerson(call.path.personId);
    const resolved = await resolveArguments(resolver, { ...call.path, ...call.query, ...call.body });
    for (const key of Object.keys(call.path)) call.path[key] = resolved[key];
    for (const key of Object.keys(call.query)) call.query[key] = Array.isArray(resolved[key]) ? (resolved[key] as unknown[]).join(',') : String(resolved[key]);
    for (const key of Object.keys(call.body)) call.body[key] = resolved[key];
    if (call.body.operations !== undefined) call.body.operations = await resolveOperations(resolver, call.body.operations);
    const base = { principal, requestId, client: { ip: 'mcp', userAgent: null }, tool: spec.tool };
    let executed: Awaited<ReturnType<typeof runOperation>>;
    if (call.dryRun) {
      // MCP-005: the preview of the one operation the tool would send; nothing is written (changes.preview is a read)
      const preview = deps.operations.find((operation) => operation.name === 'changes.preview');
      if (!preview) throw new Error('changes.preview is not registered');
      // OWN-D176: judged as the real call judges it, which is before a stored note or reference stands beside it
      const sent = judgeSent(spec.operation, call.query, call.body);
      const request = await previewRequestOf(principal.access, spec.tool, { ...call, ...sent }, deps.services.db);
      executed = await runOperation(preview, deps, { ...base, path: {}, query: {}, body: request, judged: true, url: `/mcp/${spec.tool}` });
    } else {
      executed = await runOperation(spec.operation, deps, {
        ...base,
        path: call.path,
        query: call.query,
        body: Object.keys(call.body).length > 0 || spec.operation.input.body ? call.body : undefined,
        ...(call.ifMatch ? { ifMatch: call.ifMatch } : {}),
        ...(call.idempotencyKey ? { idempotencyKey: call.idempotencyKey } : {}),
        url: `/mcp/${spec.tool}`,
      });
    }
    let envelope = envelopeOf(executed.body, requestId, executed.replayed);
    if (mutating) envelope = { ...envelope, tool: { ...(envelope.tool as Record<string, unknown>), applied: !call.dryRun, ...(call.dryRun ? { dryRun: true } : {}) } };
    const cut = capStructured(envelope);
    if (cut) envelope = cut.envelope;
    return { content: [{ type: 'text', text: summaryText(spec.tool, envelope, cut ?? undefined) }], structuredContent: envelope };
  } catch (error) {
    return fail(error);
  }
}

/** A name out of a resource address. One that cannot be decoded names nothing. */
function nameIn(value: unknown): string {
  try {
    return decodeURIComponent(String(value));
  } catch {
    throw new DomainError('not_found', { detail: 'No such resource.' });
  }
}

/**
 * Reads a resource, a failure being treated as that of a tool call (OWN-D167): the SDK would send the text of whatever was thrown.
 * A record that does not exist is the protocol's own answer for that; another refusal carries its safe detail and leaves its security line; anything
 * unexpected is logged as a description of the error, counted for `system.status`, and answered without a word of it (SEC-304, SEC-430, OPS-401).
 */
async function readResource<T>(deps: PpMcpDeps, uri: URL, name: string, operation: string, run: (requestId: string) => Promise<T>): Promise<T> {
  const requestId = `req_resource_${Date.now().toString(36)}`;
  try {
    return await run(requestId);
  } catch (error) {
    const { domain, unexpected } = toDomainError(error);
    if (domain.code === 'not_found') throw new ResourceNotFoundError(uri.href);
    if (unexpected) {
      deps.log?.error({ reqId: requestId, resource: name, operation, error: describeError(error) }, 'unhandled error');
      deps.services.eventCounts.record('error'); // OPS-410
    } else if (deps.log) logToolSecurityEvent(deps.log, domain, { requestId, tool: `resource:${name}`, operation }, deps.services.eventCounts);
    const { code, status, detail } = toProblem(domain, '/mcp', requestId);
    throw new ProtocolError(status >= 500 ? ProtocolErrorCode.InternalError : ProtocolErrorCode.InvalidParams, detail ?? 'The resource could not be read.', { code, status, requestId });
  }
}

/** A JSON Schema as the SDK's schema type: validation is the operation's own (one path, MCP-002), so `validate` passes through. */
function schemaOf(json: Record<string, unknown>): StandardSchemaWithJSON<Record<string, unknown>, Record<string, unknown>> {
  return { '~standard': { version: 1, vendor: 'pp', validate: (value: unknown) => ({ value }), jsonSchema: { input: () => json, output: () => json } } } as unknown as StandardSchemaWithJSON<Record<string, unknown>, Record<string, unknown>>;
}

const markdownOf = (title: string, data: unknown): string => `# ${title}\n\n\`\`\`json\n${JSON.stringify(data, null, 2)}\n\`\`\`\n`.slice(0, 12_000);

/** The factory the SDK runs once per request (stateless, SEC-219): a fresh server with the tools and resources of this build. */
export function ppFactory(deps: PpMcpDeps): McpServerFactory {
  const specs = buildToolSpecs(deps.operations);
  return async (ctx) => {
    const instructions = instructionsFor(await deps.services.installationName()); // per request (stateless): a changed setting shows on the next connection
    const authInfo = (ctx as { http?: { authInfo?: AuthInfo } } | undefined)?.http?.authInfo;
    const server = new McpServer({ name: 'project-planner', version: '1.0.0' }, { instructions });
    for (const spec of specs) {
      server.registerTool(
        spec.tool,
        { description: spec.description, inputSchema: schemaOf(spec.inputSchema), outputSchema: schemaOf(spec.outputSchema), annotations: spec.annotations },
        async (args, toolCtx) => callTool(spec, deps, (args ?? {}) as Record<string, unknown>, (toolCtx as { http?: { authInfo?: AuthInfo } }).http?.authInfo ?? authInfo),
      );
    }
    if (deps.env.mcpReadonly) {
      // SEC-213: the mutating tools stay registered (a forced call is answered `read_only_mode` by `callTool`) and are left out of `tools/list`
      server.server.setRequestHandler('tools/list', () => ({
        tools: specs.filter((spec) => !spec.operation.mutating).map((spec) => ({ name: spec.tool, description: spec.description, inputSchema: spec.inputSchema as never, outputSchema: spec.outputSchema as never, annotations: spec.annotations })),
      }));
    }
    const read = async (requestId: string, operation: string, who: AuthInfo | undefined, path: Record<string, unknown>, query: Record<string, string>) => {
      const op = deps.operations.find((candidate) => candidate.name === operation);
      const principal = principalFrom(who);
      if (!op || !principal) throw new Error('not available');
      const executed = await runOperation(op, deps, { principal, requestId, client: { ip: 'mcp', userAgent: null }, path, query, body: undefined, url: `/mcp/resource` });
      return (executed.body as { data: unknown }).data;
    };
    const text = (uri: URL, body: string, mimeType = 'text/markdown') => ({ contents: [{ uri: uri.href, mimeType, text: body }] });
    server.registerResource('guide', 'pp://guide', { title: `${APP_NAME} agent guide`, description: 'The rules every agent follows (the text of get_guide).', mimeType: 'text/markdown' },
      async (uri) => readResource(deps, uri, 'guide', 'guide.get', async () => text(uri, (guide({ registeredTools: registeredToolNames() }) as { text: string }).text)));
    server.registerResource('plan', 'pp://plan', { title: 'Plan summary', description: 'The plan summary as Markdown.', mimeType: 'text/markdown' },
      async (uri, extra) => readResource(deps, uri, 'plan', 'plan.summary', async (requestId) => text(uri, markdownOf('Plan', await read(requestId, 'plan.summary', (extra as { http?: { authInfo?: AuthInfo } }).http?.authInfo ?? authInfo, {}, { compact: 'true' })))));
    server.registerResource('project', new ResourceTemplate('pp://projects/{key}', { list: undefined }), { title: 'Project fact sheet', description: 'One project by key.', mimeType: 'text/markdown' },
      async (uri, variables, extra) => readResource(deps, uri, 'project', 'projects.get', async (requestId) => {
        const who = (extra as { http?: { authInfo?: AuthInfo } } | undefined)?.http?.authInfo ?? authInfo;
        const principal = principalFrom(who);
        const id = principal ? await createResolver(deps.services.db, principal.access).project(nameIn(variables.key)) : '';
        return text(uri, markdownOf(`Project ${String(variables.key)}`, await read(requestId, 'projects.get', who, { projectRef: id }, { expand: 'milestones,tasks,assignments,dependencies,counts,calc' })));
      }));
    server.registerResource('person', new ResourceTemplate('pp://people/{name}', { list: undefined }), { title: 'Person', description: 'One person by name.', mimeType: 'text/markdown' },
      async (uri, variables, extra) => readResource(deps, uri, 'person', 'plan.person', async (requestId) => {
        const who = (extra as { http?: { authInfo?: AuthInfo } } | undefined)?.http?.authInfo ?? authInfo;
        const principal = principalFrom(who);
        const id = principal ? await createResolver(deps.services.db, principal.access).person(nameIn(variables.name)) : '';
        return text(uri, markdownOf(`Person ${String(variables.name)}`, await read(requestId, 'plan.person', who, { personId: id }, {})));
      }));
    server.registerResource('project-presentation', new ResourceTemplate('pp://projects/{key}/presentation', { list: undefined }), { title: 'Project fact sheet (presentation)', description: 'One project with the internal fields removed; use it for anything shown outside the team.', mimeType: 'text/markdown' },
      async (uri, variables, extra) => readResource(deps, uri, 'project-presentation', 'projects.get', async (requestId) => {
        const who = (extra as { http?: { authInfo?: AuthInfo } } | undefined)?.http?.authInfo ?? authInfo;
        const principal = principalFrom(who);
        const id = principal ? await createResolver(deps.services.db, principal.access).project(nameIn(variables.key)) : '';
        return text(uri, markdownOf(`Project ${String(variables.key)} (presentation)`, await read(requestId, 'projects.get', who, { projectRef: id }, { expand: 'milestones,tasks,assignments,dependencies,counts,calc', audience: 'presentation' })));
      }));
    server.registerResource('schema', 'pp://schema', { title: `${APP_NAME} schema`, description: 'Identifier prefixes, enumerations, entity schemas, reference forms, scopes and limits.', mimeType: 'application/json' },
      async (uri) => readResource(deps, uri, 'schema', 'system.schema', async () => text(uri, JSON.stringify(schemaDocument(deps.operations, specs, deps.services.access.rateLimits.token), null, 1), 'application/json')));
    const registered = registeredToolNames();
    for (const prompt of availablePrompts(registered)) {
      server.registerPrompt(prompt.name, { title: prompt.title, description: prompt.description, argsSchema: prompt.args },
        (args) => ({ messages: [{ role: 'user' as const, content: { type: 'text' as const, text: renderPrompt(prompt.name, (args ?? {}) as Record<string, string | undefined>, registered) ?? '' } }] }));
    }
    return server;
  };
}

/** Wires `POST /mcp` with the tools generated from the registry; the one call `buildApp` makes. */
export function mountPpMcp(app: FastifyInstance, deps: PpMcpDeps): McpMount {
  const tools = new Set(buildToolSpecs(deps.operations).map((spec) => spec.tool));
  const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
  // an unknown tool, or arguments that are no object, are refused by the SDK and never reach `callTool`
  const countsItself = (message: unknown): boolean => {
    const params = isRecord(message) && message.method === 'tools/call' && 'id' in message ? message.params : null;
    return isRecord(params) && typeof params.name === 'string' && tools.has(params.name) && (params.arguments === undefined || isRecord(params.arguments));
  };
  return mountMcp(app, { publicBaseUrl: deps.env.publicBaseUrl, countsItself, factory: ppFactory({ ...deps, log: deps.log ?? app.log }), onerror: (error) => app.log.warn({ err: error.name }, 'mcp sdk error') });
}

void MAX_TEXT_CHARS;

export type { McpServerFactory };

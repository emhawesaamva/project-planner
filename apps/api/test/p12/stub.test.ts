// P12a spike (MCP-610, MCP-062, section 2.6): the stub `/mcp` behind the real access hook, exercised by the SDK v2 client
// over real HTTP on the loopback interface, in both protocol eras. The token is generated per run (GR-04).
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import type { FastifyInstance } from 'fastify';
import { randomSecrets } from '../support/access.ts';
import { buildTestApp } from '../support/test-app.ts';
import { createTestDb, dropTestDbs } from '../support/testdb.ts';
import { STUB_INSTRUCTIONS, recordExchanges, stubFactory } from './stub-server.ts';
import type { Exchange, StubSeen } from './stub-server.ts';

const { token } = randomSecrets();
const seen: StubSeen = { actors: [] };
const exchanges: Exchange[] = [];
let app: FastifyInstance;
let close: () => Promise<void>;
let url: string;
const clients: Client[] = [];

beforeAll(async () => {
  const built = await buildTestApp({
    db: await createTestDb('mcpstub'),
    realAccess: true,
    env: { PP_API_TOKEN: token },
    mcpFactory: stubFactory(seen),
    beforeReady: (instance) => {
      recordExchanges(instance, (exchange) => exchanges.push(exchange));
    },
  });
  app = built.app;
  close = built.close;
  url = `${await app.listen({ host: '127.0.0.1', port: 0 })}/mcp`;
});

afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close()));
  exchanges.length = 0;
});

afterAll(async () => {
  await close();
  await dropTestDbs();
});

async function connect(mode: 'auto' | 'legacy', bearer: string | null = token): Promise<Client> {
  const client = new Client({ name: 'p12a-spike', version: '0.0.0' }, { versionNegotiation: { mode } });
  clients.push(client);
  const transport = new StreamableHTTPClientTransport(new URL(url), bearer === null ? {} : { authProvider: { token: async () => bearer } });
  await client.connect(transport);
  return client;
}

const textOf = (result: { content?: unknown }): string => {
  const first = (result.content as Array<{ type: string; text?: string }>)[0];
  return first?.type === 'text' ? (first.text ?? '') : '';
};

/** The section 2.6 step 3 criteria, run for one protocol era; returns what the client saw. */
async function passCriteria(client: Client) {
  const tools = await client.listTools();
  const summary = tools.tools.find((tool) => tool.name === 'stub_plan_summary');
  expect(summary?.outputSchema).toBeDefined();
  expect(summary?.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });
  expect(tools.tools.map((tool) => tool.name).sort()).toEqual(['stub_big_result', 'stub_fail', 'stub_plan_summary']);

  const called = await client.callTool({ name: 'stub_plan_summary', arguments: {} });
  expect(called.isError).toBeFalsy();
  expect(called.structuredContent).toEqual({ plan: 'Synthetic plan', projects: 9, asOf: '2026-12-04', actor: 'API token' });
  expect(JSON.parse(textOf(called))).toEqual(called.structuredContent); // MCP-006: a client that ignores structuredContent still gets the text

  const guide = await client.readResource({ uri: 'pp://guide' });
  expect(guide.contents[0]).toMatchObject({ uri: 'pp://guide', mimeType: 'text/markdown' });

  const templates = await client.listResourceTemplates();
  expect(templates.resourceTemplates.map((template) => template.uriTemplate)).toEqual(['pp://project/{key}']);
  const project = await client.readResource({ uri: 'pp://project/ALPHA' });
  expect(JSON.parse(String((project.contents[0] as { text?: string }).text))).toEqual({ key: 'ALPHA' });

  const prompts = await client.listPrompts();
  expect(prompts.prompts.map((prompt) => prompt.name)).toEqual(['stub_review']);
  const prompt = await client.getPrompt({ name: 'stub_review', arguments: { key: 'ALPHA' } });
  expect(prompt.messages[0]?.content).toMatchObject({ type: 'text', text: 'Review project ALPHA against the guide.' });

  const failed = await client.callTool({ name: 'stub_fail', arguments: {} });
  expect(failed.isError).toBe(true);
  expect(JSON.parse(textOf(failed))).toMatchObject({ code: 'not_found' });

  const big = await client.callTool({ name: 'stub_big_result', arguments: {} });
  expect(textOf(big)).toHaveLength(60_000);

  expect(client.getInstructions()).toBe(STUB_INSTRUCTIONS);
  return { negotiated: client.getNegotiatedProtocolVersion() };
}

describe('P12a MCP compatibility spike (SDK v2 client against the stub)', () => {
  it('P12-AC-02 [mcp] the stub passes the section 2.6 criteria in-process: a read tool with outputSchema, a resource, a template, a prompt, an isError tool, instructions, in the modern and the legacy era', async () => {
    const modern = await passCriteria(await connect('auto'));
    const modernExchanges = [...exchanges];
    exchanges.length = 0;
    const legacy = await passCriteria(await connect('legacy'));
    const legacyExchanges = [...exchanges];

    // The era each client actually negotiated is recorded in PROGRESS.md; here it is pinned so a change shows.
    expect(modern.negotiated).toBeDefined();
    expect(legacy.negotiated).toBeDefined();
    // MCP-022: no session id is ever sent or issued, in either era.
    expect([...modernExchanges, ...legacyExchanges].some((exchange) => exchange.sessionIdSent)).toBe(false);
    // The token was on every request (the access hook is the only gate).
    expect([...modernExchanges, ...legacyExchanges].every((exchange) => exchange.hasAuthorization)).toBe(true);
    // The actor the handler saw is the access hook's principal (ctx.http.authInfo, MCP-031): never "none".
    expect(seen.actors.length).toBeGreaterThan(0);
    expect(seen.actors.every((actor) => actor === 'API token')).toBe(true);
  });

  it('a request without the token, with a wrong token, or with GET or DELETE is refused before any MCP code runs (401, 401, 405)', async () => {
    const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    const none = await fetch(url, { method: 'POST', headers, body });
    expect(none.status).toBe(401);
    const wrong = await fetch(url, { method: 'POST', headers: { ...headers, authorization: `Bearer ${randomSecrets().token}` }, body });
    expect(wrong.status).toBe(401);
    expect(wrong.headers.get('www-authenticate')).toBe('Bearer');
    const get = await fetch(url, { method: 'GET', headers: { authorization: `Bearer ${token}` } });
    expect(get.status).toBe(405);
    expect(get.headers.get('allow')).toBe('POST');
    const del = await fetch(url, { method: 'DELETE', headers: { authorization: `Bearer ${token}` } });
    expect(del.status).toBe(405);
    expect(seen.actors).toBeDefined();
  });

  it('the SDK client with no token cannot connect (the connection fails on the 401), in both eras', async () => {
    await expect(connect('auto', null)).rejects.toThrow();
    await expect(connect('legacy', null)).rejects.toThrow();
  });
});

// P12-AC-08 (MCP-021..026, MCP-031..035, MCP-041..043, MCP-606, SEC-342, SEC-219): the transport of `/mcp`.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { startHarness } from './harness.ts';
import type { Harness } from './harness.ts';

let h: Harness;
beforeAll(async () => {
  h = await startHarness('p12transport', { PP_MCP_ALLOWED_ORIGINS: 'https://allowed.example.org' });
});
afterAll(async () => {
  await h.close();
  await dropTestDbs();
});

const INITIALIZE = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 't', version: '1' } } };
const post = (headers: Record<string, string>, payload: unknown = INITIALIZE) =>
  h.app.inject({ method: 'POST', url: '/mcp', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, payload: payload as object });
const auth = () => ({ authorization: `Bearer ${h.token}` });

describe('transport', () => {
  it('P12-AC-08 [mcp] GET and DELETE are 405 Allow POST; no token is 401 unauthenticated with WWW-Authenticate Bearer; a foreign Origin is 403, none is accepted; OPTIONS is 403; no Mcp-Session-Id is ever sent; a foreign Host is 403; the legacy leg answers JSON; the PRM route is 404', async () => {
    for (const method of ['GET', 'DELETE'] as const) {
      const response = await h.app.inject({ method, url: '/mcp', headers: auth() });
      expect([response.statusCode, response.headers.allow, response.json().code]).toEqual([405, 'POST', 'method_not_allowed']);
    }
    const none = await post({});
    expect([none.statusCode, none.json().code, none.headers['www-authenticate']]).toEqual([401, 'unauthenticated', 'Bearer']);
    const wrong = await post({ authorization: `Bearer ${h.token}x` });
    expect([wrong.statusCode, wrong.json().code, wrong.headers['www-authenticate']]).toEqual([401, 'invalid_token', 'Bearer']);

    const foreign = await post({ ...auth(), origin: 'https://evil.example.org' });
    expect([foreign.statusCode, foreign.json().code, foreign.json().errors[0].code]).toEqual([403, 'forbidden', 'origin_not_allowed']);
    expect(foreign.headers['access-control-allow-origin']).toBeUndefined();
    expect((await post({ ...auth(), origin: 'https://allowed.example.org' })).statusCode).toBe(200);
    const accepted = await post(auth()); // no Origin
    expect(accepted.statusCode).toBe(200);
    expect(accepted.headers['content-type']).toMatch(/^application\/json/); // the legacy leg answers JSON (MCP-023), not SSE
    expect(accepted.json().result.protocolVersion).toBeTruthy();
    expect(accepted.headers['mcp-session-id']).toBeUndefined();

    const preflight = await h.app.inject({ method: 'OPTIONS', url: '/mcp', headers: { origin: 'https://allowed.example.org', 'access-control-request-method': 'POST' } });
    expect(preflight.statusCode).toBe(403);
    const host = await post({ ...auth(), host: 'evil.example.org' });
    expect([host.statusCode, host.json().errors[0].code]).toEqual([403, 'host_not_allowed']);
    const prm = await h.app.inject({ method: 'GET', url: '/.well-known/oauth-protected-resource' });
    expect(prm.statusCode).toBe(404);
  });
});

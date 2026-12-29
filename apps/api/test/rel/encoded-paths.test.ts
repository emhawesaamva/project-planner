// SEC-060 (found on the live site, 2026-12-22): the router decodes percent-encoding before it matches a route, so `/%61pi/...` IS `/api/...`.
// The access hook used to judge the raw request line and let such a path through to the routes that have no registry operation of their own
// (the OpenAPI document, the docs page, /mcp). Every access decision now reads the decoded path and the matched route.
import { afterAll, describe, expect, it } from 'vitest';
import { PRODUCTION_OPERATIONS } from '../../src/registry/index.ts';
import { AS_OWNER, buildTestApp } from '../support/test-app.ts';
import { dropTestDbs } from '../support/testdb.ts';

afterAll(dropTestDbs);

const ENCODED_GETS = [
  '/%61pi/v1/openapi.json', '/%41pi/v1/openapi.json'.replace('%41', '%61'), '/a%70i/v1/openapi.json', '/api%2Fv1/openapi.json', '/%61%70%69/v1/openapi.json',
  '/%61pi/docs/', '/%61pi/docs/json', '/%61pi/docs/yaml', '/%61pi/v1/version', '/%61pi/v1/projects', '/%61pi/v1/guide', '/%6dcp', '/%6Dcp/',
];

describe('SEC-060 an encoded path is judged as the path it decodes to', () => {
  it('SEC-060 [api] without credentials every encoded form of an /api or /mcp path is refused with 401, is never cached and is counted by the rate limit; with credentials it is the same resource as the plain path', async () => {
    const { app, close } = await buildTestApp({ operations: PRODUCTION_OPERATIONS, resolvePrincipal: undefined });
    try {
      for (const url of ENCODED_GETS) {
        const response = await app.inject({ method: 'GET', url, headers: { accept: 'application/json' } });
        expect(response.statusCode, url).toBe(401);
        expect(response.headers['content-type'], url).toContain('application/problem+json');
        expect(response.headers['cache-control'], url).toBe('no-store');
        expect(response.headers['x-ratelimit-limit'], url).toBeDefined();
        expect(response.body, url).not.toContain('"openapi"');
      }
      // a browser asking for a page is not answered with the application's page on such a path either
      const page = await app.inject({ method: 'GET', url: '/%61pi/v1/openapi.json', headers: { accept: 'text/html' } });
      expect(page.statusCode).toBe(401);
      // /mcp: a JSON-RPC call on the encoded path gets no tool list
      const mcp = await app.inject({ method: 'POST', url: '/%6dcp', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, payload: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} } });
      expect(mcp.statusCode).toBe(401);
      expect(mcp.headers['www-authenticate']).toBe('Bearer');
      expect(mcp.body).not.toContain('plan_summary');
      // a path that cannot be decoded is not served
      const broken = await app.inject({ method: 'GET', url: '/%61pi/v1/%zz' });
      expect([400, 401, 404]).toContain(broken.statusCode);
      expect(broken.body).not.toContain('"openapi"');

      // the plain path is unchanged, and the encoded one is the same document for a signed-in caller
      expect((await app.inject({ method: 'GET', url: '/api/v1/openapi.json' })).statusCode).toBe(401);
      const plain = await app.inject({ method: 'GET', url: '/api/v1/openapi.json', headers: AS_OWNER });
      const encoded = await app.inject({ method: 'GET', url: '/%61pi/v1/openapi.json', headers: AS_OWNER });
      expect([plain.statusCode, encoded.statusCode]).toEqual([200, 200]);
      expect(encoded.body).toBe(plain.body);
    } finally { await close(); }
  });
});

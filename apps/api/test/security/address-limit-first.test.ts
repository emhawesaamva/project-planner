// REL-116, API-081 (OWN-D167): the client address is counted before anything can refuse the request.
import type { InjectOptions } from 'fastify';
import { afterAll, describe, expect, it } from 'vitest';
import { TestClock, randomSecrets } from '../support/access.ts';
import { buildTestApp } from '../support/test-app.ts';
import { createTestDb, dropTestDbs } from '../support/testdb.ts';

afterAll(dropTestDbs);

describe('the limit per client address', () => {
  it('OWN-D167-AC-18 [api] REL-116: a preflight, a wrong Host, a wrong Origin, a credential in the query, an over-long request line and a request to a switched-off /mcp are counted, and over the limit the answer is 429 with the headers of every answer; a health check on loopback is never counted', async () => {
    const { password, token } = randomSecrets();
    const refusals: Array<[string, number, InjectOptions, Record<string, string>?]> = [
      ['a preflight', 403, { method: 'OPTIONS', url: '/api/v1/projects', headers: { origin: 'https://other.example.org' } }],
      ['a wrong Host', 403, { method: 'GET', url: '/api/v1/projects', headers: { host: 'other.example.org' } }],
      ['a wrong Host on a health route', 403, { method: 'GET', url: '/readyz', headers: { host: 'other.example.org' } }],
      ['a wrong Origin on /mcp', 403, { method: 'POST', url: '/mcp', headers: { origin: 'https://other.example.org' } }],
      ['a credential in the query', 401, { method: 'GET', url: '/api/v1/projects?token=x' }],
      ['an over-long request line', 414, { method: 'GET', url: `/api/v1/projects?q=${'x'.repeat(8200)}` }],
      ['a switched-off /mcp', 503, { method: 'POST', url: '/mcp' }, { PP_MCP_ENABLED: 'false' }],
    ];
    const db = await createTestDb('addressfirst');
    for (const [name, status, request, env] of refusals) {
      const { app, close } = await buildTestApp({ db, realAccess: true, clock: new TestClock(), env: { PP_APP_PASSWORD: password, PP_API_TOKEN: token, PP_RATE_GLOBAL_PER_MIN: '60', PP_TRUSTED_PROXY: '127.0.0.1', ...env } });
      try {
        const send = (remoteAddress: string) => app.inject({ ...request, remoteAddress });
        for (let index = 1; index <= 60; index += 1) {
          const refused = await send('198.51.100.7');
          expect([refused.statusCode, refused.headers['x-ratelimit-remaining']], `${name}, request ${index}`).toEqual([status, String(60 - index)]);
        }
        const over = await send('198.51.100.7');
        expect([over.statusCode, over.json().code, over.headers['x-content-type-options'], typeof over.headers['x-request-id'], over.headers['cache-control']], name).toEqual([429, 'rate_limited', 'nosniff', 'string', 'no-store']);
        expect((await send('198.51.100.8')).statusCode, `${name}, another address`).toBe(status);
        for (let index = 0; index < 70; index += 1) {
          const probe = await app.inject({ method: 'GET', url: '/healthz', headers: { host: 'other.example.org' }, remoteAddress: '127.0.0.1' });
          expect([probe.statusCode, probe.headers['x-ratelimit-limit']], name).toEqual([200, undefined]);
        }
      } finally {
        await close();
      }
    }
  });
});

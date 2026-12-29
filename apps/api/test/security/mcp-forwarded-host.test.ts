// OWN-D167: what a proxy or a client says about the host does not reach the address of the request the MCP SDK is given.
import { afterAll, describe, expect, it } from 'vitest';
import { randomSecrets } from '../support/access.ts';
import { buildTestApp } from '../support/test-app.ts';
import { createTestDb, dropTestDbs } from '../support/testdb.ts';
import { runMigrations } from '../../src/db/migrations.ts';

afterAll(dropTestDbs);

describe('a forwarded host on /mcp', () => {
  it('OWN-D167-AC-19 [mcp] a value that is no host name, or a protocol that is none, changes nothing: the call is answered', async () => {
    const { token } = randomSecrets();
    const db = await createTestDb('forwardedhost');
    await runMigrations(db);
    const { app, close } = await buildTestApp({ db, realAccess: true, env: { PP_API_TOKEN: token, PP_TRUSTED_PROXY: '127.0.0.1' } });
    try {
      for (const forwarded of [{ 'x-forwarded-host': 'not a host' }, { 'x-forwarded-host': '%%%' }, { 'x-forwarded-host': '[::1' }, { 'x-forwarded-proto': 'a b' }, { 'x-forwarded-host': 'other.example.org' }, {}]) {
        const response = await app.inject({ method: 'POST', url: '/mcp?x=1', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...forwarded }, payload: { jsonrpc: '2.0', id: 1, method: 'ping' } });
        expect([response.statusCode, response.json()], JSON.stringify(forwarded)).toEqual([200, { jsonrpc: '2.0', id: 1, result: {} }]);
      }
    } finally {
      await close();
    }
  });
});

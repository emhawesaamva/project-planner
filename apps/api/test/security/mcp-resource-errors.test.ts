// SEC-304, SEC-430, OPS-401 (OWN-D167): a resource read that fails is treated as a tool call that fails.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../../src/db/migrations.ts';
import { loadFixture } from '../../../../fixtures/synthetic/loader.ts';
import { randomSecrets } from '../support/access.ts';
import { buildTestApp } from '../support/test-app.ts';
import type { TestApp } from '../support/test-app.ts';
import { TEST_MONGO_URI, createTestDb, dropTestDbs } from '../support/testdb.ts';

afterAll(dropTestDbs);

describe('a resource read that fails', () => {
  const { token } = randomSecrets();
  const lines: string[] = [];
  let built: TestApp;
  const read = async (uri: string): Promise<{ status: number; body: { result?: unknown; error?: { code: number; message: string; data?: Record<string, unknown> } }; text: string }> => {
    const response = await built.app.inject({ method: 'POST', url: '/mcp', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, payload: { jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri } } });
    return { status: response.statusCode, body: response.json(), text: response.body };
  };
  beforeAll(async () => {
    const db = await createTestDb('mcpresources');
    await runMigrations(db);
    await loadFixture(db, { target: 'plan', uri: TEST_MONGO_URI, dbName: db.databaseName, nodeEnv: 'test' });
    built = await buildTestApp({ db, realAccess: true, logStream: { write: (chunk: string) => { lines.push(chunk); return true; } } as unknown as NodeJS.WritableStream, env: { PP_API_TOKEN: token, PP_LOG_LEVEL: 'warn' } });
  }, 60_000);
  afterAll(async () => { await built.close(); });

  it('OWN-D167-AC-12 [mcp] an unexpected error is logged as a description and answered without its text; a record that does not exist, or a name that cannot be decoded, is the protocol\'s "not found" and no internal error; a good read is answered', async () => {
    expect((await read('pp://plan')).body.result).toBeDefined();
    for (const uri of ['pp://projects/no-such-project', 'pp://projects/no-such-project/presentation', 'pp://people/Nobody%20Here', 'pp://projects/%E0%A4%A']) {
      const missing = await read(uri);
      expect([missing.status, missing.body.error?.code, missing.body.error?.data], uri).toEqual([200, -32602, { uri }]);
    }
    expect(lines).toEqual([]);
    const db = built.services.db;
    const collection = db.collection.bind(db);
    const errors = (): number => built.services.eventCounts.last24h().errors;
    const before = errors();
    db.collection = ((name: string) => { if (name === 'settings') return collection(name); throw new Error('driver text with stored-value-123 in it'); }) as typeof db.collection;
    try {
      for (const uri of ['pp://plan', 'pp://projects/any', 'pp://people/any', 'pp://projects/any/presentation']) {
        lines.length = 0;
        const failed = await read(uri);
        expect([failed.status, failed.body.error?.code, failed.body.error?.message], uri).toEqual([200, -32603, 'An internal error occurred.']);
        expect(failed.text).not.toMatch(/driver text|stored-value/);
        const logged = lines.map((line) => JSON.parse(line) as { level: number; msg: string; reqId: string; error?: { type: string; stack: string[] } });
        expect(logged.map((line) => [line.level, line.msg, line.reqId, line.error?.type]), uri).toEqual([[50, 'unhandled error', failed.body.error?.data?.requestId, 'Error']]);
        expect(logged[0]?.error?.stack.length).toBeGreaterThan(0);
      }
    } finally {
      db.collection = collection as typeof db.collection;
    }
    expect(errors() - before).toBe(4);
  });
});

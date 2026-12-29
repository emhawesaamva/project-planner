// Test harness for the P12b tests: the real application (real access hook, real token) on a loopback port over the
// synthetic fixture `plan`, and an SDK v2 client (MCP-602). The token is generated per run (GR-04).
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import type { FastifyInstance } from 'fastify';
import type { Db } from 'mongodb';
import { loadFixture } from '../../../../fixtures/synthetic/loader.ts';
import { randomSecrets } from '../support/access.ts';
import { buildTestApp } from '../support/test-app.ts';
import { TEST_MONGO_URI, createTestDb } from '../support/testdb.ts';
import { runMigrations } from '../../src/db/migrations.ts';

export interface Harness {
  app: FastifyInstance;
  db: Db;
  token: string;
  url: string;
  close(): Promise<void>;
  connect(mode?: 'auto' | 'legacy', bearer?: string | null): Promise<Client>;
}

export async function startHarness(label: string, env: Record<string, string> = {}, options: { logStream?: NodeJS.WritableStream } = {}): Promise<Harness> {
  const { token } = randomSecrets();
  const db = await createTestDb(label);
  await runMigrations(db);
  await loadFixture(db, { target: 'plan', uri: TEST_MONGO_URI, dbName: db.databaseName, nodeEnv: 'test' });
  const built = await buildTestApp({ db, realAccess: true, env: { PP_API_TOKEN: token, ...env }, ...(options.logStream ? { logStream: options.logStream } : {}) });
  const url = `${await built.app.listen({ host: '127.0.0.1', port: 0 })}/mcp`;
  const clients: Client[] = [];
  return {
    app: built.app,
    db,
    token,
    url,
    close: async () => {
      await Promise.all(clients.splice(0).map((client) => client.close()));
      await built.close();
    },
    connect: async (mode = 'auto', bearer = token) => {
      const client = new Client({ name: 'p12b-test', version: '0.0.0' }, { versionNegotiation: { mode } });
      clients.push(client);
      await client.connect(new StreamableHTTPClientTransport(new URL(url), bearer === null ? {} : { authProvider: { token: async () => bearer } }));
      return client;
    },
  };
}

export const textOf = (result: { content?: unknown }): string => {
  const first = (result.content as Array<{ type: string; text?: string }>)[0];
  return first?.type === 'text' ? (first.text ?? '') : '';
};

// P12a spike runner (test-only, manual): serves the stub on 127.0.0.1 behind the real access hook so the MCP Inspector CLI
// and Claude Code can be pointed at it. The token comes from PP_API_TOKEN in the environment (never printed, never in a
// file of the repository); the database handle is never queried. Exchanges are appended to STUB_LOG (JSON lines) when set.
//   PP_API_TOKEN=<throw-away token> STUB_PORT=3199 STUB_LOG=/path/log.jsonl node --import tsx apps/api/test/p12/stub-main.ts
import { appendFileSync } from 'node:fs';
import { MongoClient } from 'mongodb';
import { buildApp } from '../../src/app.ts';
import { loadEnv } from '../../src/config/env.ts';
import { recordExchanges, stubFactory } from './stub-server.ts';

const port = Number(process.env.STUB_PORT ?? 3199);
const logPath = process.env.STUB_LOG;
const env = loadEnv({
  NODE_ENV: 'test',
  PP_PUBLIC_BASE_URL: `http://127.0.0.1:${port}`,
  PP_MONGODB_URI: 'mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true',
  PP_SESSION_SECRET: process.env.PP_SESSION_SECRET ?? 's'.repeat(48),
  PP_LOG_LEVEL: 'silent',
  ...(process.env.PP_API_TOKEN ? { PP_API_TOKEN: process.env.PP_API_TOKEN } : {}),
});
if (!env.apiToken) throw new Error('PP_API_TOKEN must be set in the environment');
const db = new MongoClient(env.mongodbUri, { serverSelectionTimeoutMS: 1_000 }).db('pp_p12a_stub_unused');
const app = await buildApp({ env, db, mcpFactory: stubFactory() });
if (logPath) recordExchanges(app, (exchange) => appendFileSync(logPath, `${JSON.stringify(exchange)}\n`));
await app.listen({ host: '127.0.0.1', port });
process.stdout.write(`stub MCP server on http://127.0.0.1:${port}/mcp (token from PP_API_TOKEN)\n`);

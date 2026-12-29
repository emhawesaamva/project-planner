// `pnpm audit:content` (SEC-422, SEC-640): scanText over the whole database; prints counts per collection and field, never
// a matched text. Credentials come from the environment only and are never printed.
import { MongoClient } from 'mongodb';
import { systemPrincipal } from '../apps/api/src/services/system-context.ts';
import { auditContent, reportLines } from '../apps/api/src/services/audit-content.ts';

const uri = process.env.PP_MONGODB_URI ?? 'mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true';
const dbName = process.env.PP_MONGODB_DB ?? 'pp_dev';
const username = process.env.PP_MONGODB_USERNAME;
const password = process.env.PP_MONGODB_PASSWORD;

const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5_000, ...(username && password ? { auth: { username, password } } : {}) });
try {
  await client.connect();
  for (const line of reportLines(await auditContent(systemPrincipal('cli').access, client.db(dbName)))) process.stdout.write(`${line}\n`);
} catch (error) {
  process.stderr.write(`audit:content FAILED: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
} finally {
  await client.close();
}

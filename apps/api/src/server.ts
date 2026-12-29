// Process entry: validate the environment (fail closed, naming the variable), then listen.
import { MongoClient } from 'mongodb';
import { buildApp } from './app.ts';
import { EnvValidationError, loadEnv } from './config/env.ts';
import type { Env } from './config/env.ts';

function readEnv(): Env {
  try {
    return loadEnv(process.env);
  } catch (error) {
    if (error instanceof EnvValidationError) {
      process.stderr.write(`startup failed: ${error.message}\n`);
      process.exit(1);
    }
    throw error;
  }
}

const env = readEnv();
// The client connects lazily on the first operation, so the process (and /healthz) starts with the database down.
const client = new MongoClient(env.mongodbUri, {
  ...(env.mongodbUsername && env.mongodbPassword ? { auth: { username: env.mongodbUsername, password: env.mongodbPassword } } : {}),
  serverSelectionTimeoutMS: 5_000,
});
const app = await buildApp({ env, db: client.db(env.mongodbDb) });
for (const warning of env.warnings) app.log.warn(`${warning.name}: ${warning.message}`);

async function shutdown(): Promise<void> {
  await app.close();
  await client.close();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown());
process.on('SIGINT', () => void shutdown());

await app.listen({ host: env.host, port: env.port });

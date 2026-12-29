// The database connection of the operator commands (`pp verify`, `pp export-json`, `pp backup:*`). It comes from the environment only
// (`PP_MONGODB_URI`, `PP_MONGODB_DB`, and `PP_MONGODB_USERNAME`/`PP_MONGODB_PASSWORD` when the deployment has them); nothing of it is printed.
import { MongoClient } from 'mongodb';
import type { Db } from 'mongodb';

/**
 * Connects from the environment. `uriOverride` (`pp verify --uri`) replaces `PP_MONGODB_URI`; with it the environment's
 * database credentials are NOT applied (they belong to this deployment's server), so the URI carries its own or none.
 */
export async function openFromEnv(env: NodeJS.ProcessEnv, uriOverride?: string): Promise<{ db: Db; close: () => Promise<void> }> {
  const uri = uriOverride ?? env.PP_MONGODB_URI ?? 'mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true';
  const username = uriOverride === undefined ? env.PP_MONGODB_USERNAME : undefined;
  const password = uriOverride === undefined ? env.PP_MONGODB_PASSWORD : undefined;
  const client = await new MongoClient(uri, { serverSelectionTimeoutMS: 5_000, ...(username && password ? { auth: { username, password } } : {}) }).connect();
  return { db: client.db(env.PP_MONGODB_DB ?? 'pp_dev'), close: () => client.close() };
}

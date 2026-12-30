// The options of the one database client (owner 2026-12-30): every step of a database call has an end. `timeoutMS` is not
// used, as the installed driver ignores it. A single write that was given up while it waited for another one can still be done
// by the server afterwards; the writes of the plan are in transactions, which are not committed then.
import type { MongoClientOptions } from 'mongodb';
import type { Env } from '../config/env.ts';
import { SERVER_SELECTION_MS, SOCKET_MARGIN_MS } from '../config/limits.ts';

export function clientOptions(env: Pick<Env, 'mongodbUsername' | 'mongodbPassword' | 'timeLimits'>): MongoClientOptions {
  const { databaseMs } = env.timeLimits;
  return {
    ...(env.mongodbUsername && env.mongodbPassword ? { auth: { username: env.mongodbUsername, password: env.mongodbPassword } } : {}),
    serverSelectionTimeoutMS: SERVER_SELECTION_MS,
    connectTimeoutMS: databaseMs,
    waitQueueTimeoutMS: databaseMs,
    // the server ends a cursor by itself at `databaseMs`; the socket gives up just after it
    socketTimeoutMS: databaseMs + SOCKET_MARGIN_MS,
  };
}

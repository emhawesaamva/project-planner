// QA-110: one API process per worker database, on a free loopback port, NODE_ENV=test, fixed server clock.
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { MongoClient } from 'mongodb';
import { assertDestructiveAllowed } from '../../apps/api/src/db/guard.ts';

export const MONGO_URI = process.env.PP_TEST_MONGODB_URI ?? 'mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true';
export const TEST_NOW = '2026-12-04T09:00:00Z';

export interface StartOptions {
  /** The API token of simple access mode (REL-113), random per run and held in memory, so a `request` test can call the API. */
  apiToken?: string;
  /** The web password of simple access mode (REL-111), random per run and held in memory; never written anywhere (GR-04). */
  appPassword?: string;
  /** The server's fixed clock, when a spec needs another day than `TEST_NOW` (OWN-D80: the same plan read on two days). */
  now?: string;
  /** The limits of production (OWN-D158): the rate classes on and the per-address limit at its default, as `rate-limits.spec.ts` needs. Off for every other spec. */
  productionLimits?: boolean;
}

export interface RunningApi {
  baseUrl: string;
  dbName: string;
  stop(): Promise<void>;
}

async function freePort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

async function waitForHealth(baseUrl: string, child: ChildProcess): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`the API process exited with code ${child.exitCode}`);
    try {
      const response = await fetch(`${baseUrl}/healthz`);
      if (response.ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('the API process did not answer /healthz within 30 s');
}

/** The run id is set once by playwright.config.ts; a missing id would hide leaked databases from the teardown check. */
export function runId(): string {
  const id = process.env.PP_TEST_RUN_ID;
  if (!id) throw new Error('PP_TEST_RUN_ID is not set (playwright.config.ts sets it)');
  return id;
}

export function testDbName(workerLabel: string): string {
  return `pp_test_${runId()}_${workerLabel}`;
}

/** Creates the database (OPS-104 guard first), starts the API against it and waits for `/healthz`. */
export async function startApi(dbName: string, options: StartOptions = {}): Promise<RunningApi> {
  assertDestructiveAllowed({ command: 'test global setup', nodeEnv: 'test', uri: MONGO_URI, dbName });
  const client = await new MongoClient(MONGO_URI, { serverSelectionTimeoutMS: 5_000 }).connect();
  try {
    await client.db(dbName).createCollection('testMarkers'); // materialises the database so teardown is observable
  } finally {
    await client.close();
  }
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['--import', 'tsx', 'apps/api/src/server.ts'], {
    cwd: new URL('../..', import.meta.url).pathname,
    env: {
      PATH: process.env.PATH ?? '',
      NODE_ENV: 'test',
      PP_HOST: '127.0.0.1',
      PP_PORT: String(port),
      PP_PUBLIC_BASE_URL: baseUrl,
      PP_MONGODB_URI: MONGO_URI,
      PP_MONGODB_DB: dbName,
      PP_SESSION_SECRET: randomBytes(48).toString('base64'), // random per process, never written anywhere
      PP_TEST_NOW: options.now ?? TEST_NOW,
      PP_LOG_LEVEL: 'silent',
      ...(options.productionLimits ? {} : {
        // REL-116 default is 300 requests per minute per address; one worker's browser plus its helpers can pass that in a fast run (QA-STAB-D5). The documented maximum keeps the check on, out of reach of the suite.
        PP_RATE_GLOBAL_PER_MIN: '6000',
        // SEC-344 (OWN-D158): the per-class limits are off here, as only a test process may have them. The clock of this process
        // stands still (PP_TEST_NOW), so a window would never refill; apps/api/test/security/rate-classes.test.ts proves them, and
        // e2e/p14-security/rate-limits.spec.ts uses the application with the limits of production.
        PP_RATE_LIMIT_ENABLED: 'false',
      }),
      ...(options.apiToken ? { PP_API_TOKEN: options.apiToken } : {}),
      ...(options.appPassword ? { PP_APP_PASSWORD: options.appPassword } : {}),
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  try {
    await waitForHealth(baseUrl, child);
  } catch (error) {
    child.kill('SIGKILL');
    await dropDatabase(dbName);
    throw error;
  }
  return {
    baseUrl,
    dbName,
    async stop() {
      child.kill('SIGTERM');
      await new Promise((resolve) => child.once('exit', resolve));
      await dropDatabase(dbName);
    },
  };
}

export async function dropDatabase(dbName: string): Promise<void> {
  assertDestructiveAllowed({ command: 'test teardown', nodeEnv: 'test', uri: MONGO_URI, dbName });
  const client = await new MongoClient(MONGO_URI, { serverSelectionTimeoutMS: 5_000 }).connect();
  try {
    await client.db(dbName).dropDatabase();
  } finally {
    await client.close();
  }
}

export async function listTestDatabases(prefix: string): Promise<string[]> {
  const client = await new MongoClient(MONGO_URI, { serverSelectionTimeoutMS: 5_000 }).connect();
  try {
    const { databases } = await client.db('admin').admin().listDatabases();
    return databases.map((d) => d.name).filter((name) => name.startsWith(prefix));
  } finally {
    await client.close();
  }
}

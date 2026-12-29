import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { describe, expect, it } from 'vitest';
import { MongoClient } from 'mongodb';
import { buildApp } from '../../src/app.ts';
import { loadEnv } from '../../src/config/env.ts';

const root = new URL('../../../../', import.meta.url).pathname;
const DEAD_URI = 'mongodb://127.0.0.1:1/?directConnection=true'; // nothing listens on port 1

describe('GET /healthz', () => {
  it('P00-AC-13 [api] returns 200 {"status":"ok"} with the database stopped (system.live)', async () => {
    const env = loadEnv({ NODE_ENV: 'test', PP_PUBLIC_BASE_URL: 'http://127.0.0.1:3100', PP_MONGODB_URI: DEAD_URI, PP_SESSION_SECRET: 'a'.repeat(48), PP_LOG_LEVEL: 'silent' });
    const client = new MongoClient(DEAD_URI, { serverSelectionTimeoutMS: 500 });
    const app = await buildApp({ env, db: client.db('pp_test_never_connected') });
    try {
      const response = await app.inject({ method: 'GET', url: '/healthz' });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ status: 'ok' });
    } finally {
      await app.close();
      await client.close();
    }

    // the real process, started with the database address dead, answers over the network too
    const port = await new Promise<number>((resolve) => {
      const s = createServer();
      s.listen(0, '127.0.0.1', () => {
        const address = s.address();
        s.close(() => resolve(typeof address === 'object' && address ? address.port : 0));
      });
    });
    const child = spawn(process.execPath, ['--import', 'tsx', 'apps/api/src/server.ts'], {
      cwd: root,
      env: { PATH: process.env.PATH ?? '', NODE_ENV: 'test', PP_HOST: '127.0.0.1', PP_PORT: String(port), PP_PUBLIC_BASE_URL: `http://127.0.0.1:${port}`, PP_MONGODB_URI: DEAD_URI, PP_SESSION_SECRET: 'b'.repeat(48), PP_LOG_LEVEL: 'silent' },
      stdio: 'ignore',
    });
    try {
      let body: unknown = null;
      for (let attempt = 0; attempt < 100 && body === null; attempt += 1) {
        try {
          const res = await fetch(`http://127.0.0.1:${port}/healthz`);
          if (res.status === 200) body = await res.json();
        } catch {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      }
      expect(body).toEqual({ status: 'ok' });
    } finally {
      child.kill('SIGTERM');
      await new Promise((resolve) => child.once('exit', resolve));
    }
  });
});

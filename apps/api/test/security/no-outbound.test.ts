// SEC-001, SEC-002, SEC-630 (f), GR-13 (OWN-D158): the API opens no outbound connection except to the database. The deployment
// has no network rule that would stop one (pm2, no container for the API), so it is shown here, in two halves: nothing in the
// source can open one (the lint rule `pp/no-http-client`, and the short list of modules the API may load), and the real
// process, started as it is on the server, opens none while every operation and every MCP tool is called.
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { afterAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../../src/db/migrations.ts';
import { PRODUCTION_OPERATIONS } from '../../src/registry/index.ts';
import { randomSecrets } from '../support/access.ts';
import { UNSAFE, requestOf } from '../support/operation-request.ts';
import { TEST_MONGO_URI, createTestDb, dropTestDbs } from '../support/testdb.ts';

const APP = fileURLToPath(new URL('../../../../', import.meta.url));
const RECORDER = fileURLToPath(new URL('../support/outbound-recorder.mjs', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'pp-outbound-'));
const children: ChildProcess[] = [];
afterAll(async () => {
  for (const child of children) if (child.exitCode === null) child.kill('SIGKILL');
  rmSync(dir, { recursive: true, force: true });
  await dropTestDbs();
});

interface Entry { kind: string; target: string }
const entriesOf = (file: string): Entry[] => readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Entry);
const exited = (child: ChildProcess): Promise<number | null> => new Promise((resolve) => { child.once('exit', resolve); });

describe('no outbound connection (source)', () => {
  it('OWN-D158-AC-16 [unit] SEC-630 (f): the lint rule covers the API, its commands, its migrations and the two packages it runs, and refuses every way to a client: built-in modules, libraries, re-exports, the global clients called, passed on or taken from globalThis, and a computed or indirect import; a type-only import passes', async () => {
    const eslint = new ESLint({ cwd: APP });
    const refused = async (code: string, file = 'apps/api/src/example.ts'): Promise<boolean> => (await eslint.lintText(code, { filePath: join(APP, file) }))[0]?.messages.some((message) => message.ruleId === 'pp/no-http-client') === true;
    for (const name of ['http', 'https', 'http2', 'net', 'tls', 'dns', 'dns/promises', 'dgram', 'child_process', 'worker_threads', 'module']) {
      expect(await refused(`import * as m from 'node:${name}'; void m;\n`), `node:${name}`).toBe(true);
      expect(await refused(`import * as m from '${name}'; void m;\n`), name).toBe(true);
    }
    for (const code of [
      "import { fetch as f } from 'undici'; void f;\n", "import ws from 'ws'; void ws;\n", "export { request } from 'node:https';\n", "export * from 'node:net';\n",
      "void (await import('node:tls'));\n", "const n = 'node:' + 'net'; void (await import(n));\n", "const m = require('node:http'); void m;\n",
      "void fetch('/x');\n", 'export const client = fetch;\n', 'export const go = (f = fetch) => f;\n', "void globalThis.fetch('/x');\n", "void globalThis['fetch']('/x');\n", 'const { fetch: f } = globalThis; void f;\n',
      "new WebSocket('ws://example.test');\n", "new EventSource('/x');\n", "void process.getBuiltinModule('node:net');\n", 'const { getBuiltinModule } = process; void getBuiltinModule;\n',
    ]) expect(await refused(code), code).toBe(true);
    for (const file of ['apps/api/cli/example.ts', 'apps/api/migrations/9999-example.ts', 'packages/schema/src/example.ts', 'packages/engine/src/example.ts']) expect(await refused("import * as m from 'node:net'; void m;\n", file), file).toBe(true);
    for (const code of ["import type { Socket } from 'node:net'; export type S = Socket;\n", "import { readFileSync } from 'node:fs'; void readFileSync;\n", 'export const go = (handler: { fetch(): void }) => handler.fetch();\n']) expect(await refused(code), code).toBe(false);
  }, 60_000);

  it('OWN-D158-AC-17 [unit] the modules the API loads and the packages it depends on are a short closed list, and one place makes a database client', () => {
    const files = readdirSync(join(APP, 'apps/api/src'), { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.ts'));
    const loaded = new Set<string>();
    const clients: string[] = [];
    for (const file of files) {
      const text = readFileSync(join(APP, 'apps/api/src', file), 'utf8');
      for (const match of text.matchAll(/^\s*(?:import|export)\s(?!type\s)[^;]*?from '([^'.][^']*)'/gm)) loaded.add(match[1] as string);
      if (/new MongoClient\(/.test(text)) clients.push(file);
    }
    // `@modelcontextprotocol/server` answers requests; the client package of the same project is a test dependency only
    expect([...loaded].filter((name) => !name.startsWith('@pp/')).sort()).toEqual(['@fastify/static', '@fastify/swagger', '@fastify/swagger-ui', '@modelcontextprotocol/server', 'fastify', 'mongodb', 'node:async_hooks', 'node:crypto', 'node:fs', 'node:fs/promises', 'node:os', 'node:path', 'node:stream', 'node:url', 'zod']);
    expect(clients).toEqual(['server.ts']);
    const manifest = JSON.parse(readFileSync(join(APP, 'apps/api/package.json'), 'utf8')) as { dependencies: Record<string, string> };
    expect(Object.keys(manifest.dependencies).sort()).toEqual(['@fastify/static', '@fastify/swagger', '@fastify/swagger-ui', '@modelcontextprotocol/server', '@pp/engine', '@pp/schema', 'fastify', 'mongodb', 'zod']);
  });
});

describe('no outbound connection (the running process)', () => {
  it('OWN-D158-AC-18 [unit] the recorder sees what it must see: a plain socket, http, https, fetch, a datagram, a name lookup, a child process (started either way) and a worker', async () => {
    const log = join(dir, 'control.log');
    const script = join(dir, 'control.mjs');
    writeFileSync(script, `
      import { execFileSync, spawnSync, spawn } from 'node:child_process'; import dgram from 'node:dgram'; import dns, { lookup } from 'node:dns'; import http from 'node:http'; import https from 'node:https'; import net from 'node:net'; import { Worker } from 'node:worker_threads';
      const quiet = (e) => { e.on('error', () => {}); return e; };
      quiet(net.connect(1, '127.0.0.1')); quiet(http.get('http://127.0.0.1:2/')); quiet(https.get('https://127.0.0.1:3/')); await fetch('http://127.0.0.1:65500/').catch(() => {});
      const u = quiet(dgram.createSocket('udp4')); u.send('x', 9, '127.0.0.1', () => u.close());
      lookup('localhost', () => {}); await dns.promises.lookup('localhost');
      quiet(spawn(process.execPath, ['-e', '0'])); spawnSync('pp-no-such-sync'); try { execFileSync('pp-no-such-file'); } catch { /* there is none */ }
      new Worker('0', { eval: true });
    `);
    const child = spawn(process.execPath, ['--import', RECORDER, script], { env: { PATH: process.env.PATH ?? '', OUTBOUND_LOG: log }, stdio: 'ignore' });
    children.push(child);
    await exited(child);
    const seen = entriesOf(log);
    const sockets = seen.filter((entry) => entry.kind === 'socket').map((entry) => entry.target);
    expect(sockets).toEqual(expect.arrayContaining(['127.0.0.1:1', '127.0.0.1:2', '127.0.0.1:3', '127.0.0.1:65500']));
    expect(new Set(seen.map((entry) => entry.kind))).toEqual(new Set(['recorder', 'socket', 'datagram', 'dns', 'process', 'worker']));
    expect(seen.filter((entry) => entry.kind === 'dns').length).toBeGreaterThanOrEqual(2);
    expect(seen.filter((entry) => entry.kind === 'process').map((entry) => entry.target)).toEqual(expect.arrayContaining(['pp-no-such-sync', 'pp-no-such-file']));
  }, 30_000);

  const { password, token } = randomSecrets();
  const log = join(dir, 'api.log');
  let port = 0;
  let child: ChildProcess;
  const call = (method: string, url: string, headers: Record<string, string>, payload?: object): Promise<{ status: number; headers: Record<string, unknown>; body: string }> =>
    new Promise((resolve, reject) => {
      const body = payload === undefined ? undefined : JSON.stringify(payload);
      const sent = request({ host: '127.0.0.1', port, method, path: url, headers: { ...headers, ...(body === undefined ? {} : { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)) }) } }, (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks).toString('utf8') }));
      });
      sent.on('error', (error) => reject(new Error(`${method} ${url.split('?')[0]}: ${error.message}`)));
      sent.end(body);
    });

  // What a failure says: which step, and whether the process still ran. The password and the token are never in it.
  let step = '';
  const saying = async (work: () => Promise<void>): Promise<void> => {
    try {
      await work();
    } catch (error) {
      if (error instanceof Error) {
        const state = child === undefined ? 'not started' : child.exitCode === null && child.signalCode === null ? 'running' : `ended (code ${child.exitCode}, signal ${child.signalCode})`;
        error.message = `[step: ${step}; the API process: ${state}] ${error.message}`.replaceAll(password, '(password)').replaceAll(token, '(token)');
      }
      throw error;
    }
  };

  const ORIGIN = 'http://127.0.0.1:3100'; // the public address the process is told, not where it listens
  const start = async (): Promise<void> => {
    step = 'the database';
    const db = await createTestDb('outbound');
    await runMigrations(db);
    step = 'the start';
    // Port 0: the system gives a free one and the recorder says which, so no other test's server can be taken for this process.
    // An empty temp folder: the TypeScript loader keeps what it compiled in the temp folder, so whether its compiler runs at all would
    // depend on what ran on this machine before. Here every file is compiled, in every run.
    // ESBUILD_WORKER_THREADS=0: the compiler (esbuild) then runs as the program it is and not behind a worker thread, whose own
    // connections the recorder could not see.
    child = spawn(process.execPath, ['--import', 'tsx', '--import', RECORDER, 'apps/api/src/server.ts'], {
      cwd: APP,
      env: { PATH: process.env.PATH ?? '', TMPDIR: mkdtempSync(join(dir, 'tmp-')), ESBUILD_WORKER_THREADS: '0', OUTBOUND_LOG: log, NODE_ENV: 'test', PP_HOST: '127.0.0.1', PP_PORT: '0', PP_PUBLIC_BASE_URL: ORIGIN, PP_MONGODB_URI: TEST_MONGO_URI, PP_MONGODB_DB: db.databaseName,
        PP_SESSION_SECRET: 'q'.repeat(48), PP_APP_PASSWORD: password, PP_API_TOKEN: token, PP_LOG_LEVEL: 'silent', PP_RATE_GLOBAL_PER_MIN: '6000', PP_RATE_LIMIT_ENABLED: 'false', PP_STATUS_DIR: dir },
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    children.push(child);
    await expect.poll(() => existsSync(`${log}.port`) || child.exitCode !== null, { timeout: 30_000 }).toBe(true);
    port = Number(readFileSync(`${log}.port`, 'utf8'));
    step = 'the wait for /readyz';
    await expect.poll(async () => (await call('GET', '/readyz', {}).catch(() => ({ status: 0 }))).status, { timeout: 30_000 }).toBe(200);
  };

  it('OWN-D158-AC-19 [api] SEC-001: from its start to its end, with every operation called by the session and by the token, every MCP tool called and the pages and documents read, the API process connects to the database and to nothing else, sends no datagram, looks up no other name and starts no program but the TypeScript loader\'s compiler', () => saying(async () => {
    await start();
    const origin = ORIGIN;
    step = 'the sign-in';
    const bearer = { authorization: `Bearer ${token}` };
    const login = await call('POST', '/api/v1/auth/login', { origin }, { password });
    expect(login.status, login.body).toBe(204);
    const cookie = String((login.headers['set-cookie'] as string[])[0]).split(';')[0] as string;
    const csrf = (JSON.parse((await call('GET', '/api/v1/auth/session', { cookie })).body) as { data: { csrf: string } }).data.csrf;

    step = 'the operations';
    const answered: number[] = [];
    for (const [label, headers] of [['session', { cookie, 'x-pp-csrf': csrf, origin }], ['token', bearer]] as const) {
      for (const operation of PRODUCTION_OPERATIONS) {
        if (operation.name === 'auth.login' || operation.name === 'auth.logout') continue; // called by themselves, above and below
        step = `the operation ${operation.name} as the ${label}`;
        const built = requestOf(operation);
        const answer = await call(built.method, built.url, { ...headers, ...built.headers }, built.payload ?? (UNSAFE.has(built.method) && label === 'session' ? {} : undefined));
        expect([401, 429], `${label} ${operation.name}`).not.toContain(answer.status);
        answered.push(answer.status);
      }
    }
    step = 'the count of answers';
    expect(answered.filter((status) => status >= 200 && status < 300).length).toBeGreaterThan(PRODUCTION_OPERATIONS.length / 3); // work was done, not only refused

    const rpc = async (method: string, params: object): Promise<Record<string, unknown>> => {
      const answer = await call('POST', '/mcp', { ...bearer, accept: 'application/json, text/event-stream' }, { jsonrpc: '2.0', id: 1, method, params });
      expect(answer.status, `${method}: ${answer.body}`).toBe(200);
      return (JSON.parse(answer.body) as { result: Record<string, unknown> }).result;
    };
    step = 'the MCP tools';
    const tools = (await rpc('tools/list', {})).tools as { name: string }[];
    expect(tools.length).toBeGreaterThan(40);
    for (const tool of tools) {
      step = `the MCP tool ${tool.name}`;
      await rpc('tools/call', { name: tool.name, arguments: {} });
    }
    step = 'the pages and the sign-out';
    for (const path of ['/', '/projects', '/healthz', '/api/v1/openapi.json', '/api/docs', '/no/such/page', '/api/v1/nothing']) await call('GET', path, { cookie });
    expect((await call('POST', '/api/v1/auth/logout', { cookie, 'x-pp-csrf': csrf, origin })).status).toBeLessThan(300);
    step = 'the end of the process';
    child.kill('SIGTERM');
    expect(await exited(child)).toBe(0);

    step = 'what the recorder saw';
    const seen = entriesOf(log);
    const hosts = (/^mongodb:\/\/(?:[^@/]*@)?([^/?]+)/.exec(TEST_MONGO_URI)?.[1] ?? '').split(',');
    const names = new Set(hosts.map((host) => host.replace(/:\d+$/, '')));
    expect(seen.filter((entry) => entry.kind === 'socket' && hosts.includes(entry.target)).length).toBeGreaterThan(0); // it did connect, and was seen to
    const unexpected = seen.filter((entry) => !(entry.kind === 'recorder'
      || (entry.kind === 'socket' && hosts.includes(entry.target))
      || (entry.kind === 'dns' && names.has(entry.target))
      || (entry.kind === 'process' && /^esbuild(?:\.exe)?$/.test(entry.target)))).map((entry) => `${entry.kind} ${entry.target}`);
    expect(unexpected, `not the database and not the compiler: ${unexpected.join(', ')}`).toEqual([]);
    expect(seen.some((entry) => entry.kind === 'process')).toBe(true); // the compiler ran and was seen: the temp folder was empty
  }), 120_000);
});

// Owner 2026-12-30: a request and its database calls have an end, and the token's in-flight slot always comes back. The
// connections are real: `app.inject` has no socket, and a slot ends with a response.
import { connect } from 'node:net';
import type { Socket } from 'node:net';
import { Readable } from 'node:stream';
import { MongoClient, MongoNetworkTimeoutError } from 'mongodb';
import type { ClientSession, Db } from 'mongodb';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../../src/config/env.ts';
import { CONNECTION_IDLE_MS, timeLimitsOf } from '../../src/config/limits.ts';
import { clientOptions } from '../../src/db/client.ts';
import { runMigrations } from '../../src/db/migrations.ts';
import { limitDb, withinTime } from '../../src/db/time-limit.ts';
import { toDomainError } from '../../src/http/problem-handlers.ts';
import { PRODUCTION_OPERATIONS } from '../../src/registry/index.ts';
import { defineOperation } from '../../src/registry/types.ts';
import type { OpContext } from '../../src/registry/types.ts';
import { LEASE_MS } from '../../src/services/idempotency.ts';
import { TestClock, randomSecrets } from '../support/access.ts';
import { buildTestApp } from '../support/test-app.ts';
import type { TestApp } from '../support/test-app.ts';
import { testEcho } from '../support/test-registry.ts';
import { TEST_MONGO_URI, createTestDb, dropTestDbs } from '../support/testdb.ts';
import { rawRequest } from './raw-http.ts';
import type { RawResponse } from './raw-http.ts';

afterAll(dropTestDbs);

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
/** A read that takes minutes on any machine: five hundred million rows out of one document. */
const SLOW = [{ $project: { a: { $range: [0, 5_000] }, b: { $range: [0, 100_000] } } }, { $unwind: '$a' }, { $unwind: '$b' }, { $group: { _id: null, sum: { $sum: '$b' } } }];

describe('the settings', () => {
  const base = { NODE_ENV: 'test', PP_PUBLIC_BASE_URL: 'http://localhost:3100', PP_MONGODB_URI: TEST_MONGO_URI, PP_SESSION_SECRET: 'p'.repeat(48) };
  it('[unit] the defaults: answered before the connection is closed for being silent, no work beyond the lease of a key; a deployment sets both in seconds and nothing out of range', () => {
    const { timeLimits } = loadEnv(base);
    expect(timeLimits).toEqual(timeLimitsOf({ request: 25, database: 10 }));
    expect(timeLimits.answerMs).toBeLessThan(CONNECTION_IDLE_MS);
    expect(timeLimits.workMs).toBeLessThan(LEASE_MS);
    expect(loadEnv({ ...base, PP_REQUEST_TIMEOUT_SECONDS: '5', PP_DB_TIMEOUT_SECONDS: '3' }).timeLimits).toMatchObject({ answerMs: 5000, workMs: 5000, databaseMs: 3000 });
    for (const [name, bad] of [['PP_REQUEST_TIMEOUT_SECONDS', '26'], ['PP_REQUEST_TIMEOUT_SECONDS', '0'], ['PP_DB_TIMEOUT_SECONDS', '26'], ['PP_DB_TIMEOUT_SECONDS', '1.5']] as const) {
      expect(() => loadEnv({ ...base, [name]: bad }), `${name}=${bad}`).toThrow(name);
    }
  });
});

describe('one database call', () => {
  let db: Db;
  let client: MongoClient;
  beforeAll(async () => {
    db = await createTestDb('timelimitcall');
    await db.collection('slow').insertOne({ n: 0 });
    client = new MongoClient(TEST_MONGO_URI, clientOptions({ mongodbUsername: null, mongodbPassword: null, timeLimits: { answerMs: 0, workMs: 0, graceMs: 0, databaseMs: 100 } }));
    await client.connect();
  });
  afterAll(async () => { await client.close(); });

  it('[db] a read and a write that the database does not answer end by themselves, and are told as 504 and logged as a fault', async () => {
    const slow = client.db(db.databaseName).collection('slow');
    // a transaction elsewhere holds the document, so the write waits for it
    const holder = db.client.startSession();
    holder.startTransaction();
    try {
      await db.collection('slow').updateOne({}, { $set: { n: 0, held: true } }, { session: holder });
      for (const call of [() => slow.aggregate(SLOW).toArray(), () => slow.updateOne({}, { $set: { n: 1 } })]) {
        const error = await call().then(() => null, (thrown: unknown) => thrown);
        const { domain, unexpected } = toDomainError(error);
        expect([domain.code, domain.status, unexpected]).toEqual(['time_limit_exceeded', 504, true]);
      }
    } finally {
      await holder.abortTransaction();
      await holder.endSession();
    }
  }, 20_000);

  it('[db] a cursor of a request is ended by the server itself (code 50), which is the same 504', async () => {
    const error = await withinTime({ workMs: 60_000, databaseMs: 200 }, () => limitDb(db).collection('slow').aggregate(SLOW).toArray()).then(() => null, (thrown: unknown) => thrown);
    expect((error as { code?: number }).code).toBe(50);
    expect(toDomainError(error).domain.status).toBe(504);
  }, 20_000);

  it('[db] after the time of a request no call is begun and nothing is committed; a call outside of a request has no such end', async () => {
    const limited = limitDb(db);
    const rows = limited.collection('rows');
    const codes = await withinTime({ workMs: 60, databaseMs: 5_000 }, async () => {
      const early = rows.find();
      await rows.insertOne({ n: 1 });
      await pause(80);
      const outcomes = await Promise.allSettled([rows.insertOne({ n: 2 }), rows.findOne({}), rows.find().toArray(), early.toArray(), rows.countDocuments(), limited.command({ ping: 1 })]);
      return outcomes.map((outcome) => (outcome.status === 'rejected' ? (outcome.reason as { code?: string }).code : 'done'));
    });
    expect(codes).toEqual(Array.from({ length: 6 }, () => 'time_limit_exceeded'));
    // the last call of a transaction came back in time, its commit would not
    const session = limited.client.startSession();
    let runs = 0;
    const kept = withinTime({ workMs: 60, databaseMs: 5_000 }, () => session.withTransaction(async () => { runs += 1; await rows.insertOne({ n: 3 }, { session }); await pause(80); }));
    await expect(kept).rejects.toMatchObject({ code: 'time_limit_exceeded' });
    await session.endSession();
    expect(runs).toBe(1);
    expect((await rows.find().toArray()).map((row) => row.n)).toEqual([1]);
  });

  it('[db] a transaction the driver would repeat for two minutes ends with the time of its request', async () => {
    const limited = limitDb(client.db(db.databaseName));
    const session = limited.client.startSession();
    const from = performance.now();
    let runs = 0;
    const work = withinTime({ workMs: 6_000, databaseMs: 60_000 }, () => session.withTransaction(async () => { runs += 1; await limited.collection('slow').updateOne({}, { $set: { n: 9 } }, { session }); await limited.collection('slow').aggregate(SLOW, { session }).toArray(); }));
    await expect(work).rejects.toMatchObject({ code: 'time_limit_exceeded' });
    await session.endSession();
    expect(runs).toBeGreaterThan(1); // it was repeated, until the time was over
    expect(performance.now() - from).toBeLessThan(20_000);
    expect(await db.collection('slow').countDocuments({ n: 9 })).toBe(0);
  }, 40_000);
});

describe('a request, over real connections', () => {
  const { token } = randomSecrets();
  const clock = new TestClock();
  const running: Array<() => void> = [];
  const sockets: Socket[] = [];
  let built: TestApp;
  let port: number;
  let waits = 0;
  let log = '';
  const LIMITS = { answerMs: 800, workMs: 3_000, databaseMs: 3_000, graceMs: 1_500 };

  const inFlight = (): number => built.services.access.rate.inFlight('token');
  const until = async (what: string, test: () => boolean): Promise<void> => {
    for (let tries = 0; tries < 3000; tries += 1) {
      if (test()) return;
      await pause(5);
    }
    throw new Error(`${what}: did not happen (in flight ${inFlight()}, handlers running ${running.length})`);
  };
  const answer = (method: string, target: string, body?: string, headers: Record<string, string> = {}): Promise<RawResponse> =>
    rawRequest(port, { method, target, headers: { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream', ...headers }, ...(body === undefined ? {} : { body }) });
  const open = (target: string): Socket => {
    const socket = connect(port, '127.0.0.1');
    socket.on('error', () => undefined);
    socket.write(`GET ${target} HTTP/1.1\r\nhost: localhost:3100\r\nauthorization: Bearer ${token}\r\n\r\n`);
    sockets.push(socket);
    return socket;
  };
  const saved = (): Promise<number> => built.db.collection('timeRows').countDocuments();
  const body = JSON.stringify({ message: 'write' });

  beforeAll(async () => {
    const operation = (name: string, method: 'GET' | 'POST', path: string, handler: (ctx: OpContext) => Promise<void>, extra: object = {}) =>
      defineOperation({ ...testEcho, name, summary: `${name} (test only)`, input: method === 'POST' ? testEcho.input : {}, rest: { method, path, successStatus: 200 }, examples: [{ name, response: { data: { message: 'done' } } }], ...extra, handler: async (ctx: OpContext) => { await handler(ctx); return { data: { message: 'done' } }; } });
    const db = await createTestDb('timelimitapp');
    await runMigrations(db);
    built = await buildTestApp({
      db, realAccess: true, clock, timeLimits: LIMITS,
      logStream: { write: (line: string) => { log += line; return true; } } as unknown as NodeJS.WritableStream,
      env: { PP_API_TOKEN: token, PP_RATE_LIMIT_ENABLED: 'true', PP_RATE_GLOBAL_PER_MIN: '6000', PP_LOG_LEVEL: 'info' },
      operations: [
        ...PRODUCTION_OPERATIONS,
        operation('system.testHangs', 'GET', '/test/hangs', () => new Promise((resolve) => { running.push(resolve); })),
        operation('system.testSlowWrite', 'POST', '/test/slow-write', async (ctx) => {
          await ctx.services.db.collection('timeRows').insertOne({ at: waits }, { session: ctx.session });
          await pause(waits);
        }, { mutating: true, idempotency: 'key', authz: { minRole: 'planner', scopes: ['plan:write'], group: 'G05', restricted: 'n/a' } }),
        // the commit is done, its answer is lost, and the time is over when the driver would ask again
        operation('system.testLostCommit', 'POST', '/test/lost-commit', async (ctx) => {
          const session = ctx.session as ClientSession;
          await ctx.services.db.collection('timeRows').insertOne({ lost: true }, { session });
          const commit = session.commitTransaction;
          let asked = 0;
          session.commitTransaction = async () => {
            asked += 1;
            await commit();
            if (asked > 1) return;
            await pause(LIMITS.workMs + 50);
            const lost = new MongoNetworkTimeoutError('connection timed out');
            lost.addErrorLabel('UnknownTransactionCommitResult');
            throw lost;
          };
        }, { mutating: true, idempotency: 'key', authz: { minRole: 'planner', scopes: ['plan:write'], group: 'G05', restricted: 'n/a' } }),
      ],
      beforeReady: (app) => {
        app.get('/api/v1/test/stream', async (_request, reply) => reply.header('content-type', 'text/plain').send(new Readable({ read() { setTimeout(() => this.push('x'.repeat(100)), 5); } })));
      },
    });
    port = Number(new URL(await built.app.listen({ host: '127.0.0.1', port: 0 })).port);
  }, 60_000);
  beforeEach(async () => { clock.advance(61_000); log = ''; await built.db.collection('timeRows').deleteMany({}); });
  afterEach(async () => {
    for (const socket of sockets.splice(0)) socket.destroy();
    for (const end of running.splice(0)) end();
    await until('every slot is free', () => inFlight() === 0);
  });
  afterAll(async () => { await built.close(); });

  it('[api] a handler that never ends is answered 504 with a problem document; its slot stays taken while its work could go on, then comes back once, and the token is not locked out', async () => {
    const responses = await Promise.all(Array.from({ length: 8 }, () => answer('GET', '/api/v1/test/hangs')));
    for (const response of responses) {
      expect(response.status).toBe(504);
      expect(response.headers['content-type']).toContain('application/problem+json');
      expect(JSON.parse(response.body)).toMatchObject({ code: 'time_limit_exceeded', status: 504, instance: '/api/v1/test/hangs' });
    }
    // the answer is not the end of the work: the limit is one of work
    expect([running.length, inFlight()]).toEqual([8, 8]);
    expect((await answer('GET', '/api/v1/version')).status).toBe(429);
    await until('the slots are given up', () => inFlight() === 0);
    expect((await answer('GET', '/api/v1/version')).status).toBe(200);
    expect(log).toContain('a request took too long and was answered 504');
    expect(log).toContain('a handler never ended and was given up');
    // the handlers end after all: no slot is given back twice, and nothing is sent twice
    const held = open('/api/v1/test/hangs');
    await until('it runs', () => running.length === 9);
    for (const end of running.splice(0, 8)) end();
    await pause(30);
    expect(inFlight()).toBe(1);
    expect(log).not.toContain('Reply was already sent');
    held.destroy();
  }, 20_000);

  it('[api] the client leaves a handler that never ends: its slot comes back too', async () => {
    const socket = open('/api/v1/test/hangs');
    await until('it runs', () => running.length === 1);
    socket.destroy();
    await pause(100);
    expect(inFlight()).toBe(1);
    await until('the slot', () => inFlight() === 0);
    expect(running.length).toBe(1);
  });

  it('[api] a write that is answered 504 and ends in its time is saved, and the same key then gives its answer; one that goes on longer is not saved, and the same key runs again', async () => {
    waits = LIMITS.answerMs + 300;
    expect((await answer('POST', '/api/v1/test/slow-write', body, { 'idempotency-key': 'time-1' })).status).toBe(504);
    await until('it ends', () => inFlight() === 0);
    expect(await saved()).toBe(1);
    const again = await answer('POST', '/api/v1/test/slow-write', body, { 'idempotency-key': 'time-1' });
    expect([again.status, again.headers['idempotent-replayed'], await saved()]).toEqual([200, 'true', 1]);

    waits = LIMITS.workMs + 100;
    expect((await answer('POST', '/api/v1/test/slow-write', body, { 'idempotency-key': 'time-2' })).status).toBe(504);
    await until('it ends', () => inFlight() === 0);
    expect(await saved()).toBe(1);
    waits = 0;
    const second = await answer('POST', '/api/v1/test/slow-write', body, { 'idempotency-key': 'time-2' });
    expect([second.status, second.headers['idempotent-replayed'], await saved()]).toEqual([200, undefined, 2]);
  }, 20_000);

  it('[api] a commit whose answer was lost, with the time over: it is not asked again, and the same key gives the answer of the write that was saved', async () => {
    const lost = () => answer('POST', '/api/v1/test/lost-commit', body, { 'idempotency-key': 'time-3' });
    expect((await lost()).status).toBe(504);
    await until('it ends', () => inFlight() === 0);
    expect(log).toContain('CommitUnknownError');
    const again = await lost();
    expect([again.status, again.headers['idempotent-replayed'], await saved()]).toEqual([200, 'true', 1]);
  });

  it('[api] a response that is under way is not cut, and holds its slot until it is closed, long after every limit', async () => {
    const socket = open('/api/v1/test/stream');
    let bytes = 0;
    socket.on('data', (chunk) => { bytes += chunk.length; });
    await pause(LIMITS.workMs + LIMITS.graceMs + 200);
    const before = bytes;
    await pause(50);
    expect(bytes).toBeGreaterThan(before);
    expect([inFlight(), log.includes('too long'), log.includes('given up')]).toEqual([1, false, false]);
    socket.destroy();
    await until('the slot', () => inFlight() === 0);
  });

  it('[mcp] a tool call that never ends is answered 504 and gives its slot back; one whose database call ran out of time is a tool error that says so', async () => {
    const call = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_projects', arguments: {} } });
    const { services } = built;
    const { today } = services;
    try {
      services.today = () => new Promise((resolve) => { running.push(() => resolve('2026-12-04')); });
      const response = await answer('POST', '/mcp', call);
      expect([response.status, (JSON.parse(response.body) as { code: string }).code, inFlight()]).toEqual([504, 'time_limit_exceeded', 1]);
      await until('the slot', () => inFlight() === 0);
      services.today = async () => { throw new MongoNetworkTimeoutError('connection to 127.0.0.1 timed out'); };
      const refused = JSON.parse((await answer('POST', '/mcp', call)).body) as { result: { isError: boolean; structuredContent: { code: string; status: number } } };
      expect(refused.result.isError).toBe(true);
      expect(refused.result.structuredContent).toMatchObject({ code: 'time_limit_exceeded', status: 504 });
      expect(JSON.stringify(refused)).not.toContain('127.0.0.1');
    } finally {
      services.today = today;
    }
  });
});

// SEC-210, SEC-215 (OWN-D158, OWN-D167): the token's in-flight limit over real connections. `app.inject` has no socket, so it
// cannot show what happens when a client leaves; every case here opens a connection and most of them drop it.
import { connect } from 'node:net';
import type { Socket } from 'node:net';
import { Readable } from 'node:stream';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runMigrations } from '../../src/db/migrations.ts';
import { PRODUCTION_OPERATIONS } from '../../src/registry/index.ts';
import { defineOperation } from '../../src/registry/types.ts';
import { TestClock, randomSecrets } from '../support/access.ts';
import { buildTestApp, headerResolver } from '../support/test-app.ts';
import type { TestApp } from '../support/test-app.ts';
import { BASE_TEST_OPERATIONS, testEcho } from '../support/test-registry.ts';
import { createTestDb, dropTestDbs } from '../support/testdb.ts';
import { parseRaw, rawRequest } from './raw-http.ts';
import type { RawResponse } from './raw-http.ts';

afterAll(dropTestDbs);

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe('the token\'s requests in flight, over real connections', () => {
  const { token } = randomSecrets();
  const clock = new TestClock();
  let built: TestApp;
  let port: number;
  /** One entry for each test handler that is running; calling it lets the handler end. */
  const running: Array<() => void> = [];
  let started = 0;
  let mostAtOnce = 0;
  const sockets: Socket[] = [];

  const work = async (): Promise<void> => {
    started += 1;
    await new Promise<void>((resolve) => {
      running.push(resolve);
      mostAtOnce = Math.max(mostAtOnce, running.length);
    });
  };
  const endAll = (): void => { for (const end of running.splice(0)) end(); };
  const inFlight = (): number => built.services.access.rate.inFlight('token');
  const until = async (what: string, test: () => boolean): Promise<void> => {
    for (let tries = 0; tries < 600; tries += 1) {
      if (test()) return;
      await pause(5);
    }
    throw new Error(`${what}: did not happen (in flight ${inFlight()}, handlers running ${running.length})`);
  };
  const head = (method: string, target: string, body?: string, extra = ''): string =>
    `${method} ${target} HTTP/1.1\r\nhost: localhost:3100\r\nauthorization: Bearer ${token}\r\naccept: application/json, text/event-stream\r\n${body === undefined ? '' : `content-type: application/json\r\ncontent-length: ${Buffer.byteLength(body)}\r\n`}${extra}\r\n`;
  /** Opens a connection and writes `text` to it. */
  const send = (text: string): Socket => {
    const socket = connect(port, '127.0.0.1');
    socket.on('error', () => undefined);
    socket.write(text);
    sockets.push(socket);
    return socket;
  };
  const answer = (method: string, target: string, body?: string): Promise<RawResponse> =>
    rawRequest(port, { method, target, headers: { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream' }, ...(body === undefined ? {} : { body }) });
  const version = async (): Promise<number> => (await answer('GET', '/api/v1/version')).status;
  const slowCall = JSON.stringify({ message: 'slow' });

  beforeAll(async () => {
    const operation = (name: string, method: 'GET' | 'POST', path: string, handler: () => Promise<{ data: { message: string } }>) =>
      defineOperation({ ...testEcho, name, summary: `${name} (test only)`, input: method === 'POST' ? testEcho.input : {}, rest: { method, path, successStatus: 200 }, examples: [{ name, response: { data: { message: 'done' } } }], handler });
    const slow = async () => { await work(); return { data: { message: 'done' } }; };
    const fails = async () => { await work(); throw new Error('the handler failed'); };
    const db = await createTestDb('inflightsockets');
    await runMigrations(db);
    built = await buildTestApp({
      db,
      realAccess: true,
      clock,
      env: { PP_API_TOKEN: token, PP_RATE_LIMIT_ENABLED: 'true', PP_RATE_GLOBAL_PER_MIN: '6000' },
      operations: [...PRODUCTION_OPERATIONS, ...BASE_TEST_OPERATIONS, operation('system.testSlow', 'GET', '/test/slow', slow), operation('system.testSlowPost', 'POST', '/test/slow', slow), operation('system.testSlowFail', 'POST', '/test/slow-fail', fails)],
      beforeReady: (app) => {
        app.get('/api/v1/test/stream', (_request, reply) => {
          void reply.header('content-type', 'text/plain').send(new Readable({ read() { setTimeout(() => this.push('x'.repeat(1000)), 5); } }));
        });
        app.get('/api/v1/test/throws', () => { throw new Error('thrown at once'); });
        app.get('/api/v1/test/later', (_request, reply) => { setTimeout(() => void reply.send({ ok: true }), 20); });
      },
    });
    port = Number(new URL(await built.app.listen({ host: '127.0.0.1', port: 0 })).port);
  }, 60_000);
  beforeEach(() => {
    clock.advance(61_000);
    started = 0;
    mostAtOnce = 0;
  });
  afterEach(async () => {
    for (const socket of sockets.splice(0)) socket.destroy();
    endAll();
    await pause(20);
    endAll();
  });
  afterAll(async () => { await built.close(); });

  for (const [name, method, target, body] of [
    ['a GET', 'GET', '/api/v1/test/slow', undefined],
    ['a POST whose body was read', 'POST', '/api/v1/test/slow', slowCall],
    ['a POST whose handler then fails', 'POST', '/api/v1/test/slow-fail', slowCall],
  ] as const) {
    it(`OWN-D167-AC-01 [api] the client of ${name} leaves while the handler runs: the slot stays taken until the handler ends, then it is free, and the token is never locked out`, async () => {
      for (let round = 0; round < 3; round += 1) {
        const clients = Array.from({ length: 8 }, () => send(head(method, target, body) + (body ?? '')));
        await until('8 handlers run', () => running.length === 8);
        for (const client of clients) client.destroy();
        await pause(50);
        // the work of the eight goes on, so the ninth is refused: the limit is one of work and not of connections
        expect([running.length, inFlight(), await version()]).toEqual([8, 8, 429]);
        endAll();
        await until('every slot is free', () => inFlight() === 0);
        expect(await version()).toBe(200);
      }
    });
  }

  it('OWN-D167-AC-02 [api] a slot is given back once on every other path: an answer, a refusal by a hook, an unknown path, a handler that throws at once or answers later, a body that is no JSON, a body cut off, a stream that is read to a point and left, a connection that times out', async () => {
    for (const [method, target, status, body] of [
      ['GET', '/api/v1/version', 200], ['GET', '/api/v1/no-such-path', 404], ['GET', '/api/v1/test/throws', 500], ['GET', '/api/v1/test/later', 200], ['GET', '/mcp', 405],
      ['POST', '/api/v1/test/slow', 400, '{"message":'], ['HEAD', '/api/v1/version', 200],
    ] as const) {
      expect((await answer(method, target, body)).status, `${method} ${target}`).toBe(status);
      await until(`${method} ${target}`, () => inFlight() === 0);
    }
    // the body never arrives in full
    const cut = send(head('POST', '/api/v1/test/slow', slowCall) + slowCall.slice(0, 5));
    await until('the cut request holds a slot', () => inFlight() === 1);
    cut.destroy();
    await until('the cut request', () => inFlight() === 0);
    expect(started).toBe(0);
    // a stream holds its slot while it is open, whatever its handler did
    const stream = send(head('GET', '/api/v1/test/stream'));
    await new Promise((resolve) => stream.once('data', resolve));
    await pause(30);
    expect(inFlight()).toBe(1);
    stream.destroy();
    await until('the stream', () => inFlight() === 0);
    // the server closes an idle connection: the handler still runs, so the slot is still taken
    built.app.server.timeout = 100;
    try {
      const idle = send(head('GET', '/api/v1/test/slow'));
      await new Promise((resolve) => idle.once('close', resolve));
      expect([running.length, inFlight()]).toEqual([1, 1]);
      endAll();
      await until('the timed out request', () => inFlight() === 0);
    } finally {
      built.app.server.timeout = 10_000;
    }
  });

  it('OWN-D167-AC-03 [api] requests sent one behind the other on a connection that is then dropped each give their slot back, also those whose answer was never begun; a connection that is used again leaves no listener behind', async () => {
    const line = send(head('GET', '/api/v1/test/slow').repeat(5));
    await until('five handlers run', () => running.length === 5);
    expect(inFlight()).toBe(5);
    line.destroy();
    await pause(50);
    expect(inFlight()).toBe(5);
    endAll();
    await until('the five', () => inFlight() === 0);
    let server: Socket | undefined;
    built.app.server.once('connection', (socket: Socket) => { server = socket; });
    const kept = send(head('GET', '/api/v1/version'));
    let text = '';
    kept.on('data', (chunk) => { text += chunk.toString(); });
    await until('the first answer', () => text.includes('x-request-id'));
    const listeners = server?.listenerCount('close');
    for (let index = 0; index < 5; index += 1) {
      text = '';
      kept.write(head('GET', '/api/v1/version'));
      await until('the next answer', () => text.includes('x-request-id'));
    }
    await until('every slot is free', () => inFlight() === 0);
    expect(server?.listenerCount('close')).toBe(listeners);
  });

  it('OWN-D167-AC-04 [mcp] a list on /mcp that also cancels its own request, or gives two requests one id, is answered and ends: neither leaves a handler that waits for ever, or work that goes on after the answer', async () => {
    const list = (...messages: unknown[]): string => JSON.stringify(messages);
    const call = (id: number) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'list_projects', arguments: {} } });
    const cancel = { jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 1 } };
    for (const body of [list(call(1), cancel), list(call(1), call(2), cancel)]) {
      const response = await Promise.race([answer('POST', '/mcp', body), pause(3000).then((): RawResponse => parseRaw(''))]);
      expect(response.status, body).toBe(200);
      await until('the list', () => inFlight() === 0);
    }
    const twice = await answer('POST', '/mcp', list(call(1), call(1)));
    expect([twice.status, (JSON.parse(twice.body) as unknown[]).length]).toEqual([200, 2]);
    // what the SDK refuses of a whole list is still refused, and a list of notifications has no answer
    const hello = { jsonrpc: '2.0', id: 9, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '0' } } };
    expect((await answer('POST', '/mcp', list(hello, call(1)))).status).toBe(400);
    expect((await answer('POST', '/mcp', list(...Array.from({ length: 101 }, (_, index) => call(index))))).status).toBe(400);
    expect((await answer('POST', '/mcp', list())).status).toBe(400);
    expect((await answer('POST', '/mcp', list(cancel))).status).toBe(202);
    await until('the lists', () => inFlight() === 0);
  });

  it('OWN-D167-AC-05 [api] hundreds of clients that leave at a random moment, on REST and on /mcp: never more than 8 handlers at once, and afterwards no slot is taken and the next call works', async () => {
    const calls: Array<() => string> = [
      () => head('GET', '/api/v1/test/slow'),
      () => head('POST', '/api/v1/test/slow', slowCall) + slowCall,
      () => head('GET', '/api/v1/version'),
      () => head('GET', '/api/v1/test/stream'),
      () => { const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_projects', arguments: {} } }); return head('POST', '/mcp', body) + body; },
      () => { const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri: 'pp://plan' } }); return head('POST', '/mcp', body) + body; },
    ];
    // handlers end by themselves here, some after their client left
    const ending = setInterval(() => running.shift()?.(), 2);
    try {
      for (let wave = 0; wave < 60; wave += 1) {
        clock.advance(20_000);
        await Promise.all(Array.from({ length: 8 }, async (_, index) => {
          const text = calls[(wave + index) % calls.length]?.() ?? '';
          const cutAt = Math.random() < 0.25 ? Math.floor(Math.random() * text.length) : text.length; // one in four does not even finish sending
          const client = send(text.slice(0, cutAt));
          await pause(Math.random() * 15);
          if (Math.random() < 0.5) client.destroy();
          else client.resetAndDestroy();
        }));
      }
      await until('every handler ends', () => running.length === 0 && inFlight() === 0);
    } finally {
      clearInterval(ending);
    }
    expect(started).toBeGreaterThan(50);
    expect(mostAtOnce).toBeLessThanOrEqual(8);
    clock.advance(61_000);
    // all eight are free: eight handlers run at once again
    for (let index = 0; index < 8; index += 1) send(head('GET', '/api/v1/test/slow'));
    await until('8 handlers run again', () => running.length === 8);
    endAll();
    await until('every slot is free', () => inFlight() === 0);
    expect(await version()).toBe(200);
  }, 60_000);

  it('OWN-D167-AC-06 [api] a handler that does not end keeps its slot while its time runs (time-limit.test.ts: and not longer), and only its own: the other seven still answer', async () => {
    send(head('GET', '/api/v1/test/slow')).on('connect', function (this: Socket) { setTimeout(() => this.destroy(), 30); });
    await until('it runs', () => running.length === 1);
    await pause(100);
    expect(inFlight()).toBe(1);
    for (let index = 0; index < 20; index += 1) expect(await version()).toBe(200);
    expect(inFlight()).toBe(1);
  });

  it('OWN-D167-AC-07 [api] a client that leaves while it is being authenticated: work that then begins has a slot, and a request that never begins has none', async () => {
    let asked = 0;
    let ran = 0;
    const slowEcho = defineOperation({ ...testEcho, name: 'system.testWaits', input: {}, rest: { method: 'GET', path: '/test/waits', successStatus: 200 }, handler: async () => { ran += 1; await work(); return { data: { message: 'done' } }; } });
    const other = await buildTestApp({ db: built.db, clock, env: { PP_RATE_LIMIT_ENABLED: 'true' }, operations: [...PRODUCTION_OPERATIONS, ...BASE_TEST_OPERATIONS, slowEcho], resolvePrincipal: async (request) => { asked += 1; await pause(60); return headerResolver(request); } });
    try {
      const at = Number(new URL(await other.app.listen({ host: '127.0.0.1', port: 0 })).port);
      const count = (): number => other.services.access.rate.inFlight('token');
      const leave = async (method: string, target: string, body?: string): Promise<void> => {
        const before = asked;
        const socket = connect(at, '127.0.0.1');
        socket.on('error', () => undefined);
        socket.write(head(method, target, body, 'x-test-principal: token\r\n'));
        await until('it is asked who calls', () => asked > before);
        socket.destroy();
      };
      await leave('GET', '/api/v1/test/waits');
      await until('the handler runs', () => ran === 1);
      expect(count()).toBe(1);
      endAll();
      await until('its slot is free', () => count() === 0);
      await leave('POST', '/api/v1/test/echo', JSON.stringify({ message: 'never sent' }));
      await pause(150);
      expect([count(), running.length]).toEqual([0, 0]);
    } finally {
      endAll();
      await other.close();
    }
  });

  it('OWN-D167-AC-20 [mcp] an open event stream on /mcp (subscriptions/listen, a POST whose body was read) holds its slot while it is open and gives it back when the client leaves', async () => {
    const listen = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'subscriptions/listen', params: { notifications: { toolsListChanged: true }, _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '0' }, 'io.modelcontextprotocol/clientCapabilities': {} } } });
    const open = async (): Promise<Socket> => {
      const socket = send(head('POST', '/mcp', listen, 'mcp-protocol-version: 2026-07-28\r\nmcp-method: subscriptions/listen\r\n') + listen);
      let text = '';
      socket.on('data', (chunk) => { text += chunk.toString(); });
      await until('the stream is open', () => text.includes('text/event-stream') && text.includes('data:'));
      return socket;
    };
    for (let round = 0; round < 3; round += 1) {
      const streams = await Promise.all(Array.from({ length: 8 }, open));
      await pause(30);
      expect([inFlight(), await version()]).toEqual([8, 429]);
      streams.pop()?.destroy();
      await until('one slot is free', () => inFlight() === 7);
      expect(await version()).toBe(200);
      for (const stream of streams) stream.resetAndDestroy();
      await until('every slot is free', () => inFlight() === 0);
    }
  });
});

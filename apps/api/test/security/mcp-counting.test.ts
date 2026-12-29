// SEC-210, SEC-215 (OWN-D167): what a request on /mcp counts. A JSON-RPC list is as many messages as it holds, and nothing a client can
// send is counted in no class.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runMigrations } from '../../src/db/migrations.ts';
import { loadFixture } from '../../../../fixtures/synthetic/loader.ts';
import { TestClock, randomSecrets } from '../support/access.ts';
import { buildTestApp } from '../support/test-app.ts';
import type { TestApp } from '../support/test-app.ts';
import { TEST_MONGO_URI, createTestDb, dropTestDbs } from '../support/testdb.ts';

afterAll(dropTestDbs);

interface Rpc { id?: number; result?: { isError?: boolean; tools?: unknown[]; structuredContent?: { code?: string } }; error?: { code: number; message: string } }

describe('counting on /mcp', () => {
  const { token } = randomSecrets();
  const clock = new TestClock();
  let built: TestApp;
  const post = (payload: unknown, headers: Record<string, string> = {}) =>
    built.app.inject({ method: 'POST', url: '/mcp', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, payload: JSON.stringify(payload) });
  const message = (method: string, params?: unknown, id: number | null = 1): Record<string, unknown> => ({ jsonrpc: '2.0', ...(id === null ? {} : { id }), method, ...(params === undefined ? {} : { params }) });
  const tool = (name: string, args: unknown = {}, id = 1): Record<string, unknown> => message('tools/call', { name, arguments: args }, id);
  /** What is left of a class, asked with a request of that class: it uses one itself. */
  const readsUsed = async (): Promise<number> => 240 - Number((await built.app.inject({ method: 'GET', url: '/api/v1/version', headers: { authorization: `Bearer ${token}` } })).headers['x-ratelimit-remaining']) - 1;

  beforeAll(async () => {
    const db = await createTestDb('mcpcounting');
    await runMigrations(db);
    await loadFixture(db, { target: 'plan', uri: TEST_MONGO_URI, dbName: db.databaseName, nodeEnv: 'test' });
    built = await buildTestApp({ db, realAccess: true, clock, env: { PP_API_TOKEN: token, PP_RATE_LIMIT_ENABLED: 'true', PP_RATE_GLOBAL_PER_MIN: '6000' } });
  }, 60_000);
  beforeEach(() => clock.advance(61_000));
  afterAll(async () => { await built.close(); });

  it('OWN-D167-AC-08 [mcp] SEC-210: every message of a list is counted in its class before any of it runs; a list over the limit is one HTTP 429 and does nothing; tool calls over their limit are tool errors', async () => {
    const reads = await post(Array.from({ length: 50 }, (_, index) => message('resources/read', { uri: 'pp://guide' }, index)));
    expect([reads.statusCode, (reads.json() as Rpc[]).length, reads.headers['x-ratelimit-remaining']]).toEqual([200, 50, '190']);
    // the answers keep the order and the ids of the list; a notification has none
    const mixed = await post([message('ping', undefined, 7), message('notifications/initialized', undefined, null), tool('list_projects', {}, 8), message('tools/list', undefined, 9)]);
    expect((mixed.json() as Rpc[]).map((answer) => answer.id)).toEqual([7, 8, 9]);
    expect(await readsUsed()).toBe(54);
    // 185 are left: a list of 90 fits twice, the third is refused as a whole, and its write is not done
    for (let round = 0; round < 2; round += 1) expect((await post(Array.from({ length: 90 }, (_, index) => message('ping', undefined, index)))).statusCode).toBe(200);
    const before = await built.db.collection('projects').countDocuments();
    const refused = await post([tool('create_project', { key: 'in-a-refused-list', title: 'Not made', reason: 'Owner asked for this on 2026-12-05' }), ...Array.from({ length: 20 }, (_, index) => message('ping', undefined, index + 2))]);
    expect([refused.statusCode, (refused.json() as { code: string }).code]).toEqual([429, 'rate_limited']);
    expect(await built.db.collection('projects').countDocuments()).toBe(before);
    // 20 heavy calls a minute, also in one list
    clock.advance(61_000);
    const heavy = (await post(Array.from({ length: 25 }, (_, index) => tool('search', { q: 'nothing-here' }, index)))).json() as Rpc[];
    expect(heavy.map((answer) => answer.result?.structuredContent?.code === 'rate_limited')).toEqual([...Array.from({ length: 20 }, () => false), ...Array.from({ length: 5 }, () => true)]);
  });

  it('OWN-D167-AC-09 [mcp] SEC-210: what never reaches a tool is counted as a read: an unknown tool, a call without a name or with arguments that are no object, a header the SDK refuses, an empty list, one too long, a body that is no message', async () => {
    const cases: Array<[string, unknown, number, Record<string, string>?]> = [
      ['an unknown tool', tool('no_such_tool'), 1],
      ['three unknown tools in a list', [tool('no_such_tool', {}, 1), tool('toString', {}, 2), tool('__proto__', {}, 3)], 3],
      ['no name', message('tools/call', {}), 1],
      ['arguments that are no object', message('tools/call', { name: 'list_projects', arguments: 'x' }), 1],
      ['a version the SDK refuses', tool('list_projects'), 1, { 'mcp-protocol-version': '1999-01-01' }],
      ['the same with a list', [tool('list_projects', {}, 1), tool('list_projects', {}, 2)], 1, { 'mcp-protocol-version': '1999-01-01' }],
      ['a revision without its envelope', tool('list_projects'), 1, { 'mcp-protocol-version': '2026-07-28' }],
      ['an empty list', [], 1],
      ['a list too long', Array.from({ length: 101 }, () => tool('list_projects')), 1],
      ['no message', { hello: 1 }, 1],
      ['an unknown argument', tool('list_projects', { nope: 1 }), 1],
    ];
    for (const [name, body, count, headers] of cases) {
      clock.advance(61_000);
      await post(body, headers);
      expect(await readsUsed(), name).toBe(count);
    }
  });

  it('OWN-D167-AC-10 [mcp] a list never has two calls at work at once', async () => {
    let now = 0;
    let most = 0;
    const { rate } = built.services.access;
    const db = built.services.db;
    const collection = db.collection.bind(db);
    // every read of the database during the list passes here: the calls of a list do not overlap when no second tool begins before the first ended
    const names: string[] = [];
    db.collection = ((name: string, ...rest: unknown[]) => { names.push(name); now = rate.inFlight('token'); most = Math.max(most, now); return (collection as (...args: unknown[]) => unknown)(name, ...rest); }) as typeof db.collection;
    try {
      await post(tool('list_people')); // the first reads what is kept afterwards
      names.length = 0;
      await post(tool('list_people'));
      const alone = names.splice(0);
      const answers = (await post([tool('list_people', {}, 1), tool('list_people', {}, 2), tool('list_people', {}, 3)])).json() as Rpc[];
      expect(answers.map((answer) => answer.id)).toEqual([1, 2, 3]);
      expect(names).toEqual([...alone, ...alone, ...alone]);
      expect(most).toBe(1);
    } finally {
      db.collection = collection as typeof db.collection;
    }
    expect(rate.inFlight('token')).toBe(0);
  });
});

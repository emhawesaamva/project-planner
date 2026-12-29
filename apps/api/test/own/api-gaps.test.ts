// OWN-D162: gaps recorded after Releases 3 and 4: the order of the history, what a token reads in it, a resolved date, an empty DELETE, a rate, the text of plan_summary.
// Synthetic data only.
import { afterAll, describe, expect, it } from 'vitest';
import { readBuild } from '../../src/config/build.ts';
import { startHarness, textOf } from '../p12/harness.ts';
import { TestClock } from '../support/access.ts';
import { makeProject } from '../support/projects.ts';
import { refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';
import { dropTestDbs } from '../support/testdb.ts';

afterAll(dropTestDbs);

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const ok = async (answer: Promise<{ status: number; body: Json }>): Promise<Json> => {
  const got = await answer;
  expect(got.status, JSON.stringify(got.body)).toBeLessThan(300);
  return got.body;
};
const reason = 'OWN-D162 test, asked on 2026-12-04.';

describe('the history lists change sets of one instant in the order they were made', () => {
  it('OWN-D162-AC-01 [api] newest first by commit, oldest first when asked, page by page with no row lost or repeated; a cursor of a change set that does not exist is refused', async () => {
    const clock = new TestClock();
    const r = await refApp({ label: 'd162order', clock });
    try {
      const made: string[] = [];
      const write = async (name: string): Promise<void> => void made.push((await ok(r.call('POST', '/goals', { body: { name, color: '#336699' } }))).changeSetId as string);
      await write('Before');
      clock.advance(1000);
      for (let n = 1; n <= 12; n += 1) await write(`Same instant ${n}`); // the clock stands still
      clock.advance(1000);
      await write('After');
      const stored = await r.db.collection('changeSets').find({ _id: { $in: made as never[] } }).toArray();
      expect(new Set(stored.map((set) => (set.at as Date).getTime())).size).toBe(3);

      const page = async (query: Record<string, string>): Promise<Json> => ok(r.call('GET', '/changes', { query: { channel: 'ui', ...query } }));
      const ids = (body: Json): string[] => (body.data as { id: string }[]).map((row) => row.id);
      const newest = [...made].reverse();
      expect(ids(await page({}))).toEqual(newest);
      expect(ids(await page({ sort: 'at' }))).toEqual(made);
      for (const [sort, expected] of [['-at', newest], ['at', made]] as const) {
        for (const limit of ['1', '5']) {
          const seen: string[] = [];
          let cursor: string | null = null;
          do {
            const body: Json = await page({ sort, limit, ...(cursor === null ? {} : { cursor }) });
            seen.push(...ids(body));
            cursor = body.page.nextCursor as string | null;
          } while (cursor !== null && seen.length < 50);
          expect(seen, `${sort} by ${limit}`).toEqual(expected);
        }
      }
      // the cursor holds the time and the id, never the sequence number (API-142)
      const first = await page({ limit: '1' });
      const inside = JSON.parse(Buffer.from(first.page.nextCursor as string, 'base64url').toString('utf8')) as Json;
      expect(inside.after).toEqual([(first.data as Json[])[0]?.at, newest[0]]);
      const lost = Buffer.from(JSON.stringify({ ...inside, after: [inside.after[0], 'chs_01JD5K8Q2M7R4T9W3XAB6C0DEF'] }), 'utf8').toString('base64url');
      const refused = await r.call('GET', '/changes', { query: { channel: 'ui', limit: '1', cursor: lost } });
      expect([refused.status, refused.body.code]).toEqual([422, 'invalid_cursor']);
    } finally {
      await r.close();
    }
  });
});

describe('the history names the person an allocation had in that change', () => {
  it('OWN-D162-AC-14 [api] after hand-overs, a change in between, a delete and undos, every entry still names the person of its own time; a hand-over names both; the renamed milestone of a task, the owner of a dependency and its target leave earlier entries as they were', async () => {
    const r = await refApp({ label: 'd162names' });
    try {
      const person = async (name: string): Promise<string> => (await ok(r.call('POST', '/people', { body: { name, kind: 'team' } }))).data.id as string;
      const [a, b, c] = [await person('Name A'), await person('Name B'), await person('Name C')];
      const project = await makeProject(r, { type: 'work', lifecycle: 'active' });
      const sets: string[] = [];
      const write = async (method: 'POST' | 'PATCH' | 'DELETE', url: string, body?: Json, ifMatch?: number): Promise<Json> => {
        const done = await ok(r.call(method, url, { ...(body === undefined ? {} : { body }), ...(ifMatch === undefined ? {} : { ifMatch }) }));
        sets.push(done.changeSetId as string);
        return done;
      };
      const hand = async (id: string, to: string): Promise<Json> => {
        const version = (await ok(r.call('GET', `/assignments/${id}`))).data.version as number;
        return write('POST', '/changes', { reason, operations: [{ op: 'update', entity: 'assignments', id, expectedVersion: version, data: { personId: to } }] });
      };
      const row = (await write('POST', `/projects/${project.key}/assignments`, { personId: a, allocationPercent: 50, role: 'Lead' })).data as Json;
      await write('PATCH', `/assignments/${row.id}`, { allocationPercent: 60 }, row.version as number);
      await hand(row.id as string, b);
      const between = (await ok(r.call('GET', `/assignments/${row.id}`))).data.version as number;
      await write('PATCH', `/assignments/${row.id}`, { allocationPercent: 70 }, between);
      const last = await hand(row.id as string, c);
      await write('POST', `/changes/${last.changeSetId}/undo`, {});
      const now = (await ok(r.call('GET', `/assignments/${row.id}`))).data as Json;
      expect(now.personId).toBe(b);
      const gone = await write('DELETE', `/assignments/${row.id}`, undefined, now.version as number);
      await write('POST', `/changes/${gone.changeSetId}/undo`, {});

      const expected = [['create', 'Name A', undefined], ['update', 'Name A', undefined], ['update', 'Name B', 'Name A'], ['update', 'Name B', undefined], ['update', 'Name C', 'Name B'], ['update', 'Name B', 'Name C'], ['delete', 'Name B', undefined], ['create', 'Name B', undefined]];
      const said = async (): Promise<unknown[]> => {
        const listed = (await ok(r.call('GET', '/changes', { query: { expand: 'labels', limit: '50' } }))).data as Json[];
        const out: unknown[] = [];
        for (const id of sets) {
          const entity = ((listed.find((set) => set.id === id) as Json).entities as Json[]).find((one) => one.entityType === 'assignments') as Json;
          expect((((await ok(r.call('GET', `/changes/${id}`, { query: { expand: 'labels' } }))).data as Json).entities as Json[]).find((one) => one.entityType === 'assignments')).toEqual(entity);
          out.push([entity.action, entity.label, entity.labelBefore]);
        }
        return out;
      };
      expect(await said()).toEqual(expected);

      // the records that point at another one are named by their own name, as it was recorded with the change
      const milestone = (await ok(r.call('POST', `/projects/${project.key}/milestones`, { body: { name: 'First name' } }))).data as Json;
      const other = (await ok(r.call('POST', `/projects/${project.key}/milestones`, { body: { name: 'Other' } }))).data as Json;
      const task = await ok(r.call('POST', `/projects/${project.key}/tasks`, { body: { name: 'Task', milestoneId: milestone.id } }));
      const dependency = await ok(r.call('POST', `/projects/${project.key}/dependencies`, { body: { type: 'decision', title: 'Decision', ownerId: a, milestoneId: milestone.id } }));
      const entry = async (id: string): Promise<Json> => (((await ok(r.call('GET', `/changes/${id}`, { query: { expand: 'labels' } }))).data as Json).entities as Json[]).find((one) => ['tasks', 'dependencies'].includes(one.entityType as string)) as Json;
      const before = [await entry(task.changeSetId as string), await entry(dependency.changeSetId as string)];
      await ok(r.call('PATCH', `/tasks/${task.data.id}`, { ifMatch: task.data.version, body: { milestoneId: other.id, name: 'Task renamed' } }));
      await ok(r.call('PATCH', `/dependencies/${dependency.data.id}`, { ifMatch: dependency.data.version, body: { ownerId: b, milestoneId: other.id, title: 'Decision renamed' } }));
      expect([await entry(task.changeSetId as string), await entry(dependency.changeSetId as string)]).toEqual(before);
      expect(before.map((one) => one.label)).toEqual(['Task', 'Decision']);
      expect(await said()).toEqual(expected);
    } finally {
      await r.close();
    }
  });
});

describe('a token reads in the history what it reads anywhere else', () => {
  const MAIL = 'casey.d162@example.test';
  const NEXT = 'casey.next.d162@example.test';
  const USER = 'usr_01JD5K8Q2M7R4T9W3XAB6C0DEF';

  async function history(r: Ref): Promise<{ person: Json; project: Json; sets: string[] }> {
    const person = (await ok(r.call('POST', '/people', { body: { name: 'Casey D162', kind: 'team', email: MAIL } }))).data as Json;
    await ok(r.call('PATCH', `/people/${person.id}`, { ifMatch: person.version, body: { email: NEXT } }));
    const owner = await r.db.collection('users').findOne({ _id: 'usr_owner' as never });
    await r.db.collection('users').insertOne({ ...owner, _id: USER as never, name: 'Synthetic contributor', role: 'contributor' });
    const project = await makeProject(r, { type: 'work' });
    const version = (await ok(r.call('GET', `/projects/${project.key}`))).data.version as number;
    await ok(r.call('PATCH', `/projects/${project.key}`, { ifMatch: version, body: { visibility: 'restricted', restrictedTo: [USER] } }));
    await ok(r.call('DELETE', `/people/${person.id}`, { ifMatch: person.version + 1 }));
    const sets = (await r.db.collection('changeSets').find({}).sort({ seq: 1 }).toArray()).map((set) => String(set._id));
    return { person, project, sets };
  }

  it('OWN-D162-AC-02 [api] people.email and projects.restrictedTo are withheld from a token in changes.feed (detail=diff), changes.get (audit, operations), audit.query and audit.get, on a create, a change and a delete; the browser session of the owner reads them', async () => {
    const r = await refApp({ label: 'd162hidden' });
    try {
      const { person, project, sets } = await history(r);
      const records = await r.db.collection('auditLog').find({ entityId: { $in: [person.id, project.id] } }).toArray();
      const reads: [string, Record<string, string>][] = [
        ['/changes/feed', { after: 'start', detail: 'diff', limit: '200', includeOwn: 'true' }],
        ['/audit', { limit: '200' }],
        ['/audit', { limit: '200', compact: 'true' }],
        ...sets.map((id): [string, Record<string, string>] => [`/changes/${id}`, { expand: 'audit,operations,labels' }]),
        ...records.map((record): [string, Record<string, string>] => [`/audit/${String(record._id)}`, {}]),
      ];
      let owner = '';
      let token = '';
      for (const [url, query] of reads) {
        owner += JSON.stringify(await ok(r.call('GET', url, { query })));
        const mine = JSON.stringify(await ok(r.call('GET', url, { query, token: true })));
        for (const value of [MAIL, NEXT, USER]) expect(mine.includes(value), `${url} ${JSON.stringify(query)}: ${value}`).toBe(false);
        token += mine;
      }
      for (const value of [MAIL, NEXT, USER]) expect(owner, value).toContain(value);
      // it is said that the field changed, and the rest of the record is there
      expect(token).toContain('{"path":"/email","before":"[secret]","after":"[secret]"}');
      expect(token).toContain('{"path":"/restrictedTo","before":"[secret]","after":"[secret]"}');
      expect(token).toContain('Casey D162');
    } finally {
      await r.close();
    }
  });

  it('OWN-D162-AC-03 [mcp] get_changes with detail diff, and the dry run of a delete, name no e-mail', async () => {
    const h = await startHarness('d162mcp');
    try {
      const client = await h.connect();
      const call = async (name: string, args: Record<string, unknown>): Promise<string> => {
        const result = await client.callTool({ name, arguments: args });
        expect(result.isError, JSON.stringify(result.structuredContent)).not.toBe(true);
        return JSON.stringify(result);
      };
      const cursor = (JSON.parse(await call('get_changes', {})) as Json).structuredContent.page.nextCursor as string;
      await call('apply_changes', { reason, operations: [{ op: 'create', entity: 'people', data: { name: 'Casey D162', kind: 'team', email: MAIL } }] });
      const person = (await h.db.collection('people').findOne({ name: 'Casey D162' })) as Json;
      expect(person.email).toBe(MAIL);
      const changes = await call('get_changes', { after: cursor, includeOwn: true, detail: 'diff' });
      expect(changes).toContain('Casey D162');
      expect(changes).not.toContain(MAIL);
      expect(await call('delete_person', { personId: person._id, expectedVersion: person.version, allowDeletes: true, dryRun: true, reason })).not.toContain(MAIL);
      expect(await call('preview_changes', { operations: [{ op: 'create', entity: 'people', data: { name: 'Riley D162', kind: 'team', email: MAIL } }] })).not.toContain(MAIL);
    } finally {
      await h.close();
    }
  });
});

describe('the deployment check can compare the running commit with the deployed one', () => {
  it('OWN-D162-AC-12 [api] GET /version answers the token with the commit read when the process started; without credentials it is 401, and neither that answer nor the health answers name a build or a version', async () => {
    const h = await startHarness('d162build');
    try {
      const get = async (path: string, headers: Record<string, string> = {}) => h.app.inject({ method: 'GET', url: path, headers });
      const mine = await get('/api/v1/version', { authorization: `Bearer ${h.token}` });
      expect(mine.statusCode, mine.body).toBe(200);
      expect((mine.json() as Json).data.build).toBe(readBuild());
      const anonymous = await get('/api/v1/version');
      expect(anonymous.statusCode).toBe(401);
      expect(anonymous.body).not.toMatch(/build|appVersion|apiVersion/);
      for (const path of ['/healthz', '/readyz']) expect((await get(path)).body, path).toBe('{"status":"ok"}');
    } finally {
      await h.close();
    }
  });
});

describe('small faults', () => {
  it('OWN-D162-AC-04 [api] a dependency cannot be resolved on a day after today, by any way in; one stored earlier does not block a change of something else', async () => {
    const r = await refApp({ label: 'd162resolved' }); // today is 2026-12-04
    try {
      const project = await makeProject(r, { type: 'work' });
      const add = (body: Json) => r.call('POST', `/projects/${project.key}/dependencies`, { body: { type: 'decision', title: 'Budget agreed', ...body } });
      const refused = (answer: { status: number; body: Json }): void => {
        expect(answer.status, JSON.stringify(answer.body)).toBe(422);
        expect(answer.body.errors).toEqual([expect.objectContaining({ code: 'value.not_allowed', message: 'The resolved-on date is in the future.' })]);
      };
      refused(await add({ status: 'resolved', resolvedOn: '2026-12-05' }));
      const made = (await ok(add({}))).data as Json;
      refused(await r.call('POST', `/dependencies/${made.id}/resolve`, { ifMatch: made.version, body: { resolvedOn: '2026-12-05' } }));
      refused(await r.call('PATCH', `/dependencies/${made.id}`, { ifMatch: made.version, body: { status: 'resolved', resolvedOn: '2027-01-15' } }));
      refused(await r.call('POST', '/changes', { body: { reason, operations: [{ op: 'update', entity: 'dependencies', id: made.id, expectedVersion: made.version, data: { status: 'resolved', resolvedOn: '2027-01-15' } }] } }));
      expect((await ok(r.call('POST', `/dependencies/${made.id}/resolve`, { ifMatch: made.version, body: { resolvedOn: '2026-12-04' } }))).data).toMatchObject({ status: 'resolved', resolvedOn: '2026-12-04' });
      await r.db.collection('dependencies').updateOne({ _id: made.id as never }, { $set: { resolvedOn: '2027-01-15' } });
      expect((await ok(r.call('PATCH', `/dependencies/${made.id}`, { ifMatch: made.version + 1, body: { title: 'Budget agreed by Finance' } }))).data).toMatchObject({ title: 'Budget agreed by Finance', resolvedOn: '2027-01-15' });
      // an undo puts back what was there, a day after today included: of a delete, and of a change of the date
      const removed = await ok(r.call('DELETE', `/dependencies/${made.id}`, { ifMatch: made.version + 2 }));
      await ok(r.call('POST', `/changes/${removed.changeSetId}/undo`, { body: {} }));
      const back = (await ok(r.call('GET', `/dependencies/${made.id}`))).data as Json;
      expect(back.resolvedOn).toBe('2027-01-15');
      const earlier = await ok(r.call('PATCH', `/dependencies/${made.id}`, { ifMatch: back.version, body: { resolvedOn: '2026-12-01' } }));
      await ok(r.call('POST', `/changes/${earlier.changeSetId}/undo`, { body: {} }));
      expect((await ok(r.call('GET', `/dependencies/${made.id}`))).data.resolvedOn).toBe('2027-01-15');
    } finally {
      await r.close();
    }
  });

  it('OWN-D162-AC-05 [api] a DELETE that names the JSON type and has no body is done; an empty body of another method and broken JSON are still 400, and a __proto__ key is refused', async () => {
    const r = await refApp({ label: 'd162delete' });
    try {
      const goal = (await ok(r.call('POST', '/goals', { body: { name: 'Short-lived', color: '#336699' } }))).data as Json;
      const send = (method: 'DELETE' | 'POST' | 'PATCH', url: string, payload: string, headers: Record<string, string> = {}) => r.app.inject({ method, url: `/api/v1${url}`, payload, headers: { 'x-test-principal': 'owner', 'content-type': 'application/json', ...headers } });
      for (const payload of ['{', '{"__proto__":{"a":1}}']) expect((await send('DELETE', `/goals/${goal.id}`, payload, { 'if-match': `"${goal.version}"` })).statusCode, payload).toBe(400);
      expect((await send('POST', '/goals', '')).statusCode).toBe(400);
      expect((await send('POST', '/goals', '{"name":"Proto","color":"#336699","constructor":{"prototype":{"a":1}}}')).statusCode).toBe(400);
      const done = await send('DELETE', `/goals/${goal.id}`, '', { 'if-match': `"${goal.version}"` });
      expect(done.statusCode, done.body).toBe(200);
      expect((await r.call('GET', `/goals/${goal.id}`)).status).toBe(404);
    } finally {
      await r.close();
    }
  });

  it('OWN-D162-AC-06 [api] a rate is answered without the tail of binary arithmetic wherever a schedule or an allocation is read', async () => {
    const r = await refApp({ label: 'd162rate' });
    try {
      const project = await makeProject(r, { type: 'work', lifecycle: 'active', startDate: '2027-02-01', sizeDays: 10 });
      // 0.37 x 0.21 + 0.37 x 0.42 = 0.23309999999999997 or so in binary
      for (const [name, percent] of [['Rate One', 21], ['Rate Two', 42]] as const) {
        const person = (await ok(r.call('POST', '/people', { body: { name, kind: 'team', capacity: [{ from: null, percent }] } }))).data as Json;
        await ok(r.call('POST', `/projects/${project.key}/assignments`, { body: { personId: person.id, allocationPercent: 37 } }));
      }
      const answers = [
        (await ok(r.call('GET', `/plan/sizing/${project.key}`))).data,
        (await ok(r.call('GET', `/plan/projects/${project.key}`))).data,
        (await ok(r.call('GET', `/projects/${project.key}`, { query: { expand: 'calc' } }))).data,
        (await ok(r.call('GET', '/plan/summary'))).data,
        (await ok(r.call('GET', '/plan/projects'))).data,
        (await ok(r.call('GET', '/plan/roadmap'))).data,
      ].map((answer) => [...JSON.stringify(answer).matchAll(/"ratePerDay":([0-9.e-]+)/g)].map((match) => match[1]));
      for (const [at, rates] of answers.entries()) {
        expect(rates, String(at)).toContain('0.2331');
        for (const rate of rates) expect((rate ?? '').length, `${at}: ${rate}`).toBeLessThanOrEqual(8);
      }
      expect(answers[0]).toEqual(expect.arrayContaining(['0.2331', '0.0777', '0.1554']));
    } finally {
      await r.close();
    }
  });

  it('OWN-D162-AC-07 [mcp] the text of plan_summary says the figures of its answer; the tool texts say what an unscheduled project and a finished task mean for the End date and the load', async () => {
    const h = await startHarness('d162summary');
    try {
      const client = await h.connect();
      const result = await client.callTool({ name: 'plan_summary', arguments: {} });
      const data = (result.structuredContent as Json).data as Json;
      const text = textOf(result);
      expect(text).not.toContain('members returned');
      expect(text).toContain(`${data.counts.projectsInPlan} projects in the plan, ${data.counts.schedules.unscheduled} with no schedule; `);
      expect(text).toMatch(new RegExp(`; ${data.overAllocated.people} (person|people) over-allocated; ${data.overdueMilestones} milestones? overdue; ${data.dependencies.overdue} (dependency|dependencies) overdue and ${data.dependencies.soon} due soon; ${data.scheduleNotes.count} schedule notes?\\.`));
      const tools = new Map((await client.listTools()).tools.map((tool) => [tool.name, tool.description ?? '']));
      expect(tools.get('get_load')).toContain('a project with no schedule or a paused one adds no load');
      expect(tools.get('update_task_status')).toContain('with none the planned finish, which can be later');
      for (const tool of ['get_roadmap', 'size_project']) expect(tools.get(tool), tool).toContain('finish is only a placeholder');
    } finally {
      await h.close();
    }
  });
});
